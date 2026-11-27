import type { ModelInfo } from '../detector/types'
import {
  acknowledge,
  defaultConfig,
  initialState,
  markNotDamage,
  resetTrip,
  step,
  thresholdsFromModel,
  unshelve,
} from '../engine/engine'
import { ALARM_TEXT, describeEvent, type JournalType } from '../engine/messages'
import type {
  ActionResult,
  Alarm,
  BeltState,
  Box,
  DamageClass,
  DetClass,
  Detection,
  EngineConfig,
  EngineEvent,
  FalseAlarmReason,
  FrameInput,
  Priority,
} from '../engine/types'
import type { BeltInfo, FeedFile, SourceKind } from '../feed/types'
import { createStore, useStore } from './createStore'
import { openPersist, type Persist } from './persist'
import { operatorName } from './session'

const MAX_EVIDENCE = 60
const MAX_JOURNAL = 2000
const MAX_ALARMS_PER_BELT = 200
const SAVE_DELAY_MS = 1200

export interface CameraRuntime {
  frames: number
  rateHz: number
  medianMs: number | null
  brightness: number | null
  sharpness: number | null
  /** Detections at or above their class threshold in the last analysed frame. */
  detections: Detection[]
  lastFrameMs: number | null
  source: SourceKind
  covered: boolean
  inEvent: boolean
  failedFrames: number
}

export interface JournalEntry {
  id: number
  timeMs: number
  beltId: string
  type: JournalType
  message: string
  priority: Priority | null
  operator: string | null
  alarmId: string | null
}

export interface DetectorStatus {
  status: 'loading' | 'ready' | 'failed'
  error: string | null
  kind: 'onnx' | 'stand-in' | null
  backend: string | null
  checked: { rows: number; columns: number } | null
  model: ModelInfo | null
}

export interface PlantState {
  phase: 'loading' | 'ready' | 'failed'
  error: string | null
  feed: FeedFile | null
  belts: BeltInfo[]
  engines: Record<string, BeltState>
  runtime: Record<string, CameraRuntime>
  journal: JournalEntry[]
  evidence: Record<string, string>
  detector: DetectorStatus
  storage: Persist['kind'] | null
}

export const plantStore = createStore<PlantState>({
  phase: 'loading',
  error: null,
  feed: null,
  belts: [],
  engines: {},
  runtime: {},
  journal: [],
  evidence: {},
  detector: { status: 'loading', error: null, kind: null, backend: null, checked: null, model: null },
  storage: null,
})

export function usePlant<S>(selector: (state: PlantState) => S): S {
  return useStore(plantStore, selector)
}

// The engine mutates these; React only ever sees the copies published from them.
const live: Record<string, BeltState> = {}
const configs: Record<string, EngineConfig> = {}
const timings: Record<string, { times: number[]; stamps: number[] }> = {}
let persist: Persist | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let nextJournalId = 1
let evidenceOrder: string[] = []

function emptyRuntime(): CameraRuntime {
  return {
    frames: 0,
    rateHz: 0,
    medianMs: null,
    brightness: null,
    sharpness: null,
    detections: [],
    lastFrameMs: null,
    source: 'demo',
    covered: false,
    inEvent: false,
    failedFrames: 0,
  }
}

function publishBelt(beltId: string, extra: Partial<PlantState> = {}): void {
  const state = live[beltId]
  if (!state) return
  plantStore.set((prev) => ({ ...prev, ...extra, engines: { ...prev.engines, [beltId]: structuredClone(state) } }))
}

function scheduleSave(): void {
  if (!persist || saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    const s = plantStore.get()
    void persist?.set('engines', live)
    void persist?.set('journal', s.journal)
    void persist?.set('evidence', { order: evidenceOrder, images: s.evidence })
  }, SAVE_DELAY_MS)
}

export function configFor(beltId: string): EngineConfig | null {
  return configs[beltId] ?? null
}

