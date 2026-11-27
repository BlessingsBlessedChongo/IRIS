"""Builds the demo station's camera feeds from held-back test pictures.

Usage: python make_feed.py
Writes web/public/feed/<belt>/<n>.jpg and web/public/feed/feed.json.

Only pictures from the test part of the split are used, so everything the demo
detector sees is something it never trained on. Each belt gets undamaged
pictures (its normal running state) and damaged ones (replayed as events).
"""
import json
import random
import shutil
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent / 'web' / 'public' / 'feed'

BELTS = [
    # The field source mixes many kinds of picture. Each belt below takes the test pictures of one
    # fixed camera above a belt, so a feed looks like one camera. They were picked by what the
    # camera sees, before looking at what the detector makes of them.
    {'id': 'CV-101', 'name': 'Primary crusher discharge', 'source': 'field', 'lengthM': 420, 'speedMs': 3.2, 'widthMm': 1800,
     'pick': {'clean': [1743, 1866, 1958, 1981, 2029], 'damaged': [1770, 1968, 2039, 2148, 2246]}},
    {'id': 'CV-204', 'name': 'Mill feed', 'source': 'field', 'lengthM': 260, 'speedMs': 2.4, 'widthMm': 1200,
     'pick': {'clean': [2088], 'damaged': [1583, 1614, 1723, 1805, 1818, 1851, 2205]}},
    {'id': 'CV-310', 'name': 'Test rig, splice bay', 'source': 'lab', 'lengthM': 36, 'speedMs': 1.1, 'widthMm': 800},
]

card = json.loads((HERE / 'data' / 'belt.json').read_text(encoding='utf-8'))
classes, alarm = card['classes'], {card['classes'].index(c) for c in card['alarm']}
rng = random.Random(3)
if OUT.exists():
    shutil.rmtree(OUT)
feed = {'classes': classes, 'note': 'Held-back test pictures from three public datasets (CC BY 4.0).',
        'sources': card['sources'], 'belts': []}
for belt in BELTS:
    rows = [p for p in card['pictures'] if p['split'] == 'test' and p['source'] == belt['source']]
    # One picture per group first, so near-copies do not fill the feed.
    rng.shuffle(rows)
    seen, clean, damaged = set(), [], []
    for p in rows:
        hurt = any(b[4] in alarm for b in p['boxes'])
        bucket = damaged if hurt else clean
        key = (p['group'], hurt)
        if key in seen and len(bucket) >= 6:
            continue
        seen.add(key)
        bucket.append(p)
    clean, damaged = clean[:10], damaged[:12]
    pick = belt.pop('pick', None)
    if pick:
        by_number = {int(p['file'].split('_')[1].split('.')[0]): p for p in rows}
        clean, damaged = [by_number[n] for n in pick['clean']], [by_number[n] for n in pick['damaged']]
    folder = OUT / belt['id']
    folder.mkdir(parents=True)
    frames = []
    for i, p in enumerate(clean + damaged):
        shutil.copy(HERE / 'data' / 'images' / p['file'], folder / f'{i:02d}.jpg')
        frames.append({'file': f"{belt['id']}/{i:02d}.jpg", 'width': p['width'], 'height': p['height'],
                       'damaged': p in damaged,
                       'labels': [{'class': classes[b[4]], 'box': b[:4]} for b in p['boxes']]})
    feed['belts'].append({**belt, 'frames': frames})
    print(belt['id'], len(clean), 'undamaged,', len(damaged), 'damaged')
(OUT / 'feed.json').write_text(json.dumps(feed, indent=1), encoding='utf-8')
