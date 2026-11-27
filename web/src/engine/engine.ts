import type {
  ActionResult,
  Alarm,
  AlarmKey,
  BeltState,
  Box,
  ClassWindow,
  DamageClass,
  DetClass,
  Detection,
  EngineConfig,
  EngineEvent,
  FalseAlarmReason,
  FrameInput,
  Lateral,
  Priority,
} from './types'

export const DAMAGE_CLASSES: DamageClass[] = ['tear', 'hole', 'impact']
export const DET_CLASSES: DetClass[] = ['tear', 'hole', 'impact', 'joint']
export const FALSE_ALARM_REASONS: FalseAlarmReason[] = ['shadow', 'water streak', 'spillage', 'joint', 'other']
export const DEFAULT_THRESHOLD = 0.3
export const MIN_RESET_NOTE = 10
export const PLC_STOP_COMMAND = 'Modbus TCP · write single coil 00017 = ON (belt stop)'

export const PRIORITY: Record<AlarmKey, Priority> = {
  tear: 1,
  hole: 2,
  impact: 2,
  'camera-lost': 3,
  'camera-dark': 3,
  'camera-blurred': 3,
  'detector-slow': 3,
}

export function isDamageKey(key: AlarmKey): key is DamageClass {
  return key === 'tear' || key === 'hole' || key === 'impact'
}

/** Per-class score cut-offs from model.json; a class the file does not name gets the default. */
export function thresholdsFromModel(model: { thresholds?: Record<string, number> } | null | undefined): Record<DetClass, number> {
  const out = {} as Record<DetClass, number>
  for (const cls of DET_CLASSES) {
    const v = model?.thresholds?.[cls]
    out[cls] = typeof v === 'number' && v > 0 && v <= 1 ? v : DEFAULT_THRESHOLD
  }
  return out
}

export function defaultConfig(
  belt: { id: string; lengthM: number; speedMs: number },
  thresholds: Record<DetClass, number> = thresholdsFromModel(null),
): EngineConfig {
  return {
    beltId: belt.id,
    lengthM: belt.lengthM,
    speedMs: belt.speedMs,
    thresholds,
    confirmHits: 3,
    confirmWindow: 5,
    tripHits: 8,
    tripWindow: 10,
    tripScoreFloor: 0.5,
    clearFrames: 10,
    jointGapFrames: 5,
    healthFrames: 3,
    shelveMs: 10 * 60 * 1000,
    cameraLostMs: 3000,
    darkFloor: 0.12,
    sharpFloor: 12,
    slowMs: 2000,
  }
}

function emptyWindow(): ClassWindow {
  return { scores: [], missed: 0 }
}

export function initialState(beltId: string): BeltState {
  return {
    beltId,
    belt: 'RUNNING',
    frame: -1,
    lastTimeMs: null,
    lastPictureMs: null,
    signalRefMs: null,
    encoderOriginMs: null,
    stoppedAtMs: null,
    windows: { tear: emptyWindow(), hole: emptyWindow(), impact: emptyWindow() },
    joint: { inSight: false, missed: 0 },
    health: {
      lost: false,
      darkRun: 0,
      darkOkRun: 0,
      dark: false,
      blurRun: 0,
      blurOkRun: 0,
      blurred: false,
      slowRun: 0,
      slowOkRun: 0,
      slow: false,
    },
    shelved: {},
    trip: null,
    alarms: [],
    nextAlarm: 1,
  }
}

/** Simulated encoder: metres from the splice, wrapping at the belt's length. */
export function encoderPosition(speedMs: number, elapsedMs: number, lengthM: number): number {
  if (lengthM <= 0) return 0
  const travelled = (speedMs * Math.max(0, elapsedMs)) / 1000
  return travelled % lengthM
}

/** Across the belt, from the box's x-centre: thirds of the frame. */
export function lateralZone(box: Box): Lateral {
  const cx = (box[0] + box[2]) / 2
  if (cx < 1 / 3) return 'left'
  if (cx > 2 / 3) return 'right'
  return 'centre'
}

export function positionAt(state: BeltState, cfg: EngineConfig, timeMs: number): number {
  if (state.encoderOriginMs === null) return 0
  // A stopped belt does not travel: the encoder holds its reading until the reset.
  const at = state.stoppedAtMs ?? timeMs
  return encoderPosition(cfg.speedMs, at - state.encoderOriginMs, cfg.lengthM)
}

