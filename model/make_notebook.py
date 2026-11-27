"""Builds IRIS_train.ipynb: a self-contained Colab notebook holding the current code.

Usage: python make_notebook.py
The notebook writes the iris_model package to disk, downloads the datasets,
trains on Colab's free graphics card and hands back one zip file.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent


def code(text: str) -> dict:
    return {'cell_type': 'code', 'metadata': {}, 'execution_count': None, 'outputs': [], 'source': text}


def words(text: str) -> dict:
    return {'cell_type': 'markdown', 'metadata': {}, 'source': text}


cells = [
    words('# IRIS: train the belt-damage detector\n\n'
          '1. **Runtime → Change runtime type → T4 GPU → Save.**\n'
          '2. **Runtime → Run all.**\n'
          '3. When the box appears under step 2, paste your Roboflow Private API Key and press Enter.\n'
          '4. Wait about 50 minutes. A file called `iris_run.zip` downloads by itself at the end.\n'),
    code('import torch\nassert torch.cuda.is_available(), "No graphics card: choose Runtime > Change runtime type > T4 GPU, then Run all again."\n'
         'print(torch.__version__, torch.cuda.get_device_name(0))\n!pip -q install onnx onnxruntime\n!mkdir -p iris_model && touch iris_model/__init__.py'),
]
for name in ('net', 'loss', 'data', 'evaluate', 'train', 'export'):
    cells.append(code(f'%%writefile iris_model/{name}.py\n' + (HERE / 'iris_model' / f'{name}.py').read_text(encoding='utf-8')))
cells += [
    words('## Step 2: the datasets (paste the key in the box below)'),
    code('import os, getpass\nos.environ["ROBOFLOW_API_KEY"] = getpass.getpass("Roboflow Private API Key: ").strip()\n!python -m iris_model.data'),
    words('## Step 3: training'),
    code('!python -m iris_model.train --epochs 120 --size 416 --batch 16 --workers 2 --out runs'),
    words('## Step 4: measure on the held-back pictures, export, download'),
    code('!python -m iris_model.evaluate runs/best.pt\n!python -m iris_model.export runs/best.pt runs/export\n'
         '!cd runs && zip -q -r ../iris_run.zip best.pt history.json measured.json export\n'
         'from google.colab import files\nfiles.download("iris_run.zip")'),
]
notebook = {'cells': cells, 'metadata': {'accelerator': 'GPU', 'colab': {'gpuType': 'T4', 'provenance': []},
                                         'kernelspec': {'display_name': 'Python 3', 'name': 'python3'}, 'language_info': {'name': 'python'}},
            'nbformat': 4, 'nbformat_minor': 0}
target = HERE / 'IRIS_train.ipynb'
target.write_text(json.dumps(notebook, indent=1), encoding='utf-8')
print('wrote', target)
