"""Measures a detector on the pictures it never trained on.

Usage: python -m iris_model.evaluate runs/best.pt        (writes runs/measured.json)

Two questions are answered, both on the test part of the split:

  per defect   Of the labelled defects, how many are found, and how many boxes are wrong?
               (average precision, then precision and recall at the working threshold)
  per picture  Would this picture raise a damage alarm, and should it?
               (found rate on damaged pictures, false-alarm rate on undamaged ones)

Working thresholds are chosen on the validation part and then frozen, so the
test part is touched exactly once.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch

from .data import OUT
from .net import Deployed, IrisNet


def iou(box: np.ndarray, others: np.ndarray) -> np.ndarray:
    x1 = np.maximum(box[0], others[:, 0]); y1 = np.maximum(box[1], others[:, 1])
    x2 = np.minimum(box[2], others[:, 2]); y2 = np.minimum(box[3], others[:, 3])
    inter = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    area = (box[2] - box[0]) * (box[3] - box[1]) + (others[:, 2] - others[:, 0]) * (others[:, 3] - others[:, 1]) - inter
    return inter / np.maximum(area, 1e-9)


def load(file: str, size: int) -> np.ndarray:
    image = cv2.cvtColor(cv2.imread(str(OUT / 'images' / file)), cv2.COLOR_BGR2RGB)
    return cv2.resize(image, (size, size), interpolation=cv2.INTER_LINEAR).transpose(2, 0, 1).astype(np.float32) / 255


@torch.no_grad()
def predict(net: IrisNet, pictures: list[dict], size: int, device: str = 'cpu', batch: int = 16) -> list[np.ndarray]:
    """One array per picture: rows of x1, y1, x2, y2, score, class in the picture's own pixels."""
    model = Deployed(net.eval()).to(device)
    out = []
    for start in range(0, len(pictures), batch):
        chunk = pictures[start:start + batch]
        images = torch.from_numpy(np.stack([load(p['file'], size) for p in chunk])).to(device)
        for p, rows in zip(chunk, model(images).cpu().numpy()):
            rows = rows.copy()
            rows[:, [0, 2]] *= p['width'] / size
            rows[:, [1, 3]] *= p['height'] / size
            out.append(rows)
    return out


def match(pictures: list[dict], found: list[np.ndarray], label: int, floor: float = 0.05):
    """Greedy matching at IoU 0.5 for one class. Returns scores, hit flags and the number of labelled defects."""
    scores, hits, total = [], [], 0
    for p, rows in zip(pictures, found):
        if label not in p['known']:
            continue
        truth = np.array([b[:4] for b in p['boxes'] if b[4] == label], dtype=np.float32).reshape(-1, 4)
        total += len(truth)
        used = np.zeros(len(truth), dtype=bool)
        rows = rows[(rows[:, 5] == label) & (rows[:, 4] >= floor)]
        for row in rows[np.argsort(-rows[:, 4])]:
            hit = False
            if len(truth):
                overlap = iou(row[:4], truth)
                overlap[used] = 0
                best = int(overlap.argmax())
                if overlap[best] >= 0.5:
                    used[best] = hit = True
            scores.append(float(row[4])); hits.append(hit)
    order = np.argsort(-np.array(scores))
    return np.array(scores)[order], np.array(hits, dtype=bool)[order], total


def average_precision(hits: np.ndarray, total: int) -> float:
    if total == 0 or len(hits) == 0:
        return 0.0
    tp = np.cumsum(hits); fp = np.cumsum(~hits)
    recall = np.concatenate([[0], tp / total, [1]])
    precision = np.concatenate([[1], tp / np.maximum(tp + fp, 1), [0]])
    precision = np.maximum.accumulate(precision[::-1])[::-1]
    return float(np.sum(np.diff(recall) * precision[1:]))


def best_threshold(scores: np.ndarray, hits: np.ndarray, total: int) -> float:
    """The score that gives the best balance of found and wrong boxes (highest F1)."""
    if total == 0 or len(scores) == 0:
        return 0.3
    tp = np.cumsum(hits); fp = np.cumsum(~hits)
    f1 = 2 * tp / (2 * tp + fp + (total - tp))
    return float(np.clip(scores[int(f1.argmax())], 0.15, 0.9))


