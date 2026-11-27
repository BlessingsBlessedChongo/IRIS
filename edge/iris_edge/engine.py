"""The IRIS alarm engine, ported from web/src/engine/engine.ts.

Pure: no I/O and no clock reads. Time comes only from the frame's `timeMs`.
State, config, alarms and events are plain dicts that keep the TypeScript field
names (timeMs, alarmId, ...). That way an event printed here is directly
comparable with an entry in fixtures/cases.json and can go straight into the
journal as JSON.

Shapes (see types.ts):
  detection  {'cls', 'score', 'box': [x1, y1, x2, y2] as fractions 0..1 of the frame}
  frame      {'timeMs', 'detections', 'camera': {'ok', 'brightness', 'sharpness'}, 'detectorMs'?}
  event      {'type', 'frame', 'timeMs', ...}
Action functions (acknowledge, ...) return {'ok': True, 'events': [...]} or
{'ok': False, 'error': '...'}, as in TypeScript.
"""
from __future__ import annotations

import math
from typing import Any

DAMAGE_CLASSES = ['tear', 'hole', 'impact']
DET_CLASSES = ['tear', 'hole', 'impact', 'joint']
FALSE_ALARM_REASONS = ['shadow', 'water streak', 'spillage', 'joint', 'other']
DEFAULT_THRESHOLD = 0.3
MIN_RESET_NOTE = 10
PLC_STOP_COMMAND = 'Modbus TCP · write single coil 00017 = ON (belt stop)'

PRIORITY = {
    'tear': 1,
    'hole': 2,
    'impact': 2,
    'camera-lost': 3,
    'camera-dark': 3,
    'camera-blurred': 3,
    'detector-slow': 3,
}


def is_damage_key(key: str) -> bool:
    return key in DAMAGE_CLASSES


def thresholds_from_model(model: dict | None) -> dict[str, float]:
    """Per-class score cut-offs from model.json; a class the file does not name gets the default."""
    given = (model or {}).get('thresholds') or {}
    out = {}
    for cls in DET_CLASSES:
        v = given.get(cls)
        ok = isinstance(v, (int, float)) and not isinstance(v, bool) and 0 < v <= 1
        out[cls] = v if ok else DEFAULT_THRESHOLD
    return out


def default_config(belt: dict, thresholds: dict[str, float] | None = None) -> dict:
    """`belt` is {'id', 'lengthM', 'speedMs'}."""
    return {
        'beltId': belt['id'],
        'lengthM': belt['lengthM'],
        'speedMs': belt['speedMs'],
        'thresholds': thresholds if thresholds is not None else thresholds_from_model(None),
        'confirmHits': 3,
        'confirmWindow': 5,
        'tripHits': 8,
        'tripWindow': 10,
        'tripScoreFloor': 0.5,
        'clearFrames': 10,
        'jointGapFrames': 5,
        'healthFrames': 3,
        'shelveMs': 10 * 60 * 1000,
        'cameraLostMs': 3000,
        'darkFloor': 0.12,
        'sharpFloor': 12,
        'slowMs': 2000,
    }


def _empty_window() -> dict:
    return {'scores': [], 'missed': 0}


def initial_state(belt_id: str) -> dict:
    return {
        'beltId': belt_id,
        'belt': 'RUNNING',
        'frame': -1,
        'lastTimeMs': None,
        'lastPictureMs': None,
        'signalRefMs': None,
        'encoderOriginMs': None,
        'stoppedAtMs': None,
        'windows': {c: _empty_window() for c in DAMAGE_CLASSES},
        'joint': {'inSight': False, 'missed': 0},
        'health': {
            'lost': False,
            'darkRun': 0, 'darkOkRun': 0, 'dark': False,
            'blurRun': 0, 'blurOkRun': 0, 'blurred': False,
            'slowRun': 0, 'slowOkRun': 0, 'slow': False,
        },
        'shelved': {},
        'trip': None,
        'alarms': [],
        'nextAlarm': 1,
    }


def encoder_position(speed_ms: float, elapsed_ms: float, length_m: float) -> float:
    """Simulated encoder: metres from the splice, wrapping at the belt's length."""
    if length_m <= 0:
        return 0
    travelled = (speed_ms * max(0, elapsed_ms)) / 1000
    return math.fmod(travelled, length_m)


