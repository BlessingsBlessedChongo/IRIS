"""Exports a trained network to ONNX, with the decode step inside the graph.

Usage: python -m iris_model.export runs/best.pt ../web/public/model
Writes iris.onnx and model.json (classes, input size, thresholds, measured results).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import torch

from .net import Deployed, IrisNet


def export(net: IrisNet, classes: list[str], size: int, folder: Path, extra: dict | None = None, keep: int = 40) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / 'iris.onnx'
    deployed = Deployed(net.eval(), keep=keep)
    sample = torch.rand(1, 3, size, size)
    torch.onnx.export(deployed, (sample,), str(target), input_names=['image'], output_names=['detections'],
                      opset_version=17, dynamo=False)
    card = {'file': 'iris.onnx', 'input': {'name': 'image', 'size': size, 'layout': 'NCHW', 'colour': 'RGB', 'range': '0..1'},
            'output': {'name': 'detections', 'rows': keep, 'columns': ['x1', 'y1', 'x2', 'y2', 'score', 'class']},
            'classes': classes}
    card.update(extra or {})
    (folder / 'model.json').write_text(json.dumps(card, indent=2) + '\n', encoding='utf-8')
    return target


if __name__ == '__main__':
    checkpoint = torch.load(sys.argv[1], map_location='cpu', weights_only=False)
    net = IrisNet(len(checkpoint['classes']), pretrained=False)
    net.load_state_dict(checkpoint['model'])
    out = export(net, checkpoint['classes'], checkpoint['size'], Path(sys.argv[2]), checkpoint.get('card'))
    print('wrote', out, round(out.stat().st_size / 1e6, 1), 'MB')
