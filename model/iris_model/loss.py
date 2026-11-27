"""Training targets and the loss for the centre-point detector."""
from __future__ import annotations

import torch
import torch.nn.functional as F

from .net import STRIDE


def targets(boxes: list[torch.Tensor], labels: list[torch.Tensor], classes: int, height: int, width: int):
    """Builds the heat map and the per-object regression targets for one batch.

    boxes: per image, K x 4 in input pixels (x1, y1, x2, y2). Each object paints
    an elliptical Gaussian around its centre, wider for wider boxes, so that a
    long thin tear is not treated like a round hole.
    """
    n = len(boxes)
    h, w = height // STRIDE, width // STRIDE
    heat = torch.zeros(n, classes, h, w)
    rows = []
    ys = torch.arange(h, dtype=torch.float32).view(h, 1)
    xs = torch.arange(w, dtype=torch.float32).view(1, w)
    for i in range(n):
        for box, label in zip(boxes[i].tolist(), labels[i].tolist()):
            x1, y1, x2, y2 = (v / STRIDE for v in box)
            bw, bh = x2 - x1, y2 - y1
            if bw < 0.5 or bh < 0.5:
                continue
            cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
            ix, iy = min(w - 1, max(0, int(cx))), min(h - 1, max(0, int(cy)))
            sx, sy = max(0.8, 0.54 * bw / 6), max(0.8, 0.54 * bh / 6)
            blob = torch.exp(-((xs - ix) ** 2) / (2 * sx * sx) - ((ys - iy) ** 2) / (2 * sy * sy))
            heat[i, int(label)] = torch.maximum(heat[i, int(label)], blob)
            rows.append((i, iy, ix, bw, bh, cx - ix, cy - iy))
    return heat, torch.tensor(rows, dtype=torch.float32).view(-1, 7)


def loss(outputs, heat_target: torch.Tensor, rows: torch.Tensor, known: torch.Tensor | None = None) -> tuple[torch.Tensor, dict[str, float]]:
    """known: N x classes, 1 where that picture's source labelled the class. A source that
    only labelled tears must not teach the network that its unlabelled joints are background."""
    heat, size, offset = outputs
    heat_target = heat_target.to(heat.device)
    rows = rows.to(heat.device)
    # Penalty-reduced focal loss: cells near a centre are punished less for firing.
    prob = torch.sigmoid(heat).clamp(1e-4, 1 - 1e-4)
    positive = heat_target.eq(1).float()
    count = positive.sum().clamp(min=1)
    mask = 1.0 if known is None else known.to(heat.device).view(heat.shape[0], -1, 1, 1)
    pos_loss = -(torch.log(prob) * (1 - prob) ** 2 * positive).sum()
    neg_loss = -(torch.log(1 - prob) * prob ** 2 * (1 - heat_target) ** 4 * (1 - positive) * mask).sum()
    centre = (pos_loss + neg_loss) / count
    if len(rows):
        b, y, x = rows[:, 0].long(), rows[:, 1].long(), rows[:, 2].long()
        size_loss = F.l1_loss(size[b, :, y, x], torch.log(rows[:, 3:5]))
        offset_loss = F.l1_loss(offset[b, :, y, x], rows[:, 5:7])
    else:
        size_loss = offset_loss = heat.sum() * 0
    total = centre + size_loss + offset_loss
    return total, {'centre': float(centre.detach()), 'size': float(size_loss.detach()), 'offset': float(offset_loss.detach())}