def lateral_zone(box: list[float]) -> str:
    """Across the belt, from the box's x-centre: thirds of the frame."""
    cx = (box[0] + box[2]) / 2
    if cx < 1 / 3:
        return 'left'
    if cx > 2 / 3:
        return 'right'
    return 'centre'


def position_at(state: dict, cfg: dict, time_ms: float) -> float:
    if state['encoderOriginMs'] is None:
        return 0
    # A stopped belt does not travel: the encoder holds its reading until the reset.
    at = state['stoppedAtMs'] if state['stoppedAtMs'] is not None else time_ms
    return encoder_position(cfg['speedMs'], at - state['encoderOriginMs'], cfg['lengthM'])


def is_monitored(state: dict) -> bool:
    """A blind camera must never read as a healthy belt."""
    h = state['health']
    return state['lastPictureMs'] is not None and not h['lost'] and not h['dark'] and not h['blurred']


def active_alarms(state: dict) -> list[dict]:
    return [a for a in state['alarms'] if a['state'] != 'CLEARED']


def _open_alarm(state: dict, key: str) -> dict | None:
    for a in state['alarms']:
        if a['key'] == key and a['state'] != 'CLEARED':
            return a
    return None


def _is_active(a: dict | None) -> bool:
    return a is not None and a['state'] in ('UNACK_ACTIVE', 'ACK_ACTIVE')


def _raise(state: dict, cfg: dict, key: str, time_ms: float, det: dict | None, events: list) -> dict:
    open_ = _open_alarm(state, key)
    position_m = position_at(state, cfg, time_ms)
    if open_:
        # Returned to normal but never acknowledged, and now back: the same alarm re-alarms.
        open_['state'] = 'UNACK_ACTIVE'
        open_['clearedAtMs'] = None
        open_['occurrences'] += 1
        if det:
            open_['box'] = det['box']
            open_['lateral'] = lateral_zone(det['box'])
            open_['score'] = det['score']
            open_['positionM'] = position_m
        events.append({'type': 'alarm-raised', 'frame': state['frame'], 'timeMs': time_ms, 'key': key,
                       'alarmId': open_['id'], 'priority': open_['priority'], 'again': True, 'box': open_['box']})
        return open_
    alarm = {
        'id': f"{state['beltId']}-{state['nextAlarm']:04d}",
        'beltId': state['beltId'],
        'key': key,
        'priority': PRIORITY[key],
        'state': 'UNACK_ACTIVE',
        'raisedAtMs': time_ms,
        'raisedFrame': state['frame'],
        'occurrences': 1,
        'clearedAtMs': None,
        'ackBy': None,
        'ackAtMs': None,
        'positionM': position_m if det else None,
        'lateral': lateral_zone(det['box']) if det else None,
        'score': det['score'] if det else None,
        'box': det['box'] if det else None,
        'tripped': False,
        'notDamage': None,
    }
    state['nextAlarm'] += 1
    state['alarms'].append(alarm)
    events.append({'type': 'alarm-raised', 'frame': state['frame'], 'timeMs': time_ms, 'key': key,
                   'alarmId': alarm['id'], 'priority': alarm['priority'], 'again': False, 'box': alarm['box']})
    return alarm


def _return_to_normal(state: dict, key: str, time_ms: float, events: list) -> None:
    alarm = _open_alarm(state, key)
    if not _is_active(alarm):
        return
    alarm['state'] = 'CLEARED' if alarm['state'] == 'ACK_ACTIVE' else 'UNACK_CLEARED'
    alarm['clearedAtMs'] = time_ms
    events.append({'type': 'alarm-cleared', 'frame': state['frame'], 'timeMs': time_ms, 'key': key,
                   'alarmId': alarm['id'], 'state': alarm['state']})


def _latch(bad: bool, run: int, ok_run: int, on: bool, frames: int) -> tuple[int, int, bool, bool]:
    """Raise after `frames` bad frames in a row, clear after `frames` good ones.

    Returns (run, ok_run, on, changed).
    """
    next_run = run + 1 if bad else 0
    next_ok = 0 if bad else ok_run + 1
    nxt = on
    if not on and next_run >= frames:
        nxt = True
    if on and next_ok >= frames:
        nxt = False
    return next_run, next_ok, nxt, nxt != on


