"""python -m iris_edge --source video.mp4 --belt CV-101 --model ../model --plc 127.0.0.1:5020 --journal iris.db --rate 4"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from . import engine
from .camera import Camera
from .detector import Detector
from .journal import Journal
from .plc import BeltStop
from .service import Monitor, run


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog='iris_edge', description='IRIS belt monitor: watches a camera and stops the belt on a confirmed tear.')
    p.add_argument('--source', required=True, help='video file, rtsp:// URL or webcam index')
    p.add_argument('--belt', default='CV-101', help='belt id used in the journal')
    p.add_argument('--model', required=True, help='folder holding model.json and the .onnx file')
    p.add_argument('--plc', default='127.0.0.1:5020', help='host:port of the PLC (Modbus TCP)')
    p.add_argument('--journal', default='iris.db', help='journal database file')
    p.add_argument('--rate', type=float, default=4.0, help='frames per second to analyse')
    p.add_argument('--loop', action='store_true', help='play a video file again when it ends')
    p.add_argument('--length', type=float, default=420.0, help='belt length in metres')
    p.add_argument('--speed', type=float, default=3.2, help='belt speed in metres per second')
    a = p.parse_args(argv)

    host, _, port = a.plc.rpartition(':')
    detector = Detector(a.model)
    card = json.loads((Path(a.model) / 'model.json').read_text(encoding='utf-8'))
    cfg = engine.default_config({'id': a.belt, 'lengthM': a.length, 'speedMs': a.speed}, engine.thresholds_from_model(card))
    journal = Journal(a.journal)
    camera = Camera(a.source, loop=a.loop)
    monitor = Monitor(a.belt, camera, detector, cfg, BeltStop(host or '127.0.0.1', int(port)), journal, say=lambda line: print(line, flush=True))
    print(f'Watching {a.source} as {a.belt} at {a.rate} frames a second. Ctrl+C to stop.', flush=True)
    try:
        run(monitor, rate=a.rate)
    except KeyboardInterrupt:
        pass
    finally:
        camera.close()
    broken = journal.verify()
    print('Journal chain is whole.' if broken is None else f'JOURNAL CHAIN BROKEN at entry {broken}.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
