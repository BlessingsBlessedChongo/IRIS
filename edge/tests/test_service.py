import numpy as np

from iris_edge import engine
from iris_edge.detector import Detection
from iris_edge.journal import Journal
from iris_edge.plc import BeltStop
from iris_edge.service import Monitor
from iris_edge.sim_plc import SimPlc

W, H = 200, 100
# Random noise reads as a bright, sharp picture, so the camera-health rules stay quiet.
FRAME = np.random.default_rng(1).integers(0, 256, (H, W, 3), dtype=np.uint8)
TEAR = Detection('tear', 0.9, (140.0, 10.0, 180.0, 90.0))
JOINT = Detection('joint', 0.9, (20.0, 0.0, 180.0, 30.0))


class FakeCamera:
    def __init__(self, frames):
        self.frames, self.i = frames, 0

    def read(self):
        f = self.frames[self.i] if self.i < len(self.frames) else None
        self.i += 1
        return f


class FakeDetector:
    def __init__(self, script):
        self.script, self.i = script, 0

    def detect(self, frame):
        out = self.script[self.i] if self.i < len(self.script) else []
        self.i += 1
        return out


class SpyStop(BeltStop):
    calls = 0

    def stop(self):
        self.calls += 1
        return super().stop()


def make(tmp_path, script, port, frames=None, **stop_args):
    cfg = engine.default_config({'id': 'CV-T', 'lengthM': 420, 'speedMs': 3.2})
    journal = Journal(tmp_path / 'j.db')
    stop = SpyStop('127.0.0.1', port, **stop_args)
    camera = FakeCamera(frames if frames is not None else [FRAME] * len(script))
    return Monitor('CV-T', camera, FakeDetector(script), cfg, stop, journal), journal, stop


def drive(monitor, ticks, start=0, dt=250):
    for i in range(ticks):
        monitor.tick(start + i * dt)


def test_a_tear_trips_the_belt_and_the_coil_really_reads_on(tmp_path):
    plc = SimPlc(5531).start()
    try:
        monitor, journal, _ = make(tmp_path, [[TEAR]] * 10, 5531)
        assert BeltStop('127.0.0.1', 5531).is_stopped() is False
        drive(monitor, 10)
        assert BeltStop('127.0.0.1', 5531).is_stopped() is True
        assert monitor.state['belt'] == 'STOPPED' and monitor.stop_confirmed and not monitor.stop_pending
        plc_rows = journal.entries('plc')
        assert len(plc_rows) == 1 and plc_rows[0]['detail']['confirmed'] is True
        assert [e['kind'] for e in journal.entries()][:3] == ['alarm', 'trip', 'plc']
        # the box reached the engine as fractions of the frame
        assert monitor.state['alarms'][0]['box'] == [0.7, 0.1, 0.9, 0.9]
    finally:
        plc.stop()


def test_an_unconfirmed_stop_is_journalled_as_failed_and_retried_until_confirmed(tmp_path):
    monitor, journal, stop = make(tmp_path, [[TEAR]] * 12, 5532, attempts=1, timeout=0.3)
    drive(monitor, 8)  # the 8th frame trips; the PLC is not there
    assert monitor.stop_pending and not monitor.stop_confirmed
    first = journal.entries('plc')
    assert len(first) == 1 and first[0]['detail']['confirmed'] is False
    assert 'NOT CONFIRMED' in first[0]['detail']['message'] and monitor.alerts
    drive(monitor, 2, start=2000)  # still down: tried again each tick
    assert stop.calls == 3 and len(journal.entries('plc')) == 3
    plc = SimPlc(5532).start()
    try:
        monitor.tick(3000)
        assert monitor.stop_confirmed and not monitor.stop_pending
        assert journal.entries('plc')[-1]['detail']['confirmed'] is True
        calls = stop.calls
        monitor.tick(3250)  # confirmed: no more writes
        assert stop.calls == calls
        assert BeltStop('127.0.0.1', 5532).is_stopped() is True
    finally:
        plc.stop()


def test_joints_alone_never_touch_the_plc(tmp_path):
    plc = SimPlc(5533).start()
    try:
        monitor, journal, stop = make(tmp_path, [[JOINT]] * 20, 5533)
        drive(monitor, 20)
        assert stop.calls == 0 and monitor.state['belt'] == 'RUNNING'
        assert BeltStop('127.0.0.1', 5533).is_stopped() is False
        assert [e['kind'] for e in journal.entries()] == ['joint']
    finally:
        plc.stop()


def test_a_camera_that_gives_no_picture_is_journalled_as_lost(tmp_path):
    monitor, journal, stop = make(tmp_path, [[]] * 3, 5534, frames=[FRAME, FRAME])
    drive(monitor, 20)  # two pictures, then nothing for 4.5 s
    faults = [e for e in journal.entries('camera') if e['detail']['event']['key'] == 'camera-lost']
    assert len(faults) == 1 and 'Camera signal lost' in faults[0]['detail']['message']
    assert stop.calls == 0


def test_the_journal_chain_verifies_at_the_end_of_a_run(tmp_path):
    monitor, journal, _ = make(tmp_path, [[TEAR]] * 10, 5535, attempts=1, timeout=0.2)
    drive(monitor, 12)
    assert len(journal.entries()) >= 4
    assert journal.verify() is None