def measure(net: IrisNet, card: dict, size: int, part: str, thresholds: dict[str, float] | None = None, device: str = 'cpu') -> dict:
    pictures = [p for p in card['pictures'] if p['split'] == part]
    found = predict(net, pictures, size, device)
    classes, report = card['classes'], {'part': part, 'pictures': len(pictures), 'classes': {}}
    chosen = {}
    for label, name in enumerate(classes):
        scores, hits, total = match(pictures, found, label)
        threshold = thresholds[name] if thresholds else best_threshold(scores, hits, total)
        chosen[name] = threshold
        keep = scores >= threshold
        tp, fp = int(hits[keep].sum()), int((~hits[keep]).sum())
        report['classes'][name] = {'labelled': total, 'ap50': round(average_precision(hits, total), 4), 'threshold': round(threshold, 3),
                                   'found': tp, 'missed': total - tp, 'wrong': fp,
                                   'recall': round(tp / total, 4) if total else None,
                                   'precision': round(tp / (tp + fp), 4) if tp + fp else None}
    report['thresholds'] = {k: round(v, 3) for k, v in chosen.items()}
    scored = [c for c in report['classes'].values() if c['labelled']]
    report['map50'] = round(sum(c['ap50'] for c in scored) / max(1, len(scored)), 4)

    # Per picture: would the alarm classes fire, and should they? Only pictures whose
    # source labelled every alarm class can be called undamaged with confidence; for the
    # tear-only source the question is asked about tears alone.
    alarm = [classes.index(c) for c in card['alarm']]

    def per_picture(pairs) -> dict:
        damaged = raised = clean = false = 0
        for p, rows in pairs:
            asked = [c for c in alarm if c in p['known']]
            truth = any(b[4] in asked for b in p['boxes'])
            fired = any(r[4] >= chosen[classes[int(r[5])]] for r in rows if int(r[5]) in asked)
            if truth:
                damaged += 1; raised += int(fired)
            else:
                clean += 1; false += int(fired)
        return {'damaged': damaged, 'alarm_raised': raised, 'undamaged': clean, 'false_alarm': false,
                'found_rate': round(raised / damaged, 4) if damaged else None,
                'false_alarm_rate': round(false / clean, 4) if clean else None}

    report['per_picture'] = per_picture(zip(pictures, found))
    # The same questions per source: an average over three very different kinds of picture hides
    # where the detector works and where it does not.
    report['sources'] = {}
    for source in sorted({p['source'] for p in pictures}):
        pairs = [(p, rows) for p, rows in zip(pictures, found) if p['source'] == source]
        row = {'pictures': len(pairs), 'scenes': len({p['group'] for p, _ in pairs}), 'classes': {}, **per_picture(pairs)}
        for label, name in enumerate(classes):
            scores, hits, total = match([p for p, _ in pairs], [rows for _, rows in pairs], label)
            if total:
                row['classes'][name] = {'labelled': total, 'found': int(hits[scores >= chosen[name]].sum())}
        report['sources'][source] = row
    return report


def speed(net: IrisNet, size: int, repeats: int = 20) -> float:
    """Median milliseconds for one frame on this machine's processor."""
    model = Deployed(net.eval())
    image = torch.rand(1, 3, size, size)
    times = []
    with torch.no_grad():
        for _ in range(repeats + 3):
            start = time.perf_counter(); model(image); times.append((time.perf_counter() - start) * 1000)
    return round(float(np.median(times[3:])), 1)


if __name__ == '__main__':
    checkpoint = torch.load(sys.argv[1], map_location='cpu', weights_only=False)
    card = json.loads((OUT / 'belt.json').read_text(encoding='utf-8'))
    net = IrisNet(len(checkpoint['classes']), pretrained=False)
    net.load_state_dict(checkpoint['model'])
    size = checkpoint['size']
    val = measure(net, card, size, 'val')
    test = measure(net, card, size, 'test', thresholds=val['thresholds'])
    result = {'size': size, 'val': val, 'test': test, 'cpu_ms_per_frame': speed(net, size)}
    Path(sys.argv[1]).with_name('measured.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, indent=2))
