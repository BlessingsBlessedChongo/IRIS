"""Replays web/src/engine/fixtures/cases.json exactly as web/src/engine/cases.test.ts does."""
import json
from pathlib import Path

import pytest

from iris_edge.engine import acknowledge, initial_state, mark_not_damage, reset_trip, step, unshelve

FILE = json.loads((Path(__file__).resolve().parent / '..' / '..' / 'web' / 'src' / 'engine' / 'fixtures' / 'cases.json').resolve().read_text(encoding='utf-8'))


def run(case):
    cfg = {**FILE['config'], 'beltId': 'CV-TEST', 'thresholds': {**FILE['config']['thresholds'], **case.get('thresholds', {})}}
    state = initial_state(cfg['beltId'])
    events = []
    clock = 0
    for s in case['steps']:
        if 'waitMs' in s:
            clock += s['waitMs']
        elif 'action' in s:
            # the newest open alarm with that key on this belt
            open_ = next((a for a in reversed(state['alarms']) if a['key'] == s.get('key') and a['state'] != 'CLEARED'), None)
            alarm_id = open_['id'] if open_ else ''
            if s['action'] == 'acknowledge':
                result = acknowledge(state, alarm_id, s['operator'], clock)
            elif s['action'] == 'not-damage':
                result = mark_not_damage(state, cfg, alarm_id, s['operator'], s.get('reason', 'other'), clock)
            elif s['action'] == 'unshelve':
                result = unshelve(state, s['key'], s['operator'], clock)
            else:
                result = reset_trip(state, s['operator'], s.get('note', ''), clock)
            assert result['ok'] == (not s.get('expectError', False)), f"{s['action']} in \"{case['name']}\""
            if result['ok']:
                events.extend(result['events'])
        else:
            for _ in range(s['repeat']):
                events.extend(step(state, cfg, {
                    'timeMs': clock,
                    'detections': s.get('detections', []),
                    'camera': s.get('camera', FILE['defaults']['camera']),
                    'detectorMs': s.get('detectorMs'),
                }))
                clock += s.get('dtMs', FILE['defaults']['dtMs'])
    return events, state


def test_has_cases():
    assert len(FILE['cases']) >= 8


@pytest.mark.parametrize('case', FILE['cases'], ids=[c['name'][:60] for c in FILE['cases']])
def test_case(case):
    events, state = run(case)

    def brief(e):
        return f"{e.get('frame')}:{e.get('type')}:{e.get('key', '')}"

    assert [brief(e) for e in events] == [brief(e) for e in case['expect']]
    for want, seen in zip(case['expect'], events):
        for field, value in want.items():
            assert seen[field] == value, f"{brief(want)} field {field}"
    assert state['belt'] == case['final']['belt']
    assert [{'key': a['key'], 'state': a['state']} for a in state['alarms']] == case['final']['alarms']
