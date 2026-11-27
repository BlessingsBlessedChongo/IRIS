import { describe, expect, it } from 'vitest'
import {
  acknowledge,
  activeAlarms,
  canReset,
  defaultConfig,
  encoderPosition,
  initialState,
  isMonitored,
  lateralZone,
  markNotDamage,
  positionAt,
  resetTrip,
  step,
  thresholdsFromModel,
  unshelve,
} from './engine'
import { describeEvent } from './messages'
import type { BeltState, Box, CameraReading, DetClass, Detection, EngineConfig, EngineEvent } from './types'

const GOOD: CameraReading = { ok: true, brightness: 0.45, sharpness: 300 }
const RIGHT: Box = [0.7, 0.1, 0.9, 0.9]

function det(cls: DetClass, score = 0.9, box: Box = RIGHT): Detection {
  return { cls, score, box }
}

function setup(thresholds?: Record<string, number>): { state: BeltState; cfg: EngineConfig; clock: { t: number } } {
  const cfg = defaultConfig({ id: 'CV-101', lengthM: 420, speedMs: 3.2 }, thresholdsFromModel({ thresholds }))
  return { state: initialState('CV-101'), cfg, clock: { t: 0 } }
}

/** Feed n frames 250 ms apart. */
function feed(
  s: ReturnType<typeof setup>,
  n: number,
  detections: Detection[] = [],
  camera: CameraReading = GOOD,
  dtMs = 250,
): EngineEvent[] {
  const out: EngineEvent[] = []
  for (let i = 0; i < n; i++) {
    out.push(...step(s.state, s.cfg, { timeMs: s.clock.t, detections, camera }))
    s.clock.t += dtMs
  }
  return out
}

const types = (events: EngineEvent[]): string[] => events.map((e) => e.type)

describe('confirmation', () => {
  it('raises nothing for one stray frame', () => {
    const s = setup()
    const events = [...feed(s, 4), ...feed(s, 1, [det('tear')]), ...feed(s, 10)]
    expect(events).toEqual([])
    expect(s.state.alarms).toEqual([])
  })

  it('raises nothing for two frames in five', () => {
    const s = setup()
    const events = [...feed(s, 1, [det('tear')]), ...feed(s, 3), ...feed(s, 1, [det('tear')]), ...feed(s, 6)]
    expect(events).toEqual([])
  })

  it('raises on the third sighting within five frames', () => {
    const s = setup()
    feed(s, 1, [det('tear')])
    feed(s, 1)
    feed(s, 1, [det('tear')])
    feed(s, 1)
    const events = feed(s, 1, [det('tear')])
    expect(types(events)).toEqual(['alarm-raised'])
    expect(events[0]).toMatchObject({ frame: 4, key: 'tear', priority: 1 })
    expect(s.state.alarms[0]).toMatchObject({ state: 'UNACK_ACTIVE', lateral: 'right', tripped: false })
  })

  it('gives hole and impact priority 2 and never trips on them', () => {
    const s = setup()
    const events = feed(s, 12, [det('hole'), det('impact')])
    expect(events.map((e) => (e.type === 'alarm-raised' ? e.priority : e.type))).toEqual([2, 2])
    expect(s.state.belt).toBe('RUNNING')
  })

  it('ignores a detection below the class threshold', () => {
    const s = setup()
    expect(feed(s, 12, [det('tear', 0.29)])).toEqual([])
  })

  it('respects per-class thresholds from model.json', () => {
    const s = setup({ tear: 0.6, hole: 0.2 })
    expect(s.cfg.thresholds).toEqual({ tear: 0.6, hole: 0.2, impact: 0.3, joint: 0.3 })
    expect(feed(s, 12, [det('tear', 0.55)])).toEqual([])
    expect(types(feed(s, 3, [det('hole', 0.25)]))).toEqual(['alarm-raised'])
  })
})

describe('joint', () => {
  it('never alarms, and is logged once per pass', () => {
    const s = setup()
    const first = feed(s, 12, [det('joint', 0.97)])
    expect(types(first)).toEqual(['joint'])
    expect(s.state.alarms).toEqual([])
    feed(s, 5)
    expect(types(feed(s, 4, [det('joint', 0.97)]))).toEqual(['joint'])
    expect(s.state.belt).toBe('RUNNING')
  })

  it('is told apart from a tear in the same frame', () => {
    const s = setup()
    const events = feed(s, 3, [det('joint', 0.97, [0.1, 0, 0.9, 0.2]), det('tear', 0.8)])
    expect(types(events)).toEqual(['joint', 'alarm-raised'])
    expect(s.state.alarms.map((a) => a.key)).toEqual(['tear'])
  })
})

