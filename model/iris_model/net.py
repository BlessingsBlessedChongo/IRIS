"""The IRIS detector: a small centre-point detector written for this project.

A MobileNetV3 backbone (ImageNet weights from torchvision, BSD licence) feeds a
light top-down neck. For every class the head predicts a heat map of object
centres at a quarter of the input size, plus the box size and a sub-cell offset
at each centre. There are no anchors and no non-maximum suppression: a centre is
kept when it is the highest value in its 3 x 3 neighbourhood.

The whole decode step is part of the exported graph, so every client (the
browser, the edge service, the evaluation) gets finished boxes from one place.
"""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision

STRIDE = 4
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


def _block(cin: int, cout: int) -> nn.Sequential:
    """Depthwise 3x3 then pointwise 1x1: cheap smoothing for the neck and head."""
    return nn.Sequential(
        nn.Conv2d(cin, cin, 3, padding=1, groups=cin, bias=False),
        nn.BatchNorm2d(cin),
        nn.ReLU(inplace=True),
        nn.Conv2d(cin, cout, 1, bias=False),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
    )


class IrisNet(nn.Module):
    def __init__(self, classes: int, width: int = 96, pretrained: bool = True):
        super().__init__()
        weights = torchvision.models.MobileNet_V3_Large_Weights.IMAGENET1K_V2 if pretrained else None
        features = torchvision.models.mobilenet_v3_large(weights=weights).features
        # Strides 4, 8, 16 and 32, with 24, 40, 112 and 160 channels.
        self.stages = nn.ModuleList([features[:4], features[4:7], features[7:13], features[13:16]])
        self.lateral = nn.ModuleList([nn.Conv2d(c, width, 1) for c in (24, 40, 112, 160)])
        self.smooth = nn.ModuleList([_block(width, width) for _ in range(3)])
        self.trunk = nn.Sequential(_block(width, width), _block(width, width))
        self.heat = nn.Conv2d(width, classes, 1)
        self.size = nn.Conv2d(width, 2, 1)
        self.offset = nn.Conv2d(width, 2, 1)
        # Start every centre at about 1% so the first steps are not all false alarms.
        nn.init.constant_(self.heat.bias, -4.6)
        self.register_buffer('mean', torch.tensor(MEAN).view(1, 3, 1, 1))
        self.register_buffer('std', torch.tensor(STD).view(1, 3, 1, 1))
        self.classes = classes

    def forward(self, image: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """image: N x 3 x H x W, RGB in 0..1. Returns heat logits, sizes and offsets."""
        x = (image - self.mean) / self.std
        maps = []
        for stage in self.stages:
            x = stage(x)
            maps.append(x)
        top = self.lateral[3](maps[3])
        for level in (2, 1, 0):
            side = self.lateral[level](maps[level])
            top = self.smooth[level](side + F.interpolate(top, size=side.shape[-2:], mode='nearest'))
        shared = self.trunk(top)
        # Sizes are predicted as the logarithm of the size in output cells, so a small hole
        # and a tear the length of the picture are learned with the same care.
        return self.heat(shared), self.size(shared), self.offset(shared)

    def train(self, mode: bool = True):
        """The backbone keeps its ImageNet running averages: batches here are too small and too
        alike to re-estimate them, and a drifting average makes the saved model disagree with training."""
        super().train(mode)
        for module in self.stages.modules():
            if isinstance(module, nn.BatchNorm2d):
                module.eval()
        return self


def decode(heat: torch.Tensor, size: torch.Tensor, offset: torch.Tensor, keep: int = 40) -> torch.Tensor:
    """Turns the three maps into N x keep x 6 rows: x1, y1, x2, y2, score, class.

    Coordinates are in input pixels. Rows are sorted by score; the caller applies
    its own threshold.
    """
    n, classes, h, w = heat.shape
    score = torch.sigmoid(heat)
    peak = F.max_pool2d(score, 3, stride=1, padding=1)
    score = score * (peak == score).to(score.dtype)
    best, index = torch.topk(score.reshape(n, -1), keep)
    cell = index % (h * w)
    label = torch.div(index, h * w, rounding_mode='floor')
    ys = torch.div(cell, w, rounding_mode='floor').to(score.dtype)
    xs = (cell % w).to(score.dtype)
    pick = cell.unsqueeze(1).expand(n, 2, keep)
    wh = torch.exp(torch.clamp(torch.gather(size.reshape(n, 2, -1), 2, pick), max=7.0))
    off = torch.gather(offset.reshape(n, 2, -1), 2, pick)
    cx = xs + off[:, 0]
    cy = ys + off[:, 1]
    boxes = torch.stack([cx - wh[:, 0] / 2, cy - wh[:, 1] / 2, cx + wh[:, 0] / 2, cy + wh[:, 1] / 2], dim=2) * STRIDE
    return torch.cat([boxes, best.unsqueeze(2), label.to(score.dtype).unsqueeze(2)], dim=2)


class Deployed(nn.Module):
    """The network with the decode step attached: what gets exported."""

    def __init__(self, net: IrisNet, keep: int = 40):
        super().__init__()
        self.net = net
        self.keep = keep

    def forward(self, image: torch.Tensor) -> torch.Tensor:
        return decode(*self.net(image), keep=self.keep)
