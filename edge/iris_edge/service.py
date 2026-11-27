"""The monitor: camera -> detector -> engine -> journal, and the belt stop when the engine trips.

One `tick` is one frame slot. The engine decides; this file only feeds it and acts on
its trip event. A trip that the PLC did not confirm is the dangerous case, so it is
journalled as a failure, shouted on stderr, and the stop is retried on every following
tick until the coil reads back ON.
"""
from __future__ import annotations

import logging
import sys
import time
from typing import Callable

from . import engine
from .detector import view_health

log = logging.getLogger('iris_edge')


class Monitor:
    def __init__(self, belt: str, camera, detector, config: dict, belt_stop, journal, say: Callable[[str], None] | None = None):
        self.belt = belt
        self.camera = camera
        self.detector = detector
        self.cfg = config
        self.belt_stop = belt_stop
        self.journal = journal
        self.say = say  # called with one plain line per journal entry
        self.state = engine.initial_state(belt)
        self.stop_pending = False   # the engine tripped and the PLC has not confirmed yet
        self.stop_confirmed = False
        self.stop_tries = 0
        self.alerts: list[str] = []  # loud messages, kept for callers and tests

    # -- journal -------------------------------------------------------------------------------
    def _write(self, now_ms: float, kind: str, message: str, **detail) -> None:
        self.journal.add(int(now_ms), self.belt, kind, {'message': message, **detail})
        if self.say:
            self.say(f'{int(now_ms)} {self.belt} {kind}: {message}')

    def _alarm_for(self, event: dict) -> dict | None:
        return engine._find(self.state, event['alarmId']) if 'alarmId' in event else None

    # -- the belt stop -------------------------------------------------------------------------
    def _try_stop(self, now_ms: float) -> None:
        self.stop_tries += 1
        try:
            result = self.belt_stop.stop()
            info, ok = result.as_dict(), bool(result.confirmed)
        except Exception as error:  # the stop must never take the monitor down
            info, ok = {'confirmed': False, 'detail': f'{type(error).__name__}: {error}'}, False
        info['try'] = self.stop_tries
        if ok:
            self.stop_pending, self.stop_confirmed = False, True
            self._write(now_ms, 'plc', f"Belt stop confirmed: coil {info.get('coil')} written and read back ON", **info)
        else:
            message = f"BELT STOP NOT CONFIRMED (try {self.stop_tries}): {info.get('detail')}. Retrying."
            self._write(now_ms, 'plc', message, **info)
            self.alerts.append(message)
            log.error(message)
            print(f'*** {self.belt} {message}', file=sys.stderr, flush=True)

    # -- one frame slot ------------------------------------------------------------------------
    def tick(self, now_ms: float) -> list[dict]:
        frame = self.camera.read()
        detections: list[dict] = []
        detector_ms = None
        if frame is None:
            # What the engine expects of a lost camera: not ok, nothing seen.
            cam = {'ok': False, 'brightness': 0.0, 'sharpness': 0.0}
        else:
            brightness, sharpness = view_health(frame)
            cam = {'ok': True, 'brightness': brightness, 'sharpness': sharpness}
            height, width = frame.shape[:2]
            started = time.perf_counter()
            try:
                found = self.detector.detect(frame)
                detector_ms = (time.perf_counter() - started) * 1000
                for d in found:
                    x1, y1, x2, y2 = d.box
                    # the engine wants fractions of the frame, not pixels
                    box = [min(1.0, max(0.0, v)) for v in (x1 / width, y1 / height, x2 / width, y2 / height)]
                    detections.append({'cls': d.cls, 'score': d.score, 'box': box})
            except Exception as error:
                # A detector that cannot run is as blind as a lost camera; never read as a healthy belt.
                cam = {'ok': False, 'brightness': 0.0, 'sharpness': 0.0}
                detections = []
                self._write(now_ms, 'detector', f'Detector failed: {type(error).__name__}: {error}')

        events = engine.step(self.state, self.cfg, {'timeMs': now_ms, 'detections': detections, 'camera': cam, 'detectorMs': detector_ms})
        for event in events:
            kind, message = engine.describe_event(event, self._alarm_for(event), self.state['trip'] if event['type'] == 'trip' else None)
            self._write(now_ms, kind, message, event=event)
            if event['type'] == 'trip':
                self.stop_pending, self.stop_confirmed, self.stop_tries = True, False, 0
                self._try_stop(now_ms)
        # The trip tick already tried once; a later tick retries until confirmed.
        if self.stop_pending and not any(e['type'] == 'trip' for e in events):
            self._try_stop(now_ms)
        # A reset in the engine means a new trip would need a new stop, so nothing is carried over.
        return events


def run(monitor: Monitor, rate: float = 4.0, max_ticks: int | None = None, stop: Callable[[], bool] | None = None,
        clock: Callable[[], float] = time.time, sleep: Callable[[float], None] = time.sleep) -> None:
    """Call `tick` `rate` times a second until `max_ticks`, `stop()` or the file ends."""
    period = 1.0 / rate
    n = 0
    next_at = time.monotonic()
    while (max_ticks is None or n < max_ticks) and not (stop and stop()):
        monitor.tick(clock() * 1000)
        n += 1
        if getattr(monitor.camera, 'finished', False):
            break
        next_at += period
        wait = next_at - time.monotonic()
        if wait > 0:
            sleep(wait)
        else:
            next_at = time.monotonic()  # behind schedule: do not try to catch up in a burst
