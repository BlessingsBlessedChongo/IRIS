/*
 * Replays src/engine/fixtures/cases.json. A Python port of the engine is tested against the same file.
 *
 * File format
 *   config    every engine number (frame counts, floors, times). A case may override `thresholds`.
 *   defaults  dtMs and the camera reading used when a step does not give its own.
 *   cases[]   { name, thresholds?, steps[], expect[], final }
 *
 * The clock starts at 0. Steps run in order; each is one of:
 *   { repeat, detections?, camera?, dtMs?, detectorMs? }
 *       `repeat` frames. Each frame is stamped with the clock, then the clock moves on by dtMs.
 *       Boxes are [x1, y1, x2, y2] as fractions of the frame. No detections = an empty belt.
 *   { action: "acknowledge" | "not-damage", key, operator, reason? }
 *       acts on the newest open alarm with that key on this belt, stamped with the clock.
 *   { action: "unshelve", key, operator }   { action: "reset", operator, note }
 *       add "expectError": true when the engine must refuse the action (it then emits nothing).
 *   { waitMs }   moves the clock on without a frame.
 *
 * expect[] is the complete, ordered list of events the engine emits. Each entry must match the
 * event on every field it names. `frame` is the 0-based index of the frame that produced the
 * event; for an operator action it is the index of the last frame given.
 * final   the belt state and the belt's alarms (key and state, in the order raised) at the end.
 */
import { describe, expect, it } from 'vitest'
import raw from './fixtures/cases.json'
import { acknowledge, initialState, markNotDamage, resetTrip, step, unshelve } from './engine'
import type { ActionResult, AlarmKey, CameraReading, DamageClass, Detection, DetClass, EngineConfig, EngineEvent, FalseAlarmReason } from './types'

interface FrameStep {
  repeat: number
  detections?: Detection[]
  camera?: CameraReading
  dtMs?: number
  detectorMs?: number
}
interface ActionStep {
  action: 'acknowledge' | 'not-damage' | 'unshelve' | 'reset'
  key?: AlarmKey
  operator: string
  reason?: FalseAlarmReason
  note?: string
  expectError?: boolean
}
interface WaitStep {
  waitMs: number
}
type Step = FrameStep | ActionStep | WaitStep
interface Case {
  name: string
  thresholds?: Partial<Record<DetClass, number>>
  steps: Step[]
  expect: Array<Record<string, unknown>>
  final: { belt: string; alarms: Array<{ key: string; state: string }> }
}
interface CaseFile {
  config: Omit<EngineConfig, 'beltId'>
  defaults: { dtMs: number; camera: CameraReading }
  cases: Case[]
}

const file = raw as unknown as CaseFile

function run(c: Case): { events: EngineEvent[]; state: ReturnType<typeof initialState> } {
  const cfg: EngineConfig = { ...file.config, beltId: 'CV-TEST', thresholds: { ...file.config.thresholds, ...c.thresholds } }
  const state = initialState(cfg.beltId)
  const events: EngineEvent[] = []
  let clock = 0
  for (const s of c.steps) {
    if ('waitMs' in s) {
      clock += s.waitMs
    } else if ('action' in s) {
      const open = [...state.alarms].reverse().find((a) => a.key === s.key && a.state !== 'CLEARED')
      let result: ActionResult
      if (s.action === 'acknowledge') result = acknowledge(state, open?.id ?? '', s.operator, clock)
      else if (s.action === 'not-damage') result = markNotDamage(state, cfg, open?.id ?? '', s.operator, s.reason ?? 'other', clock)
      else if (s.action === 'unshelve') result = unshelve(state, s.key as DamageClass, s.operator, clock)
      else result = resetTrip(state, s.operator, s.note ?? '', clock)
      expect(result.ok, `${s.action} in "${c.name}"`).toBe(!s.expectError)
      if (result.ok) events.push(...result.events)
    } else {
      for (let i = 0; i < s.repeat; i++) {
        events.push(
          ...step(state, cfg, {
            timeMs: clock,
            detections: s.detections ?? [],
            camera: s.camera ?? file.defaults.camera,
            detectorMs: s.detectorMs,
          }),
        )
        clock += s.dtMs ?? file.defaults.dtMs
      }
    }
  }
  return { events, state }
}

describe('scripted cases (shared with the Python port)', () => {
  it('has cases', () => {
    expect(file.cases.length).toBeGreaterThanOrEqual(8)
  })
  for (const c of file.cases) {
    it(c.name, () => {
      const { events, state } = run(c)
      const seen = events.map((e) => ({ ...e }) as Record<string, unknown>)
      const brief = seen.map((e) => `${String(e.frame)}:${String(e.type)}:${String(e.key ?? '')}`)
      expect(brief).toEqual(c.expect.map((e) => `${String(e.frame)}:${String(e.type)}:${String(e.key ?? '')}`))
      c.expect.forEach((want, i) => expect(seen[i]).toMatchObject(want))
      expect(state.belt).toBe(c.final.belt)
      expect(state.alarms.map((a) => ({ key: a.key, state: a.state }))).toEqual(c.final.alarms)
    })
  }
})
