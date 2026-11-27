"""Builds the sample pictures for the station's "Test a picture" screen.

Usage: python make_samples.py
Writes web/public/samples/<n>.jpg and web/public/samples/samples.json.

The samples are held-back test pictures, a fixed number from each source, drawn with a
fixed seed and without looking at what the detector makes of them. The hand-held mine
photographs are included on purpose: the detector is weak there and a visitor should see it.
"""
import json
import random
import shutil
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent / 'web' / 'public' / 'samples'
# source, damaged?, how many
WANT = [('lab', True, 2), ('lab', False, 1), ('field', True, 3), ('field', False, 1), ('mine', True, 2), ('mine', False, 1)]
KIND = {'lab': 'Test belt filmed from above', 'field': 'Camera still or photograph', 'mine': 'Hand-held photograph at a mine'}

card = json.loads((HERE / 'data' / 'belt.json').read_text(encoding='utf-8'))
classes, alarm = card['classes'], {card['classes'].index(c) for c in card['alarm']}
rng = random.Random(11)
if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
samples = []
for source, damaged, count in WANT:
    rows = [p for p in card['pictures'] if p['split'] == 'test' and p['source'] == source
            and any(b[4] in alarm for b in p['boxes']) == damaged]
    rng.shuffle(rows)
    groups = set()
    for p in rows:
        if p['group'] in groups or count == 0:
            continue
        groups.add(p['group'])
        count -= 1
        name = f'{len(samples) + 1:02d}.jpg'
        shutil.copy(HERE / 'data' / 'images' / p['file'], OUT / name)
        labelled = sorted({classes[b[4]] for b in p['boxes']})
        samples.append({'file': name, 'kind': KIND[source], 'width': p['width'], 'height': p['height'],
                        'labelled': labelled,
                        # The field source labelled tears only, so "nothing labelled" there means "no tear".
                        'labelsCover': [classes[k] for k in p['known']]})
(OUT / 'samples.json').write_text(json.dumps({'note': 'Held-back test pictures (CC BY 4.0).', 'samples': samples}, indent=1), encoding='utf-8')
print(len(samples), 'samples')