describe('trip', () => {
  it('stops the belt when a confirmed tear is in 8 of the last 10 frames', () => {
    const s = setup()
    const events = feed(s, 10, [det('tear', 0.94)])
    expect(events.map((e) => `${e.frame}:${e.type}`)).toEqual(['2:alarm-raised', '7:trip'])
    expect(s.state.belt).toBe('STOPPED')
    expect(s.state.trip).toMatchObject({ frame: 7, lateral: 'right', score: 0.94 })
    expect(s.state.trip?.command).toContain('coil 00017')
    expect(s.state.alarms[0]?.tripped).toBe(true)
  })

  it('does not trip on 7 of 10', () => {
    const s = setup()
    feed(s, 7, [det('tear')])
    feed(s, 3)
    expect(s.state.belt).toBe('RUNNING')
  })

  it('needs the best score to reach the floor of 0.5', () => {
    const s = setup()
    feed(s, 20, [det('tear', 0.45)])
    expect(s.state.belt).toBe('RUNNING')
    expect(activeAlarms(s.state)).toHaveLength(1)
    expect(types(feed(s, 1, [det('tear', 0.5)]))).toEqual(['trip'])
  })

  it('uses the class threshold as the floor when it is above 0.5', () => {
    const s = setup({ tear: 0.7 })
    feed(s, 10, [det('tear', 0.69)])
    expect(s.state.alarms).toEqual([])
    feed(s, 8, [det('tear', 0.7)])
    expect(s.state.belt).toBe('STOPPED')
  })
})

describe('alarm states', () => {
  it('returns to normal after 10 clear frames and stays listed until acknowledged', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    expect(feed(s, 9)).toEqual([])
    const events = feed(s, 1)
    expect(events[0]).toMatchObject({ type: 'alarm-cleared', state: 'UNACK_CLEARED' })
    expect(activeAlarms(s.state)).toHaveLength(1)
    const ack = acknowledge(s.state, s.state.alarms[0]!.id, 'N. Banda', s.clock.t)
    expect(ack.ok).toBe(true)
    expect(s.state.alarms[0]).toMatchObject({ state: 'CLEARED', ackBy: 'N. Banda' })
    expect(activeAlarms(s.state)).toHaveLength(0)
  })

  it('goes UNACK_ACTIVE, ACK_ACTIVE, CLEARED when acknowledged first', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    const id = s.state.alarms[0]!.id
    expect(s.state.alarms[0]?.state).toBe('UNACK_ACTIVE')
    acknowledge(s.state, id, 'N. Banda', 1234)
    expect(s.state.alarms[0]).toMatchObject({ state: 'ACK_ACTIVE', ackBy: 'N. Banda', ackAtMs: 1234 })
    feed(s, 10)
    expect(s.state.alarms[0]?.state).toBe('CLEARED')
  })

  it('refuses a second acknowledgement', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    const id = s.state.alarms[0]!.id
    expect(acknowledge(s.state, id, 'A', 1).ok).toBe(true)
    expect(acknowledge(s.state, id, 'B', 2).ok).toBe(false)
    expect(s.state.alarms[0]?.ackBy).toBe('A')
  })

  it('re-alarms the same alarm when the condition comes back before acknowledgement', () => {
    const s = setup()
    feed(s, 3, [det('tear')])
    feed(s, 10)
    const events = feed(s, 3, [det('tear')])
    expect(events[0]).toMatchObject({ type: 'alarm-raised', again: true })
    expect(s.state.alarms).toHaveLength(1)
    expect(s.state.alarms[0]).toMatchObject({ state: 'UNACK_ACTIVE', occurrences: 2 })
  })
})

