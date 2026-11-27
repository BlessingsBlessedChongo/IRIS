import sqlite3

import pytest

from iris_edge.journal import Journal
from iris_edge.plc import BeltStop
from iris_edge.sim_plc import SimPlc

PORT = 5521


@pytest.fixture(scope='module')
def plc():
    sim = SimPlc(PORT).start()
    yield sim
    sim.stop()


def test_stop_latches_the_coil_and_reads_it_back(plc):
    stop = BeltStop('127.0.0.1', PORT)
    assert stop.is_stopped() is False
    result = stop.stop()
    assert result.confirmed and result.attempts == 1 and result.coil == 17
    assert stop.is_stopped() is True


def test_only_the_stop_coil_changes(plc):
    BeltStop('127.0.0.1', PORT).stop()
    assert BeltStop('127.0.0.1', PORT, coil=16).is_stopped() is False
    assert BeltStop('127.0.0.1', PORT, coil=18).is_stopped() is False


def test_an_unreachable_plc_is_reported_not_hidden():
    result = BeltStop('127.0.0.1', 5999, attempts=2, timeout=0.3).stop()
    assert not result.confirmed and result.attempts == 2
    assert result.detail
    assert BeltStop('127.0.0.1', 5999, timeout=0.3).is_stopped() is None


def test_the_journal_chain_is_whole_after_normal_use(tmp_path):
    journal = Journal(tmp_path / 'j.db')
    journal.add(1000, 'CV-101', 'alarm', {'class': 'tear', 'score': 0.91})
    journal.add(2000, 'CV-101', 'trip', {'confirmed': True})
    assert journal.verify() is None
    assert [e['kind'] for e in journal.entries()] == ['alarm', 'trip']
    assert journal.entries('trip')[0]['detail'] == {'confirmed': True}


def test_the_database_refuses_to_change_or_delete_history(tmp_path):
    journal = Journal(tmp_path / 'j.db')
    journal.add(1000, 'CV-101', 'trip', {'confirmed': False})
    with pytest.raises(sqlite3.DatabaseError):
        journal.db.execute("UPDATE entry SET detail = '{\"confirmed\":true}'")
    with pytest.raises(sqlite3.DatabaseError):
        journal.db.execute('DELETE FROM entry')


def test_tampering_behind_the_triggers_back_is_found(tmp_path):
    path = tmp_path / 'j.db'
    journal = Journal(path)
    for i in range(4):
        journal.add(1000 * i, 'CV-204', 'alarm', {'n': i})
    raw = sqlite3.connect(str(path))
    raw.execute('DROP TRIGGER entry_no_update')
    raw.execute("UPDATE entry SET detail = '{\"n\":99}' WHERE id = 2")
    raw.commit()
    assert Journal(path).verify() == 2