def _best_of(detections: list[dict], cls: str, threshold: float) -> dict | None:
    best = None
    for d in detections:
        if d['cls'] != cls or d['score'] < threshold:
            continue
        if best is None or d['score'] > best['score']:
            best = d
    return best


def step(state: dict, cfg: dict, frame: dict) -> list[dict]:
    """Feed one frame. Mutates `state`, returns what happened on this frame.

    Every confirmation rule counts FRAMES; only camera loss and shelving use frame['timeMs'].
    """
    events: list[dict] = []
    t = frame['timeMs']
    state['frame'] += 1
    if state['encoderOriginMs'] is None:
        state['encoderOriginMs'] = t
    # Signal loss is timed from the last picture, or from the first frame slot if none ever came.
    if state['signalRefMs'] is None:
        state['signalRefMs'] = t

    for cls in DAMAGE_CLASSES:
        shelf = state['shelved'].get(cls)
        if shelf and t >= shelf['untilMs']:
            del state['shelved'][cls]
            state['windows'][cls] = _empty_window()
            events.append({'type': 'shelf-expired', 'frame': state['frame'], 'timeMs': t, 'key': cls})

    h = state['health']
    camera = frame['camera']
    if not camera['ok']:
        if not h['lost'] and t - state['signalRefMs'] >= cfg['cameraLostMs']:
            h['lost'] = True
            _raise(state, cfg, 'camera-lost', t, None, events)
        state['lastTimeMs'] = t
        return events

    state['lastPictureMs'] = t
    state['signalRefMs'] = t
    if h['lost']:
        h['lost'] = False
        _return_to_normal(state, 'camera-lost', t, events)

    dark_now = camera['brightness'] < cfg['darkFloor']
    h['darkRun'], h['darkOkRun'], h['dark'], changed = _latch(dark_now, h['darkRun'], h['darkOkRun'], h['dark'], cfg['healthFrames'])
    if changed:
        if h['dark']:
            _raise(state, cfg, 'camera-dark', t, None, events)
        else:
            _return_to_normal(state, 'camera-dark', t, events)

    # Sharpness means nothing on a dark picture, so it is only judged when there is light.
    blur_now = (not dark_now) and camera['sharpness'] < cfg['sharpFloor']
    if not dark_now:
        h['blurRun'], h['blurOkRun'], h['blurred'], changed = _latch(blur_now, h['blurRun'], h['blurOkRun'], h['blurred'], cfg['healthFrames'])
        if changed:
            if h['blurred']:
                _raise(state, cfg, 'camera-blurred', t, None, events)
            else:
                _return_to_normal(state, 'camera-blurred', t, events)

    if frame.get('detectorMs') is not None:
        h['slowRun'], h['slowOkRun'], h['slow'], changed = _latch(frame['detectorMs'] > cfg['slowMs'], h['slowRun'], h['slowOkRun'], h['slow'], cfg['healthFrames'])
        if changed:
            if h['slow']:
                _raise(state, cfg, 'detector-slow', t, None, events)
            else:
                _return_to_normal(state, 'detector-slow', t, events)

    state['lastTimeMs'] = t

    # A frame the camera could not see properly proves nothing either way: it must not
    # confirm damage, and above all it must not count towards "not seen" and clear an alarm.
    if dark_now or blur_now:
        return events

    detections = frame['detections']
    for cls in DAMAGE_CLASSES:
        if cls in state['shelved']:
            continue
        w = state['windows'][cls]
        best = _best_of(detections, cls, cfg['thresholds'][cls])
        w['scores'].append(best['score'] if best else 0)
        if len(w['scores']) > cfg['tripWindow']:
            del w['scores'][:len(w['scores']) - cfg['tripWindow']]
        w['missed'] = 0 if best else w['missed'] + 1

        alarm = _open_alarm(state, cls)
        hits = sum(1 for s in w['scores'][-cfg['confirmWindow']:] if s > 0)
        if best and not _is_active(alarm) and hits >= cfg['confirmHits']:
            alarm = _raise(state, cfg, cls, t, best, events)
        elif best and _is_active(alarm) and (alarm['score'] is None or best['score'] > alarm['score']):
            alarm['score'] = best['score']

        if _is_active(alarm) and w['missed'] >= cfg['clearFrames']:
            _return_to_normal(state, cls, t, events)
            continue

        if cls == 'tear' and best and _is_active(alarm) and state['belt'] == 'RUNNING':
            trip_hits = sum(1 for s in w['scores'] if s > 0)
            top = max(w['scores'])
            if trip_hits >= cfg['tripHits'] and top >= max(cfg['thresholds']['tear'], cfg['tripScoreFloor']):
                position_m = position_at(state, cfg, t)
                state['belt'] = 'STOPPED'
                state['stoppedAtMs'] = t
                alarm['tripped'] = True
                state['trip'] = {
                    'alarmId': alarm['id'],
                    'atMs': t,
                    'frame': state['frame'],
                    'positionM': position_m,
                    'lateral': lateral_zone(best['box']),
                    'score': top,
                    'reason': f"Longitudinal tear seen in {trip_hits} of the last {len(w['scores'])} frames",
                    'command': PLC_STOP_COMMAND,
                }
                events.append({'type': 'trip', 'frame': state['frame'], 'timeMs': t, 'key': 'tear',
                               'alarmId': alarm['id'], 'box': best['box']})

    # A joint (splice or repair patch) belongs on the belt. It is logged once per pass, never alarmed.
    joint = _best_of(detections, 'joint', cfg['thresholds']['joint'])
    if joint:
        if not state['joint']['inSight']:
            state['joint']['inSight'] = True
            events.append({'type': 'joint', 'frame': state['frame'], 'timeMs': t,
                           'positionM': position_at(state, cfg, t), 'lateral': lateral_zone(joint['box'])})
        state['joint']['missed'] = 0
    elif state['joint']['inSight']:
        state['joint']['missed'] += 1
        if state['joint']['missed'] >= cfg['jointGapFrames']:
            state['joint']['inSight'] = False

    return events