describe('not damage', () => {
  it('needs a reason, closes the alarm and shelves the class on that belt', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    const id = s.state.alarms[0]!.id
    const result = markNotDamage(s.state, s.cfg, id, 'N. Banda', 'water streak', s.clock.t)
    expect(result.ok).toBe(true)
    expect(s.state.alarms[0]).toMatchObject({ state: 'CLEARED', notDamage: { reason: 'water streak', by: 'N. Banda' } })
    expect(s.state.shelved.hole?.untilMs).toBe(s.clock.t + 600_000)
    expect(feed(s, 12, [det('hole')])).toEqual([])
    // Other classes on the belt still alarm.
    expect(types(feed(s, 3, [det('impact')]))).toEqual(['alarm-raised'])
  })

  it('ends by itself after 10 minutes', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    markNotDamage(s.state, s.cfg, s.state.alarms[0]!.id, 'N. Banda', 'shadow', s.clock.t)
    s.clock.t += 600_000 - 1
    expect(feed(s, 1, [det('hole')], GOOD, 1)).toEqual([])
    const events = feed(s, 3, [det('hole')])
    expect(types(events)).toEqual(['shelf-expired', 'alarm-raised'])
  })

  it('can be un-shelved by the operator', () => {
    const s = setup()
    feed(s, 3, [det('hole')])
    markNotDamage(s.state, s.cfg, s.state.alarms[0]!.id, 'N. Banda', 'shadow', s.clock.t)
    expect(unshelve(s.state, 'hole', 'N. Banda', s.clock.t).ok).toBe(true)
    expect(s.state.shelved.hole).toBeUndefined()
    expect(types(feed(s, 3, [det('hole')]))).toEqual(['alarm-raised'])
    expect(unshelve(s.state, 'hole', 'N. Banda', s.clock.t).ok).toBe(false)
  })

  it('is refused for a camera fault', () => {
    const s = setup()
    feed(s, 3, [], { ok: true, brightness: 0.01, sharpness: 0 })
    const fault = s.state.alarms[0]!
    expect(fault.key).toBe('camera-dark')
    expect(markNotDamage(s.state, s.cfg, fault.id, 'N. Banda', 'other', 0).ok).toBe(false)
  })
})

describe('reset', () => {
  function tripped(): ReturnType<typeof setup> {
    const s = setup()
    feed(s, 8, [det('tear')])
    expect(s.state.belt).toBe('STOPPED')
    return s
  }

  it('is refused until the tear alarm is acknowledged', () => {
    const s = tripped()
    expect(canReset(s.state, 'Belt inspected, tear patched')).toMatchObject({ ok: false })
    expect(resetTrip(s.state, 'N. Banda', 'Belt inspected, tear patched', s.clock.t).ok).toBe(false)
    expect(s.state.belt).toBe('STOPPED')
  })

  it('is refused without a note of 10 characters', () => {
    const s = tripped()
    acknowledge(s.state, s.state.trip!.alarmId, 'N. Banda', s.clock.t)
    expect(resetTrip(s.state, 'N. Banda', ' patched ', s.clock.t).ok).toBe(false)
    expect(s.state.belt).toBe('STOPPED')
  })

  it('restarts the belt, and old frames cannot trip it again', () => {
    const s = tripped()
    acknowledge(s.state, s.state.trip!.alarmId, 'N. Banda', s.clock.t)
    const result = resetTrip(s.state, 'N. Banda', 'Belt inspected, tear patched', s.clock.t)
    expect(result.ok).toBe(true)
    expect(s.state).toMatchObject({ belt: 'RUNNING', trip: null })
    expect(types(feed(s, 7, [det('tear')]))).toEqual([])
    expect(types(feed(s, 1, [det('tear')]))).toEqual(['trip'])
  })

  it('is allowed after the tear was marked not damage', () => {
    const s = tripped()
    markNotDamage(s.state, s.cfg, s.state.trip!.alarmId, 'N. Banda', 'joint', s.clock.t)
    expect(resetTrip(s.state, 'N. Banda', 'Repair patch, not a tear', s.clock.t).ok).toBe(true)
  })
})

