"""Checks on the detector that need no dataset."""
import numpy as np
import onnxruntime
import torch

from iris_model.export import export
from iris_model.loss import loss, targets
from iris_model.net import STRIDE, IrisNet, decode


def paint(count: int, size: int, seed: int = 0):
    """Grey 'belt' pictures with one dark slot (class 0) or one bright square (class 1) each."""
    rng = np.random.default_rng(seed)
    images, boxes, labels = [], [], []
    for i in range(count):
        image = np.full((3, size, size), 0.45, dtype=np.float32) + rng.normal(0, 0.02, (3, size, size)).astype(np.float32)
        kind = i % 2
        w, h = (16, 70) if kind == 0 else (32, 32)
        x, y = int(rng.integers(8, size - w - 8)), int(rng.integers(8, size - h - 8))
        image[:, y:y + h, x:x + w] = 0.05 if kind == 0 else 0.95
        images.append(image)
        boxes.append(torch.tensor([[x, y, x + w, y + h]], dtype=torch.float32))
        labels.append(torch.tensor([kind]))
    return torch.tensor(np.stack(images)), boxes, labels


def test_decode_returns_the_box_that_was_painted_into_the_maps():
    heat = torch.full((1, 2, 40, 40), -9.0)
    size, offset = torch.zeros(1, 2, 40, 40), torch.zeros(1, 2, 40, 40)
    heat[0, 1, 10, 20] = 6.0
    size[0, :, 10, 20] = torch.log(torch.tensor([8.0, 4.0]))
    offset[0, :, 10, 20] = torch.tensor([0.5, 0.25])
    row = decode(heat, size, offset, keep=5)[0, 0]
    assert row[5] == 1 and row[4] > 0.99
    assert torch.allclose(row[:4], torch.tensor([16.5, 8.25, 24.5, 12.25]) * STRIDE)


def test_a_neighbour_of_a_stronger_centre_is_not_reported_twice():
    heat = torch.full((1, 1, 20, 20), -9.0)
    heat[0, 0, 5, 5], heat[0, 0, 5, 6] = 5.0, 4.0
    rows = decode(heat, torch.zeros(1, 2, 20, 20), torch.zeros(1, 2, 20, 20), keep=5)[0]
    assert int((rows[:, 4] > 0.5).sum()) == 1


def test_the_network_learns_a_handful_of_pictures_and_the_export_agrees(tmp_path):
    torch.manual_seed(0)
    size = 128
    images, boxes, labels = paint(8, size)
    net = IrisNet(classes=2, width=32, pretrained=False)
    for module in net.modules():  # untrained here, so every layer must estimate its own averages, and quickly
        if isinstance(module, torch.nn.BatchNorm2d):
            module.momentum = 0.3
    net.train = lambda mode=True: torch.nn.Module.train(net, mode)
    optimiser = torch.optim.AdamW(net.parameters(), lr=3e-3)
    heat, rows = targets(boxes, labels, 2, size, size)
    net.train()
    for _ in range(120):
        optimiser.zero_grad()
        value, _ = loss(net(images), heat, rows)
        value.backward()
        optimiser.step()
    net.eval()
    with torch.no_grad():
        found = decode(*net(images), keep=5)
    for i in range(8):
        best = found[i, 0]
        assert best[4] > 0.3, f'picture {i}: nothing found'
        assert int(best[5]) == int(labels[i][0])
        assert torch.abs(best[:4] - boxes[i][0]).max() < 12, f'picture {i}: box is off'

    # The exported file must give the same answer as PyTorch.
    path = export(net, ['slot', 'square'], size, tmp_path, keep=5)
    session = onnxruntime.InferenceSession(str(path), providers=['CPUExecutionProvider'])
    out = session.run(None, {'image': images[:1].numpy()})[0]
    assert out.shape == (1, 5, 6)
    assert np.allclose(out[0, 0], found[0, 0].numpy(), atol=1e-2)
