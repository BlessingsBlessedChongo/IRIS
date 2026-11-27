"""Runs the exported IRIS model on camera frames with ONNX Runtime.

The same iris.onnx and model.json the browser station loads. The frame is
stretched to the model's square input, exactly as in training.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import onnxruntime


@dataclass
class Detection:
    cls: str
    score: float
    box: tuple[float, float, float, float]  # x1, y1, x2, y2 in the frame's own pixels


class Detector:
    def __init__(self, folder: str | Path):
        folder = Path(folder)
        self.card = json.loads((folder / 'model.json').read_text(encoding='utf-8'))
        self.size = int(self.card['input']['size'])
        self.classes: list[str] = self.card['classes']
        self.thresholds: dict[str, float] = {c: float(self.card.get('thresholds', {}).get(c, 0.3)) for c in self.classes}
        self.session = onnxruntime.InferenceSession(str(folder / self.card['file']), providers=['CPUExecutionProvider'])

    def detect(self, frame_bgr: np.ndarray) -> list[Detection]:
        """Every detection at or above its class threshold, best first."""
        height, width = frame_bgr.shape[:2]
        image = cv2.resize(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB), (self.size, self.size), interpolation=cv2.INTER_LINEAR)
        rows = self.session.run(None, {'image': image.transpose(2, 0, 1)[None].astype(np.float32) / 255})[0][0]
        found = []
        for x1, y1, x2, y2, score, label in rows:
            name = self.classes[int(label)]
            if score >= self.thresholds[name]:
                found.append(Detection(name, float(score), (float(x1 * width / self.size), float(y1 * height / self.size),
                                                            float(x2 * width / self.size), float(y2 * height / self.size))))
        return found


def view_health(frame_bgr: np.ndarray) -> tuple[float, float]:
    """Brightness (0..1 mean) and sharpness (variance of the Laplacian) of a small grey copy.

    A lens caked in dust or a lamp that has failed must raise a fault of its own:
    a camera that cannot see reports no damage for the wrong reason.
    """
    grey = cv2.cvtColor(cv2.resize(frame_bgr, (160, 120), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    return float(grey.mean() / 255), float(cv2.Laplacian(grey, cv2.CV_64F).var())