describe('camera health', () => {
  it('raises camera signal lost after 3 s without a picture and shows the belt as not monitored', () => {
    const s = setup()
    feed(s, 2)
    expect(isMonitored(s.state)).toBe(true)
    const none: CameraReading = { ok: false, brightness: 0, sharpness: 0 }
    expect(feed(s, 2, [], none, 1000)).toEqual([])
    const events = feed(s, 2, [], none, 1000)
    expect(events[0]).toMatchObject({ type: 'alarm-raised', key: 'camera-lost', priority: 3 })
    expect(isMonitored(s.state)).toBe(false)
    expect(types(feed(s, 1))).toEqual(['alarm-cleared'])
    expect(isMonitored(s.state)).toBe(true)
  })

  it('is not monitored before the first picture', () => {
    const s = setup()
    expect(isMonitored(s.state)).toBe(false)
  })

  it('raises camera view too dark after 3 dark frames', () => {
    const s = setup()
    const dark: CameraReading = { ok: true, brightness: 0.03, sharpness: 0 }
    expect(feed(s, 2, [], dark)).toEqual([])
    expect(feed(s, 1, [], dark)[0]).toMatchObject({ type: 'alarm-raised', key: 'camera-dark' })
    expect(isMonitored(s.state)).toBe(false)
    // A black picture is not also reported as blurred.
    expect(s.state.alarms.map((a) => a.key)).toEqual(['camera-dark'])
    expect(types(feed(s, 3))).toEqual(['alarm-cleared'])
  })

  it('raises camera view blurred or obstructed after 3 soft frames', () => {
    const s = setup()
    const soft: CameraReading = { ok: true, brightness: 0.45, sharpness: 3 }
    expect(feed(s, 3, [], soft)[0]).toMatchObject({ type: 'alarm-raised', key: 'camera-blurred', priority: 3 })
    expect(isMonitored(s.state)).toBe(false)
  })

  it('does not let a blind camera confirm damage or clear an alarm', () => {
    const s = setup()
    const dark: CameraReading = { ok: true, brightness: 0.03, sharpness: 0 }
    feed(s, 3, [det('tear')])
    feed(s, 15, [], dark)
    expect(s.state.alarms.find((a) => a.key === 'tear')?.state).toBe('UNACK_ACTIVE')
    const t = setup()
    feed(t, 12, [det('tear')], dark)
    expect(t.state.alarms.map((a) => a.key)).toEqual(['camera-dark'])
    expect(t.state.belt).toBe('RUNNING')
  })

  it('raises detector running slow after 3 frames slower than 2 s', () => {
    const s = setup()
    const slow = (ms: number): EngineEvent[] => {
      const e = step(s.state, s.cfg, { timeMs: s.clock.t, detections: [], camera: GOOD, detectorMs: ms })
      s.clock.t += 2500
      return e
    }
    expect([...slow(2400), ...slow(2400)]).toEqual([])
    expect(slow(2400)[0]).toMatchObject({ type: 'alarm-raised', key: 'detector-slow', priority: 3 })
    expect([...slow(300), ...slow(300)]).toEqual([])
    expect(types(slow(300))).toEqual(['alarm-cleared'])
  })
})

describe('position', () => {
  it('names the lateral zone from the box centre', () => {
    expect(lateralZone([0.0, 0, 0.3, 1])).toBe('left')
    expect(lateralZone([0.4, 0, 0.6, 1])).toBe('centre')
    expect(lateralZone([0.7, 0, 1.0, 1])).toBe('right')
    expect(lateralZone([0.0, 0, 1.0, 1])).toBe('centre')
  })

  it('wraps the encoder position at the belt length', () => {
    expect(encoderPosition(3.2, 10_000, 420)).toBeCloseTo(32)
    expect(encoderPosition(3.2, 131_250, 420)).toBeCloseTo(0)
    expect(encoderPosition(3.2, 140_000, 420)).toBeCloseTo(28)
    expect(encoderPosition(2, 5000, 0)).toBe(0)
  })

  it('records where the alarm was raised and holds the encoder while the belt is stopped', () => {
    const s = setup()
    feed(s, 8, [det('tear')], GOOD, 1000)
    expect(s.state.alarms[0]?.positionM).toBeCloseTo(6.4)
    expect(s.state.trip?.positionM).toBeCloseTo(22.4)
    s.clock.t += 60_000
    expect(positionAt(s.state, s.cfg, s.clock.t)).toBeCloseTo(22.4)
    acknowledge(s.state, s.state.trip!.alarmId, 'N. Banda', s.clock.t)
    resetTrip(s.state, 'N. Banda', 'Belt inspected, tear patched', s.clock.t)
    expect(positionAt(s.state, s.cfg, s.clock.t + 1000)).toBeCloseTo(25.6)
  })
})

describe('journal wording', () => {
  it('writes shift language, not scores', () => {
    const s = setup()
    const events = feed(s, 8, [det('tear')], GOOD, 1000)
    const lines = events.map((e) => describeEvent(e, s.state.alarms[0] ?? null, s.state.trip).message)
    expect(lines[0]).toBe('Longitudinal tear at 6 m, right edge')
    expect(lines[1]).toBe('Belt stopped. Longitudinal tear confirmed at 22 m, right edge')
    const joint = feed(setup(), 1, [det('joint', 0.9, [0.4, 0, 0.6, 1])])
    expect(describeEvent(joint[0]!, null)).toMatchObject({ type: 'joint', message: 'Joint passed camera at 0 m, centre' })
  })
})