/** Load the belts and anything saved from earlier in the shift. */
export async function initPlant(feed: FeedFile): Promise<void> {
  persist = await openPersist()
  const savedEngines = (await persist.get<Record<string, BeltState>>('engines').catch(() => undefined)) ?? {}
  const savedJournal = (await persist.get<JournalEntry[]>('journal').catch(() => undefined)) ?? []
  const savedEvidence = await persist.get<{ order: string[]; images: Record<string, string> }>('evidence').catch(() => undefined)
  const engines: Record<string, BeltState> = {}
  const runtime: Record<string, CameraRuntime> = {}
  for (const belt of feed.belts) {
    const saved = savedEngines[belt.id]
    const state = saved && saved.beltId === belt.id && Array.isArray(saved.alarms) ? saved : initialState(belt.id)
    // Signal loss is timed afresh after a reload; the time the page was closed is not a camera fault.
    state.signalRefMs = null
    live[belt.id] = state
    configs[belt.id] = defaultConfig(belt)
    timings[belt.id] = { times: [], stamps: [] }
    engines[belt.id] = structuredClone(state)
    runtime[belt.id] = emptyRuntime()
  }
  evidenceOrder = savedEvidence?.order ?? []
  nextJournalId = savedJournal.reduce((m, j) => Math.max(m, j.id), 0) + 1
  plantStore.set((prev) => ({
    ...prev,
    phase: 'ready',
    feed,
    belts: feed.belts,
    engines,
    runtime,
    journal: savedJournal,
    evidence: savedEvidence?.images ?? {},
    storage: persist?.kind ?? null,
  }))
}

export function failPlant(error: string): void {
  plantStore.set((prev) => ({ ...prev, phase: 'failed', error }))
}

export function setDetector(detector: DetectorStatus): void {
  if (detector.model) {
    const thresholds = thresholdsFromModel({ thresholds: detector.model.thresholds })
    for (const cfg of Object.values(configs)) cfg.thresholds = thresholds
  }
  plantStore.set((prev) => ({ ...prev, detector }))
}

export function setRuntime(beltId: string, patch: Partial<CameraRuntime>): void {
  plantStore.set((prev) => {
    const current = prev.runtime[beltId]
    if (!current) return prev
    return { ...prev, runtime: { ...prev.runtime, [beltId]: { ...current, ...patch } } }
  })
}

function findAlarm(beltId: string, alarmId: string | null): Alarm | null {
  if (!alarmId) return null
  return live[beltId]?.alarms.find((a) => a.id === alarmId) ?? null
}

function journalFor(beltId: string, events: EngineEvent[]): JournalEntry[] {
  const state = live[beltId]
  return events.map((event) => {
    const alarmId = 'alarmId' in event ? event.alarmId : null
    const line = describeEvent(event, findAlarm(beltId, alarmId), state?.trip ?? null)
    const message = event.type === 'trip' && state?.trip ? `${line.message}. Command (simulated): ${state.trip.command}` : line.message
    return { id: nextJournalId++, timeMs: event.timeMs, beltId, type: line.type, message, priority: line.priority, operator: line.operator, alarmId }
  })
}

function withJournal(prev: PlantState, entries: JournalEntry[]): JournalEntry[] {
  if (entries.length === 0) return prev.journal
  const next = [...prev.journal, ...entries]
  return next.length > MAX_JOURNAL ? next.slice(next.length - MAX_JOURNAL) : next
}

function pruneAlarms(state: BeltState): void {
  let extra = state.alarms.length - MAX_ALARMS_PER_BELT
  if (extra <= 0) return
  state.alarms = state.alarms.filter((a) => {
    if (extra > 0 && a.state === 'CLEARED' && a.id !== state.trip?.alarmId) {
      extra--
      return false
    }
    return true
  })
}

export interface FrameExtras {
  inferMs: number
  /** Draws the analysed frame with the box and returns a JPEG data URL, or null if it cannot. */
  capture: (box: Box | null, label: string) => string | null
}

