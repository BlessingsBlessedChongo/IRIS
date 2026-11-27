"""Downloads the three public datasets and merges them into one honest split.

Usage: ROBOFLOW_API_KEY=... python -m iris_model.data [--skip-download]

Three sets from Roboflow Universe, all CC BY 4.0, are merged under four classes.
The split is made by *group*, not by picture, because two of the sets contain
many near-copies of the same scene:

  mine   every source photograph was published as 21 rotated and stretched copies
  lab    the pictures are consecutive frames of 26 short videos
  field  some pictures were uploaded more than once

Copies of one scene always land in the same part of the split. Splitting by
picture would put near-copies of the test pictures in the training set and the
scores would mean nothing.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import random
import shutil
import sys
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / 'raw'
OUT = ROOT / 'data'

CLASSES = ['tear', 'hole', 'impact', 'joint']
ALARM = ['tear', 'hole', 'impact']  # a joint or a repair patch is expected on a belt and never stops it

SOURCES = {
    'mine': {
        'project': 'sample-wy2mp/conveyor-belt-damage', 'version': 1,
        'url': 'https://universe.roboflow.com/sample-wy2mp/conveyor-belt-damage',
        'about': 'Belts at an open-pit mine, photographed from the walkway.',
        'map': {'Tear': 'tear', 'Hole': 'hole', 'Puncture': 'hole', 'impact damage': 'impact', 'patch work': 'joint'},
        'known': CLASSES,
        'group': lambda name: name.split('-')[0],
    },
    'lab': {
        'project': 'test-yfiry/conveyor-belt-damage-ucjlj', 'version': 1,
        'url': 'https://universe.roboflow.com/test-yfiry/conveyor-belt-damage-ucjlj',
        'about': 'A test belt filmed from above, with cut holes, tears and a mechanical joint.',
        'map': {'Large Tear': 'tear', 'Small Tear': 'tear', 'Large Hole': 'hole', 'Small Hole': 'hole', 'Belt Joint': 'joint'},
        'known': CLASSES,
        'group': lambda name: name.split('_mp4')[0],
    },
    'field': {
        'project': 'samruddhi-uxs8x/conveyor-belt-tear', 'version': 8,
        'url': 'https://universe.roboflow.com/samruddhi-uxs8x/conveyor-belt-tear',
        'about': 'Mixed photographs and camera stills of torn and undamaged belts.',
        'map': {'tear': 'tear'},
        'known': ['tear'],  # holes and joints appear in these pictures but were never labelled
        'group': lambda name: name,
    },
}


def download() -> None:
    key = os.environ.get('ROBOFLOW_API_KEY', '').strip()
    if not key:
        sys.exit('Set ROBOFLOW_API_KEY first (a free Roboflow account gives you one).')
    for name, source in SOURCES.items():
        folder = RAW / name
        if folder.exists():
            continue
        url = f"https://api.roboflow.com/{source['project']}/{source['version']}/coco?api_key={key}"
        with urllib.request.urlopen(url, timeout=120) as reply:
            link = json.load(reply)['export']['link']
        with urllib.request.urlopen(link, timeout=600) as reply:
            zipfile.ZipFile(io.BytesIO(reply.read())).extractall(folder)
        print('downloaded', name)


def prepare(seed: int = 7) -> dict:
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / 'images').mkdir(parents=True)
    pictures, seen = [], {}
    for name, source in SOURCES.items():
        for part in ('train', 'valid', 'test'):
            folder = RAW / name / part
            coco = json.loads((folder / '_annotations.coco.json').read_text(encoding='utf-8'))
            category = {c['id']: c['name'] for c in coco['categories']}
            boxes = defaultdict(list)
            for ann in coco['annotations']:
                label = source['map'].get(category[ann['category_id']])
                x, y, w, h = ann['bbox']
                if label and w >= 3 and h >= 3:
                    boxes[ann['image_id']].append([round(x, 1), round(y, 1), round(x + w, 1), round(y + h, 1), CLASSES.index(label)])
            for image in coco['images']:
                raw = (folder / image['file_name']).read_bytes()
                digest = hashlib.md5(raw).hexdigest()
                if digest in seen:  # the very same file uploaded twice
                    continue
                seen[digest] = True
                stem = image['file_name'].split('.rf.')[0]
                file = f'{name}_{len(pictures):05d}.jpg'
                (OUT / 'images' / file).write_bytes(raw)
                pictures.append({'file': file, 'source': name, 'group': f"{name}:{source['group'](stem)}",
                                 'width': image['width'], 'height': image['height'],
                                 'known': [CLASSES.index(c) for c in source['known']], 'boxes': boxes[image['id']]})
    # 70 / 15 / 15 by group, separately inside each source so every part holds all three.
    rng = random.Random(seed)
    part_of = {}
    for name in SOURCES:
        groups = sorted({p['group'] for p in pictures if p['source'] == name})
        rng.shuffle(groups)
        n = len(groups)
        cut_a, cut_b = round(n * 0.70), round(n * 0.85)
        for i, group in enumerate(groups):
            part_of[group] = 'train' if i < cut_a else 'val' if i < cut_b else 'test'
    for p in pictures:
        p['split'] = part_of[p['group']]
    card = {'classes': CLASSES, 'alarm': ALARM, 'seed': seed,
            'sources': {k: {'url': v['url'], 'about': v['about'], 'licence': 'CC BY 4.0'} for k, v in SOURCES.items()},
            'pictures': pictures}
    (OUT / 'belt.json').write_text(json.dumps(card), encoding='utf-8')
    return card


def summary(card: dict) -> str:
    lines = []
    for part in ('train', 'val', 'test'):
        rows = [p for p in card['pictures'] if p['split'] == part]
        labels = Counter(card['classes'][b[4]] for p in rows for b in p['boxes'])
        clean = sum(1 for p in rows if not p['boxes'])
        per = Counter(p['source'] for p in rows)
        lines.append(f"{part:5s} {len(rows):5d} pictures, {len({p['group'] for p in rows}):4d} groups, {dict(per)}, "
                     f"labels {dict(labels)}, {clean} with no label")
    return '\n'.join(lines)


if __name__ == '__main__':
    if '--skip-download' not in sys.argv:
        download()
    print(summary(prepare()))