/** A blind camera must never read as a healthy belt. */
export function isMonitored(state: BeltState): boolean {
  const h = state.health
  return state.lastPictureMs !== null && !h.lost && !h.dark && !h.blurred
}

export function activeAlarms(state: BeltState): Alarm[] {
  return state.alarms.filter((a) => a.state !== 'CLEARED')
}

function openAlarm(state: BeltState, key: AlarmKey): Alarm | undefined {
  return state.alarms.find((a) => a.key === key && a.state !== 'CLEARED')
}

function isActive(a: Alarm | undefined): a is Alarm {
  return !!a && (a.state === 'UNACK_ACTIVE' || a.state === 'ACK_ACTIVE')
}

function raise(
  state: BeltState,
  cfg: EngineConfig,
  key: AlarmKey,
  timeMs: number,
  det: Detection | null,
  events: EngineEvent[],
): Alarm {
  const open = openAlarm(state, key)
  const positionM = positionAt(state, cfg, timeMs)
  if (open) {
    // Returned to normal but never acknowledged, and now back: the same alarm re-alarms.
    open.state = 'UNACK_ACTIVE'
    open.clearedAtMs = null
    open.occurrences += 1
    if (det) {
      open.box = det.box
      open.lateral = lateralZone(det.box)
      open.score = det.score
      open.positionM = positionM
    }
    events.push({ type: 'alarm-raised', frame: state.frame, timeMs, key, alarmId: open.id, priority: open.priority, again: true, box: open.box })
    return open
  }
  const alarm: Alarm = {
    id: `${state.beltId}-${String(state.nextAlarm).padStart(4, '0')}`,
    beltId: state.beltId,
    key,
    priority: PRIORITY[key],
    state: 'UNACK_ACTIVE',
    raisedAtMs: timeMs,
    raisedFrame: state.frame,
    occurrences: 1,
    clearedAtMs: null,
    ackBy: null,
    ackAtMs: null,
    positionM: det ? positionM : null,
    lateral: det ? lateralZone(det.box) : null,
    score: det ? det.score : null,
    box: det ? det.box : null,
    tripped: false,
    notDamage: null,
  }
  state.nextAlarm += 1
  state.alarms.push(alarm)
  events.push({ type: 'alarm-raised', frame: state.frame, timeMs, key, alarmId: alarm.id, priority: alarm.priority, again: false, box: alarm.box })
  return alarm
}

function returnToNormal(state: BeltState, key: AlarmKey, timeMs: number, events: EngineEvent[]): void {
  const alarm = openAlarm(state, key)
  if (!isActive(alarm)) return
  alarm.state = alarm.state === 'ACK_ACTIVE' ? 'CLEARED' : 'UNACK_CLEARED'
  alarm.clearedAtMs = timeMs
  events.push({ type: 'alarm-cleared', frame: state.frame, timeMs, key, alarmId: alarm.id, state: alarm.state })
}

/** Raise after `frames` bad frames in a row, clear after `frames` good ones. */
function latch(bad: boolean, run: number, okRun: number, on: boolean, frames: number): { run: number; okRun: number; on: boolean; changed: boolean } {
  const nextRun = bad ? run + 1 : 0
  const nextOk = bad ? 0 : okRun + 1
  let next = on
  if (!on && nextRun >= frames) next = true
  if (on && nextOk >= frames) next = false
  return { run: nextRun, okRun: nextOk, on: next, changed: next !== on }
}

function bestOf(detections: Detection[], cls: DetClass, threshold: number): Detection | null {
  let best: Detection | null = null
  for (const d of detections) {
    if (d.cls !== cls || d.score < threshold) continue
    if (!best || d.score > best.score) best = d
  }
  return best
}

/**
 * Feed one frame. Mutates `state`, returns what happened on this frame.
 * Every confirmation rule counts FRAMES; only camera loss and shelving use frame.timeMs.
 */