/** One analysed frame for one belt: run the alarm engine and record what it decided. */
export function ingest(beltId: string, frame: FrameInput, extras: FrameExtras | null): EngineEvent[] {
  const state = live[beltId]
  const cfg = configs[beltId]
  const timing = timings[beltId]
  if (!state || !cfg || !timing) return []
  const events = step(state, cfg, frame)

  const images: Record<string, string> = {}
  for (const event of events) {
    if (!extras) break
    if (event.type === 'alarm-raised' && event.box) {
      const img = extras.capture(event.box, ALARM_TEXT[event.key])
      if (img) images[event.alarmId] = img
    } else if (event.type === 'trip') {
      const img = extras.capture(event.box, ALARM_TEXT.tear)
      if (img) images[`trip:${event.alarmId}`] = img
    }
  }
  if (events.length) pruneAlarms(state)

  const prev = plantStore.get()
  const runtime = prev.runtime[beltId] ?? emptyRuntime()
  let nextRuntime = runtime
  if (frame.camera.ok) {
    if (extras) {
      timing.times.push(extras.inferMs)
      if (timing.times.length > 31) timing.times.shift()
    }
    timing.stamps.push(frame.timeMs)
    while (timing.stamps.length > 1 && frame.timeMs - (timing.stamps[0] ?? 0) > 10_000) timing.stamps.shift()
    const span = frame.timeMs - (timing.stamps[0] ?? frame.timeMs)
    const sorted = [...timing.times].sort((a, b) => a - b)
    nextRuntime = {
      ...runtime,
      frames: runtime.frames + 1,
      rateHz: span > 0 ? ((timing.stamps.length - 1) * 1000) / span : 0,
      medianMs: sorted.length ? (sorted[Math.floor(sorted.length / 2)] ?? null) : null,
      brightness: frame.camera.brightness,
      sharpness: frame.camera.sharpness,
      detections: frame.detections.filter((d) => d.score >= cfg.thresholds[d.cls]),
      lastFrameMs: frame.timeMs,
    }
  }

  const entries = journalFor(beltId, events)
  let evidence = prev.evidence
  const added = Object.keys(images)
  if (added.length) {
    evidence = { ...evidence, ...images }
    evidenceOrder = [...evidenceOrder.filter((k) => !added.includes(k)), ...added]
    while (evidenceOrder.length > MAX_EVIDENCE) {
      const drop = evidenceOrder.shift()
      if (drop) delete evidence[drop]
    }
  }
  publishBelt(beltId, {
    runtime: { ...prev.runtime, [beltId]: nextRuntime },
    journal: withJournal(prev, entries),
    evidence,
  })
  if (events.length) scheduleSave()
  return events
}

function act(beltId: string, result: ActionResult): ActionResult {
  if (result.ok) {
    const entries = journalFor(beltId, result.events)
    publishBelt(beltId, { journal: withJournal(plantStore.get(), entries) })
    scheduleSave()
  }
  return result
}

function beltOf(alarmId: string): string | null {
  for (const [beltId, state] of Object.entries(live)) {
    if (state.alarms.some((a) => a.id === alarmId)) return beltId
  }
  return null
}

export function operatorAcknowledge(alarmId: string): ActionResult {
  const beltId = beltOf(alarmId)
  const state = beltId ? live[beltId] : undefined
  if (!beltId || !state) return { ok: false, error: 'Alarm not found.' }
  return act(beltId, acknowledge(state, alarmId, operatorName(), Date.now()))
}

export function operatorNotDamage(alarmId: string, reason: FalseAlarmReason): ActionResult {
  const beltId = beltOf(alarmId)
  const state = beltId ? live[beltId] : undefined
  const cfg = beltId ? configs[beltId] : undefined
  if (!beltId || !state || !cfg) return { ok: false, error: 'Alarm not found.' }
  return act(beltId, markNotDamage(state, cfg, alarmId, operatorName(), reason, Date.now()))
}

export function operatorUnshelve(beltId: string, cls: DamageClass): ActionResult {
  const state = live[beltId]
  if (!state) return { ok: false, error: 'Belt not found.' }
  return act(beltId, unshelve(state, cls, operatorName(), Date.now()))
}

export function operatorReset(beltId: string, note: string): ActionResult {
  const state = live[beltId]
  if (!state) return { ok: false, error: 'Belt not found.' }
  return act(beltId, resetTrip(state, operatorName(), note, Date.now()))
}

/** Wipes the journal, the alarms, the evidence pictures and every belt's state. */
export async function clearDemoData(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  await persist?.clear().catch(() => undefined)
  evidenceOrder = []
  nextJournalId = 1
  const engines: Record<string, BeltState> = {}
  for (const beltId of Object.keys(live)) {
    const fresh = initialState(beltId)
    live[beltId] = fresh
    engines[beltId] = structuredClone(fresh)
    const timing = timings[beltId]
    if (timing) {
      timing.times = []
      timing.stamps = []
    }
  }
  plantStore.set((prev) => ({ ...prev, engines, journal: [], evidence: {} }))
}

export function thresholdList(model: ModelInfo | null): Array<{ cls: DetClass; value: number }> {
  const t = model?.thresholds ?? thresholdsFromModel(null)
  return (Object.keys(t) as DetClass[]).map((cls) => ({ cls, value: t[cls] }))
}
