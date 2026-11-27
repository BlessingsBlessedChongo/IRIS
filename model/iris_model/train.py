"""Trains the IRIS detector.

Usage: python -m iris_model.train [--epochs 120] [--size 416] [--batch 16] [--out runs]

Runs on a graphics card when there is one (about 50 minutes on a free Colab T4)
and on a processor otherwise (slow: use --epochs and --size to shrink the job).
The best epoch, judged on the validation part only, is saved to <out>/best.pt.
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import random
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from torch.utils.data import DataLoader, Dataset

from .data import OUT
from .evaluate import measure
from .loss import loss, targets
from .net import IrisNet


class Belt(Dataset):
    """Training pictures with the augmentation a fixed camera over a belt calls for."""

    def __init__(self, pictures: list[dict], size: int, classes: int):
        self.pictures, self.size, self.classes = pictures, size, classes

    def __len__(self) -> int:
        return len(self.pictures)

    def __getitem__(self, index: int):
        p = self.pictures[index]
        image = cv2.cvtColor(cv2.imread(str(OUT / 'images' / p['file'])), cv2.COLOR_BGR2RGB)
        boxes = np.array(p['boxes'], dtype=np.float32).reshape(-1, 5)
        h, w = image.shape[:2]
        # A random window of 55-100% of the picture: the defect changes size and position.
        scale = random.uniform(0.55, 1.0)
        cw, ch = int(w * scale * random.uniform(0.85, 1.0)), int(h * scale * random.uniform(0.85, 1.0))
        x0, y0 = random.randint(0, w - cw), random.randint(0, h - ch)
        image = image[y0:y0 + ch, x0:x0 + cw]
        if len(boxes):
            area = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
            boxes[:, [0, 2]] = np.clip(boxes[:, [0, 2]] - x0, 0, cw)
            boxes[:, [1, 3]] = np.clip(boxes[:, [1, 3]] - y0, 0, ch)
            left = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
            boxes = boxes[left >= 0.3 * area]  # a defect mostly outside the window is no longer a fair target
        image = cv2.resize(image, (self.size, self.size), interpolation=cv2.INTER_LINEAR)
        boxes[:, [0, 2]] *= self.size / cw
        boxes[:, [1, 3]] *= self.size / ch
        if random.random() < 0.5:
            image = image[:, ::-1]
            boxes[:, [0, 2]] = self.size - boxes[:, [2, 0]]
        if random.random() < 0.5:
            image = image[::-1]
            boxes[:, [1, 3]] = self.size - boxes[:, [3, 1]]
        # Light changes: dust, shade, a lamp, a cheap camera.
        pixels = image.astype(np.float32) / 255
        pixels = (pixels - 0.5) * random.uniform(0.7, 1.3) + 0.5 + random.uniform(-0.15, 0.15)
        if random.random() < 0.3:
            pixels = pixels.mean(axis=2, keepdims=True).repeat(3, axis=2)
        if random.random() < 0.2:
            pixels = cv2.GaussianBlur(pixels, (5, 5), 0)
        pixels = np.clip(pixels, 0, 1).transpose(2, 0, 1)
        known = np.zeros(self.classes, dtype=np.float32)
        known[p['known']] = 1
        return torch.from_numpy(np.ascontiguousarray(pixels)), torch.from_numpy(boxes[:, :4].copy()), torch.from_numpy(boxes[:, 4].copy()).long(), torch.from_numpy(known)


def collate(batch):
    images, boxes, labels, known = zip(*batch)
    return torch.stack(images), list(boxes), list(labels), torch.stack(known)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--epochs', type=int, default=120)
    parser.add_argument('--size', type=int, default=416)
    parser.add_argument('--batch', type=int, default=16)
    parser.add_argument('--lr', type=float, default=1e-3)
    parser.add_argument('--workers', type=int, default=2)
    parser.add_argument('--limit', type=int, default=0, help='use only this many training pictures (for a quick check)')
    parser.add_argument('--out', default='runs')
    args = parser.parse_args()

    torch.manual_seed(0); random.seed(0); np.random.seed(0)
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    card = json.loads((OUT / 'belt.json').read_text(encoding='utf-8'))
    classes = card['classes']
    train = [p for p in card['pictures'] if p['split'] == 'train']
    if args.limit:
        train = random.sample(train, args.limit)
    loader = DataLoader(Belt(train, args.size, len(classes)), batch_size=args.batch, shuffle=True, drop_last=True,
                        num_workers=args.workers, collate_fn=collate, persistent_workers=args.workers > 0)
    net = IrisNet(len(classes)).to(device)
    average = copy.deepcopy(net).eval()  # a running average of the weights: steadier than the last step
    backbone = [p for n, p in net.named_parameters() if n.startswith('stages.')]
    fresh = [p for n, p in net.named_parameters() if not n.startswith('stages.')]
    optimiser = torch.optim.AdamW([{'params': backbone, 'lr': args.lr * 0.4}, {'params': fresh, 'lr': args.lr}], weight_decay=1e-4)
    steps = args.epochs * len(loader)
    warm = min(300, steps // 10)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimiser, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, steps - warm))))
    scaler = torch.amp.GradScaler(enabled=device == 'cuda')
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    best, history, step, started = -1.0, [], 0, time.time()
    print(f'{len(train)} training pictures, {len(loader)} steps an epoch, on {device}', flush=True)
    for epoch in range(1, args.epochs + 1):
        net.train()
        running = 0.0
        for images, boxes, labels, known in loader:
            heat, rows = targets(boxes, labels, len(classes), args.size, args.size)
            with torch.autocast(device_type=device, enabled=device == 'cuda'):
                outputs = net(images.to(device))
            value, _ = loss(tuple(o.float() for o in outputs), heat, rows, known)
            optimiser.zero_grad(set_to_none=True)
            scaler.scale(value).backward()
            scaler.unscale_(optimiser)
            torch.nn.utils.clip_grad_norm_(net.parameters(), 10.0)
            scaler.step(optimiser); scaler.update(); schedule.step()
            step += 1
            decay = min(0.999, (1 + step) / (10 + step))
            with torch.no_grad():
                for a, b in zip(average.parameters(), net.parameters()):
                    a.mul_(decay).add_(b.detach(), alpha=1 - decay)
                for a, b in zip(average.buffers(), net.buffers()):
                    a.copy_(b)
            running += float(value.detach())
        line = {'epoch': epoch, 'loss': round(running / len(loader), 4), 'minutes': round((time.time() - started) / 60, 1)}
        if epoch % 3 == 0 or epoch == args.epochs or epoch <= 2:
            val = measure(average, card, args.size, 'val', device=device)
            line.update(map50=val['map50'], found_rate=val['per_picture']['found_rate'], false_alarm_rate=val['per_picture']['false_alarm_rate'])
            if val['map50'] > best:
                best = val['map50']
                torch.save({'model': average.state_dict(), 'classes': classes, 'size': args.size, 'epoch': epoch, 'val_map50': best}, out / 'best.pt')
        history.append(line)
        print(json.dumps(line), flush=True)
    (out / 'history.json').write_text(json.dumps(history, indent=1), encoding='utf-8')
    print('best validation mAP50', best)


if __name__ == '__main__':
    main()
