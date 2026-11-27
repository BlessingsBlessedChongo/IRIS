"""Publishes a finished training run: the model for the station and the measured results.

Usage: python -m iris_model.report runs
Reads runs/best.pt and runs/measured.json (written by iris_model.evaluate), then writes
  web/public/model/iris.onnx + model.json   the model, its thresholds and its results
  docs/MEASURED.md                          the results, for people
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

import torch

from .data import OUT, ROOT, SOURCES
from .export import export
from .net import IrisNet

REPO = ROOT.parent


def pct(value: float | None) -> str:
    return 'n/a' if value is None else f'{value * 100:.1f}%'


def main(run: Path) -> None:
    checkpoint = torch.load(run / 'best.pt', map_location='cpu', weights_only=False)
    measured = json.loads((run / 'measured.json').read_text(encoding='utf-8'))
    card = json.loads((OUT / 'belt.json').read_text(encoding='utf-8'))
    test, classes = measured['test'], checkpoint['classes']
    net = IrisNet(len(classes), pretrained=False)
    net.load_state_dict(checkpoint['model'])
    per = test['per_picture']
    summary = {'on': 'held-back test pictures', 'pictures': test['pictures'], 'map50': test['map50'],
               'classes': {k: {f: v[f] for f in ('labelled', 'found', 'missed', 'wrong', 'ap50')} for k, v in test['classes'].items()},
               'damaged_pictures': per['damaged'], 'alarms_raised': per['alarm_raised'],
               'undamaged_pictures': per['undamaged'], 'false_alarms': per['false_alarm'],
               'sources': {k: {f: v[f] for f in ('pictures', 'scenes', 'damaged', 'alarm_raised', 'undamaged', 'false_alarm')} for k, v in test['sources'].items()},
               'cpu_ms_per_frame': measured['cpu_ms_per_frame']}
    target = export(net, classes, checkpoint['size'], REPO / 'web' / 'public' / 'model',
                    {'thresholds': measured['val']['thresholds'], 'alarm': card['alarm'], 'measured': summary})
    megabytes = target.stat().st_size / 1e6

    parts = {part: [p for p in card['pictures'] if p['split'] == part] for part in ('train', 'val', 'test')}
    lines = ['# Measured results', '',
             'Every number on this page comes from pictures the detector never saw while it was being trained',
             f'or tuned. They are produced by `python -m iris_model.evaluate` and written here by `python -m iris_model.report`;',
             'nothing is typed in by hand.', '',
             '> **What this does and does not show.** The pictures are public belt-damage datasets, not footage',
             '> from a working mine. The numbers say how well the detector separates damage from sound belt on',
             '> those pictures. They do not say how it would perform on a particular belt, camera or light.', '',
             '## The pictures', '',
             '| Source | What it is | Pictures | Licence |', '|---|---|---|---|']
    for name, source in SOURCES.items():
        count = sum(1 for p in card['pictures'] if p['source'] == name)
        lines.append(f"| [{name}]({source['url']}) | {source['about']} | {count} | CC BY 4.0 |")
    lines += ['', '| Part | Pictures | Scenes | Used for |', '|---|---|---|---|']
    for part, use in (('train', 'training'), ('val', 'choosing the best epoch and the thresholds'), ('test', 'the results below, once')):
        lines.append(f"| {part} | {len(parts[part])} | {len({p['group'] for p in parts[part]})} | {use} |")
    lines += ['',
              'The split is by scene, not by picture. One source published every photograph as 21 rotated and',
              'stretched copies, and another is made of consecutive video frames. Had those been split picture by',
              'picture, near-copies of the test pictures would have sat in the training set and every score below',
              'would be inflated. All copies of a scene are kept in one part.', '',
              '## Per defect', '',
              'A found defect is a box of the right class that overlaps the labelled one by at least half (IoU 0.5).', '',
              '| Class | Labelled | Found | Missed | Wrong boxes | Recall | Precision | AP50 |', '|---|---|---|---|---|---|---|---|']
    for name, row in test['classes'].items():
        lines.append(f"| {name} | {row['labelled']} | {row['found']} | {row['missed']} | {row['wrong']} | {pct(row['recall'])} | {pct(row['precision'])} | {row['ap50']:.3f} |")
    lines += ['', f"Mean AP50 over the classes: **{test['map50']:.3f}**.", '',
              'A joint (a mechanical splice or a repair patch) is a class of its own because it is the thing most',
              'easily mistaken for damage. It is recorded and never raises an alarm.', '',
              '## Per picture: would the alarm be right?', '',
              '| | Pictures | Alarm raised | Rate |', '|---|---|---|---|',
              f"| Damaged (a tear, hole or impact is labelled) | {per['damaged']} | {per['alarm_raised']} | {pct(per['found_rate'])} found |",
              f"| Undamaged | {per['undamaged']} | {per['false_alarm']} | {pct(per['false_alarm_rate'])} false alarms |", '',
              'This is the single-picture rate. The station does not alarm on one picture: it needs the same',
              'class in 3 of the last 5 analysed frames, and a belt stop needs a tear in 8 of the last 10.', '',
              '## By source: where it works and where it does not', '',
              'The three sources are very different kinds of picture, and the average above hides that.', '',
              '| Source | Test pictures | Scenes | Damaged pictures that raise an alarm | False alarms on undamaged | Defects found (right class, IoU 0.5) |', '|---|---|---|---|---|---|']
    for name, row in test['sources'].items():
        found = ', '.join(f"{k} {v['found']}/{v['labelled']}" for k, v in row['classes'].items())
        lines.append(f"| {name} | {row['pictures']} | {row['scenes']} | {row['alarm_raised']}/{row['damaged']} ({pct(row['found_rate'])}) | {row['false_alarm']}/{row['undamaged']} | {found} |")
    worst = min(test['sources'].items(), key=lambda kv: kv[1]['found_rate'] if kv[1]['found_rate'] is not None else 1)
    trained = len({p['group'] for p in parts['train'] if p['source'] == worst[0]})
    lines += ['',
              f"The detector does not work on the **{worst[0]}** source: {worst[1]['alarm_raised']} of {worst[1]['damaged']} damaged pictures raise an alarm.",
              f"That source has only {trained} scenes to train on, photographed by hand from changing angles, and every scene in the",
              'test part is one the detector has never seen. It raises no false alarms there, but it misses nearly all the damage.',
              'The honest reading: with a camera fixed above the belt (the lab and field sources, and the job this system',
              'is built for) the detector is useful; on hand-held photographs of a belt it has never seen, it is not.', '',
              '## Thresholds', '',
              'Chosen on the validation part (the score with the best balance of found and wrong boxes), then frozen.', '',
              '| Class | Score needed |', '|---|---|']
    lines += [f'| {k} | {v:.2f} |' for k, v in measured['val']['thresholds'].items()]
    lines += ['', '## The model', '',
              f"- Input: {checkpoint['size']} x {checkpoint['size']} pixels. File size: {megabytes:.1f} MB.",
              f"- Best epoch: {checkpoint.get('epoch')} (validation mean AP50 {checkpoint.get('val_map50')}).",
              f"- Speed: {measured['cpu_ms_per_frame']} ms a frame on the processor of the machine that ran the evaluation.",
              '', '## Known weak points', '']
    weak = sorted(test['classes'].items(), key=lambda kv: kv[1]['ap50'])[0]
    labels = Counter(card['classes'][b[4]] for p in parts['test'] for b in p['boxes'])
    lines += [f"- The weakest class is **{weak[0]}** (AP50 {weak[1]['ap50']:.3f}).",
              f"- The {worst[0]} source, as described above: too few scenes to learn from.",
              '- The lab source is consecutive video frames of a few scenes, so its high scores come from a handful of belts and lighting set-ups.',
              f"- Some classes have few test examples ({', '.join(f'{k}: {v}' for k, v in sorted(labels.items(), key=lambda kv: kv[1]))}), so their figures move a lot with a handful of pictures.",
              '- Labels in the public sets are loose in places (a box around a whole worn area), which costs overlap score.',
              '- No night footage, no wet belt, no belt carrying ore: the detector has not been measured on those.', '']
    (REPO / 'docs').mkdir(exist_ok=True)
    (REPO / 'docs' / 'MEASURED.md').write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    print('wrote docs/MEASURED.md and', target)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