def _find(state: dict, alarm_id: str) -> dict | None:
    for a in state['alarms']:
        if a['id'] == alarm_id:
            return a
    return None


def acknowledge(state: dict, alarm_id: str, operator: str, time_ms: float) -> dict:
    alarm = _find(state, alarm_id)
    if not alarm:
        return {'ok': False, 'error': 'Alarm not found.'}
    if alarm['ackAtMs'] is not None:
        return {'ok': False, 'error': 'Already acknowledged.'}
    alarm['ackBy'] = operator
    alarm['ackAtMs'] = time_ms
    alarm['state'] = 'CLEARED' if alarm['state'] == 'UNACK_CLEARED' else 'ACK_ACTIVE'
    return {'ok': True, 'events': [{'type': 'acknowledged', 'frame': state['frame'], 'timeMs': time_ms,
                                    'key': alarm['key'], 'alarmId': alarm_id, 'operator': operator}]}


def mark_not_damage(state: dict, cfg: dict, alarm_id: str, operator: str, reason: str, time_ms: float) -> dict:
    """False alarm: closes the alarm and shelves that class on this belt so it cannot nag."""
    alarm = _find(state, alarm_id)
    if not alarm:
        return {'ok': False, 'error': 'Alarm not found.'}
    key = alarm['key']
    if not is_damage_key(key):
        return {'ok': False, 'error': 'Only a damage alarm can be marked as not damage.'}
    if alarm['notDamage']:
        return {'ok': False, 'error': 'Already marked as not damage.'}
    if reason not in FALSE_ALARM_REASONS:
        return {'ok': False, 'error': 'Pick a reason.'}
    if alarm['ackAtMs'] is None:
        alarm['ackBy'] = operator
        alarm['ackAtMs'] = time_ms
    alarm['notDamage'] = {'reason': reason, 'by': operator, 'atMs': time_ms}
    alarm['state'] = 'CLEARED'
    if alarm['clearedAtMs'] is None:
        alarm['clearedAtMs'] = time_ms
    state['shelved'][key] = {'untilMs': time_ms + cfg['shelveMs'], 'by': operator, 'reason': reason}
    state['windows'][key] = _empty_window()
    return {'ok': True, 'events': [{'type': 'not-damage', 'frame': state['frame'], 'timeMs': time_ms, 'key': key,
                                    'alarmId': alarm_id, 'operator': operator, 'reason': reason}]}