export function step(state: BeltState, cfg: EngineConfig, frame: FrameInput): EngineEvent[] {
  const events: EngineEvent[] = []
  const t = frame.timeMs
  state.frame += 1
  if (state.encoderOriginMs === null) state.encoderOriginMs = t
  // Signal loss is timed from the last picture, or from the first frame slot if none ever came.
  if (state.signalRefMs === null) state.signalRefMs = t

  for (const cls of DAMAGE_CLASSES) {
    const shelf = state.shelved[cls]
    if (shelf && t >= shelf.untilMs) {
      delete state.shelved[cls]
      state.windows[cls] = emptyWindow()
      events.push({ type: 'shelf-expired', frame: state.frame, timeMs: t, key: cls })
    }
  }

  const h = state.health
  if (!frame.camera.ok) {
    if (!h.lost && t - state.signalRefMs >= cfg.cameraLostMs) {
      h.lost = true
      raise(state, cfg, 'camera-lost', t, null, events)
    }
    state.lastTimeMs = t
    return events
  }

  state.lastPictureMs = t
  state.signalRefMs = t
  if (h.lost) {
    h.lost = false
    returnToNormal(state, 'camera-lost', t, events)
  }

  const darkNow = frame.camera.brightness < cfg.darkFloor
  const dark = latch(darkNow, h.darkRun, h.darkOkRun, h.dark, cfg.healthFrames)
  h.darkRun = dark.run
  h.darkOkRun = dark.okRun
  h.dark = dark.on
  if (dark.changed) {
    if (dark.on) raise(state, cfg, 'camera-dark', t, null, events)
    else returnToNormal(state, 'camera-dark', t, events)
  }

  // Sharpness means nothing on a dark picture, so it is only judged when there is light.
  const blurNow = !darkNow && frame.camera.sharpness < cfg.sharpFloor
  if (!darkNow) {
    const blur = latch(blurNow, h.blurRun, h.blurOkRun, h.blurred, cfg.healthFrames)
    h.blurRun = blur.run
    h.blurOkRun = blur.okRun
    h.blurred = blur.on
    if (blur.changed) {
      if (blur.on) raise(state, cfg, 'camera-blurred', t, null, events)
      else returnToNormal(state, 'camera-blurred', t, events)
    }
  }

  if (frame.detectorMs !== undefined) {
    const slow = latch(frame.detectorMs > cfg.slowMs, h.slowRun, h.slowOkRun, h.slow, cfg.healthFrames)
    h.slowRun = slow.run
    h.slowOkRun = slow.okRun
    h.slow = slow.on
    if (slow.changed) {
      if (slow.on) raise(state, cfg, 'detector-slow', t, null, events)
      else returnToNormal(state, 'detector-slow', t, events)
    }
  }

  state.lastTimeMs = t

  // A frame the camera could not see properly proves nothing either way: it must not
  // confirm damage, and above all it must not count towards "not seen" and clear an alarm.
  if (darkNow || blurNow) return events

  for (const cls of DAMAGE_CLASSES) {
    if (state.shelved[cls]) continue
    const w = state.windows[cls]
    const best = bestOf(frame.detections, cls, cfg.thresholds[cls])
    w.scores.push(best ? best.score : 0)
    if (w.scores.length > cfg.tripWindow) w.scores.splice(0, w.scores.length - cfg.tripWindow)
    w.missed = best ? 0 : w.missed + 1

    let alarm = openAlarm(state, cls)
    const hits = w.scores.slice(-cfg.confirmWindow).filter((s) => s > 0).length
    if (best && !isActive(alarm) && hits >= cfg.confirmHits) {
      alarm = raise(state, cfg, cls, t, best, events)
    } else if (best && isActive(alarm) && (alarm.score === null || best.score > alarm.score)) {
      alarm.score = best.score
    }

    if (isActive(alarm) && w.missed >= cfg.clearFrames) {
      returnToNormal(state, cls, t, events)
      continue
    }

    if (cls === 'tear' && best && isActive(alarm) && state.belt === 'RUNNING') {
      const tripHits = w.scores.filter((s) => s > 0).length
      const top = Math.max(...w.scores)
      if (tripHits >= cfg.tripHits && top >= Math.max(cfg.thresholds.tear, cfg.tripScoreFloor)) {
        const positionM = positionAt(state, cfg, t)
        state.belt = 'STOPPED'
        state.stoppedAtMs = t
        alarm.tripped = true
        state.trip = {
          alarmId: alarm.id,
          atMs: t,
          frame: state.frame,
          positionM,
          lateral: lateralZone(best.box),
          score: top,
          reason: `Longitudinal tear seen in ${tripHits} of the last ${w.scores.length} frames`,
          command: PLC_STOP_COMMAND,
        }
        events.push({ type: 'trip', frame: state.frame, timeMs: t, key: 'tear', alarmId: alarm.id, box: best.box })
      }
    }
  }

  // A joint (splice or repair patch) belongs on the belt. It is logged once per pass, never alarmed.
  const joint = bestOf(frame.detections, 'joint', cfg.thresholds.joint)
  if (joint) {
    if (!state.joint.inSight) {
      state.joint.inSight = true
      events.push({ type: 'joint', frame: state.frame, timeMs: t, positionM: positionAt(state, cfg, t), lateral: lateralZone(joint.box) })
    }
    state.joint.missed = 0
  } else if (state.joint.inSight) {
    state.joint.missed += 1
    if (state.joint.missed >= cfg.jointGapFrames) state.joint.inSight = false
  }

  return events
}

export function acknowledge(state: BeltState, alarmId: string, operator: string, timeMs: number): ActionResult {
  const alarm = state.alarms.find((a) => a.id === alarmId)
  if (!alarm) return { ok: false, error: 'Alarm not found.' }
  if (alarm.ackAtMs !== null) return { ok: false, error: 'Already acknowledged.' }
  alarm.ackBy = operator
  alarm.ackAtMs = timeMs
  alarm.state = alarm.state === 'UNACK_CLEARED' ? 'CLEARED' : 'ACK_ACTIVE'
  return { ok: true, events: [{ type: 'acknowledged', frame: state.frame, timeMs, key: alarm.key, alarmId, operator }] }
}

/** False alarm: closes the alarm and shelves that class on this belt so it cannot nag. */
export function markNotDamage(
  state: BeltState,
  cfg: EngineConfig,
  alarmId: string,
  operator: string,
  reason: FalseAlarmReason,
  timeMs: number,
): ActionResult {
  const alarm = state.alarms.find((a) => a.id === alarmId)
  if (!alarm) return { ok: false, error: 'Alarm not found.' }
  const key = alarm.key
  if (!isDamageKey(key)) return { ok: false, error: 'Only a damage alarm can be marked as not damage.' }
  if (alarm.notDamage) return { ok: false, error: 'Already marked as not damage.' }
  if (!FALSE_ALARM_REASONS.includes(reason)) return { ok: false, error: 'Pick a reason.' }
  if (alarm.ackAtMs === null) {
    alarm.ackBy = operator
    alarm.ackAtMs = timeMs
  }
  alarm.notDamage = { reason, by: operator, atMs: timeMs }
  alarm.state = 'CLEARED'
  alarm.clearedAtMs = alarm.clearedAtMs ?? timeMs
  state.shelved[key] = { untilMs: timeMs + cfg.shelveMs, by: operator, reason }
  state.windows[key] = emptyWindow()
  return { ok: true, events: [{ type: 'not-damage', frame: state.frame, timeMs, key, alarmId, operator, reason }] }
}

export function unshelve(state: BeltState, cls: DamageClass, operator: string, timeMs: number): ActionResult {
  if (!state.shelved[cls]) return { ok: false, error: 'Not shelved.' }
  delete state.shelved[cls]
  state.windows[cls] = emptyWindow()
  return { ok: true, events: [{ type: 'unshelved', frame: state.frame, timeMs, key: cls, operator }] }
}

export function canReset(state: BeltState, note: string): { ok: true } | { ok: false; error: string } {
  if (!state.trip) return { ok: false, error: 'The belt is not tripped.' }
  const alarm = state.alarms.find((a) => a.id === state.trip?.alarmId)
  if (alarm && alarm.ackAtMs === null) return { ok: false, error: 'Acknowledge the tear alarm first.' }
  if (note.trim().length < MIN_RESET_NOTE) return { ok: false, error: `Type a note of at least ${MIN_RESET_NOTE} characters.` }
  return { ok: true }
}

export function resetTrip(state: BeltState, operator: string, note: string, timeMs: number): ActionResult {
  const check = canReset(state, note)
  if (!check.ok) return check
  if (state.encoderOriginMs !== null && state.stoppedAtMs !== null) {
    state.encoderOriginMs += timeMs - state.stoppedAtMs
  }
  state.belt = 'RUNNING'
  state.stoppedAtMs = null
  state.trip = null
  // Old frames must not trip the restarted belt: a second trip needs fresh evidence.
  state.windows.tear = emptyWindow()
  return { ok: true, events: [{ type: 'reset', frame: state.frame, timeMs, operator, note: note.trim() }] }
}