def unshelve(state: dict, cls: str, operator: str, time_ms: float) -> dict:
    if cls not in state['shelved']:
        return {'ok': False, 'error': 'Not shelved.'}
    del state['shelved'][cls]
    state['windows'][cls] = _empty_window()
    return {'ok': True, 'events': [{'type': 'unshelved', 'frame': state['frame'], 'timeMs': time_ms,
                                    'key': cls, 'operator': operator}]}


def can_reset(state: dict, note: str) -> dict:
    if not state['trip']:
        return {'ok': False, 'error': 'The belt is not tripped.'}
    alarm = _find(state, state['trip']['alarmId'])
    if alarm and alarm['ackAtMs'] is None:
        return {'ok': False, 'error': 'Acknowledge the tear alarm first.'}
    if len(note.strip()) < MIN_RESET_NOTE:
        return {'ok': False, 'error': f'Type a note of at least {MIN_RESET_NOTE} characters.'}
    return {'ok': True}


def reset_trip(state: dict, operator: str, note: str, time_ms: float) -> dict:
    check = can_reset(state, note)
    if not check['ok']:
        return check
    if state['encoderOriginMs'] is not None and state['stoppedAtMs'] is not None:
        state['encoderOriginMs'] += time_ms - state['stoppedAtMs']
    state['belt'] = 'RUNNING'
    state['stoppedAtMs'] = None
    state['trip'] = None
    # Old frames must not trip the restarted belt: a second trip needs fresh evidence.
    state['windows']['tear'] = _empty_window()
    return {'ok': True, 'events': [{'type': 'reset', 'frame': state['frame'], 'timeMs': time_ms,
                                    'operator': operator, 'note': note.strip()}]}


# --- journal wording (messages.ts) -------------------------------------------------------------

ALARM_TEXT = {
    'tear': 'Longitudinal tear',
    'hole': 'Hole in belt',
    'impact': 'Impact damage',
    'camera-lost': 'Camera signal lost',
    'camera-dark': 'Camera view too dark',
    'camera-blurred': 'Camera view blurred or obstructed',
    'detector-slow': 'Detector running slow',
}
LATERAL_TEXT: dict[str, Any] = {'left': 'left edge', 'centre': 'centre', 'right': 'right edge'}


def format_position(position_m: float | None, lateral: str | None) -> str:
    if position_m is None:
        return ''
    m = f'{math.floor(position_m + 0.5)} m'  # JS Math.round: halves go up
    return f'{m}, {LATERAL_TEXT[lateral]}' if lateral else m


def describe_event(event: dict, alarm: dict | None = None, trip: dict | None = None) -> tuple[str, str]:
    """(journal kind, plain sentence) for one engine event. `alarm` is the alarm it refers to."""
    t = event['type']
    where = format_position(alarm['positionM'], alarm['lateral']) if alarm else ''
    at = f' at {where}' if where else ''
    fault = event.get('key', '').startswith('camera') or event.get('key') == 'detector-slow'
    if t == 'alarm-raised':
        return ('camera' if fault else 'alarm'), f"{ALARM_TEXT[event['key']]}{at}{' (again)' if event['again'] else ''}"
    if t == 'alarm-cleared':
        return ('camera' if fault else 'cleared'), f"{ALARM_TEXT[event['key']]}: returned to normal"
    if t == 'trip':
        place = f" at {format_position(trip['positionM'], trip['lateral'])}" if trip else at
        return 'trip', f'Belt stopped. Longitudinal tear confirmed{place}'
    if t == 'joint':
        return 'joint', f"Joint passed camera at {format_position(event['positionM'], event['lateral'])}"
    if t == 'shelf-expired':
        return 'shelving', f"{ALARM_TEXT[event['key']]}: shelving ended, alarms on again"
    if t == 'acknowledged':
        return 'ack', f"{ALARM_TEXT[event['key']]}: acknowledged"
    if t == 'not-damage':
        return 'not-damage', f"{ALARM_TEXT[event['key']]}: marked not damage ({event['reason']}), shelved for 10 minutes"
    if t == 'unshelved':
        return 'shelving', f"{ALARM_TEXT[event['key']]}: shelving removed, alarms on again"
    if t == 'reset':
        return 'reset', f"Trip reset, belt restarted. Note: {event['note']}"
    return t, t
