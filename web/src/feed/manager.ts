import { createOnnxDetector, loadModelInfo } from '../detector/client'
import { createStandInDetector } from '../detector/mock'
import type { DetectResult, Detector, ModelInfo } from '../detector/types'
import type { Box } from '../engine/types'
import { clearDemoData, configFor, failPlant, ingest, initPlant, plantStore, setDetector, setRuntime } from '../store/plant'
import { settingsStore } from '../store/session'
import { BeltCamera, FRAME_H, FRAME_W } from './camera'
import { cameraStats } from './cameraStats'
import { loadFeed, type DamageKind } from './types'

const TICK_MS = 100
const FAST_MS = 250
const SLOW_MS = 2000
/** A damage picture stays in view until the alarm logic has had this long and this many frames. */
const EVENT_MIN_MS = 6000
const EVENT_MIN_FRAMES = 14
const EVENT_MAX_MS = 20_000
const AFTER_EVENT_FAST_MS = 4000
const AUTO_MIN_MS = 60_000
const AUTO_SPREAD_MS = 30_000
const STATS_SIZE = 64
const EVIDENCE_W = 480

interface Slot {
  camera: BeltCamera
  busy: boolean
  lastAnalysisMs: number
  fastUntilMs: number
  /** Copy of the frame that went to the detector, kept for the evidence picture. */
  analysed: HTMLCanvasElement
  listeners: Set<() => void>
}

const slots = new Map<string, Slot>()
let detector: Detector | null = null
let model: ModelInfo | null = null
let viewed: string | null = null
let timer: ReturnType<typeof setInterval> | null = null
let nextAutoMs = 0
let inputCanvas: HTMLCanvasElement | null = null
let statsCanvas: HTMLCanvasElement | null = null
let started = false

export const isMock = new URLSearchParams(window.location.search).get('mock') === '1'
const baseUrl = new URL(import.meta.env.BASE_URL, window.location.href).href

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

function context(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas is not available.')
  return ctx
}

function scheduleAuto(nowMs: number): void {
  nextAutoMs = nowMs + AUTO_MIN_MS + Math.random() * AUTO_SPREAD_MS
}

/** Loads the belts, the saved shift and the detector, then starts the cameras. Safe to call twice. */
export async function startStation(): Promise<void> {
  if (started) return
  started = true
  try {
    const feed = await loadFeed(baseUrl)
    await initPlant(feed)
    for (const belt of feed.belts) {
      slots.set(belt.id, {
        camera: new BeltCamera(belt, baseUrl),
        busy: false,
        lastAnalysisMs: 0,
        fastUntilMs: 0,
        analysed: canvas(FRAME_W, FRAME_H),
        listeners: new Set(),
      })
    }
    // A belt that was tripped before a reload is still standing on its damaged stretch.
    const saved = plantStore.get().engines
    for (const [beltId, slot] of slots) {
      if (saved[beltId]?.belt === 'STOPPED') slot.camera.startEvent('tear', Date.now())
    }
  } catch (e) {
    failPlant(e instanceof Error ? e.message : String(e))
    return
  }

  try {
    model = await loadModelInfo(baseUrl)
    detector = isMock ? createStandInDetector() : await createOnnxDetector(model, baseUrl)
    setDetector({ status: 'ready', error: null, kind: detector.kind, backend: detector.backend, checked: detector.checked, model })
  } catch (e) {
    // Without a detector nothing is watched. The screens say so; the cameras still show.
    setDetector({ status: 'failed', error: e instanceof Error ? e.message : String(e), kind: null, backend: null, checked: null, model })
  }

  scheduleAuto(Date.now())
  timer = setInterval(tick, TICK_MS)
}

/**
 * Runs the detector once on any picture. The Test a picture screen uses this; it goes through
 * the same stretch to the model's input size as a camera frame, and touches no belt.
 */
export async function detectPicture(source: CanvasImageSource): Promise<DetectResult | null> {
  if (!detector || !model) return null
  const c = canvas(model.size, model.size)
  const ctx = context(c)
  ctx.drawImage(source, 0, 0, model.size, model.size)
  return detector.detect({ pixels: ctx.getImageData(0, 0, model.size, model.size).data, truth: null })
}

export function stopStation(): void {
  if (timer) clearInterval(timer)
  timer = null
  detector?.dispose()
  slots.forEach((s) => s.camera.dispose())
}

function tick(): void {
  const now = Date.now()
  const plant = plantStore.get()
  for (const [beltId, slot] of slots) {
    const cam = slot.camera
    const stopped = plant.engines[beltId]?.belt === 'STOPPED'
    if (cam.frozen && !stopped) {
      // The trip was reset: the belt moves on from the damaged stretch.
      cam.frozen = false
      if (cam.inEvent) endEvent(beltId, slot, now)
    }
    cam.frozen = stopped

    if (cam.inEvent && !stopped) {
      const age = now - (cam.eventStartedMs ?? now)
      if ((age >= EVENT_MIN_MS && cam.eventFrames >= EVENT_MIN_FRAMES) || age >= EVENT_MAX_MS) endEvent(beltId, slot, now)
    }

    const fast = !stopped && (beltId === viewed || cam.inEvent || now < slot.fastUntilMs)
    const every = fast ? FAST_MS : SLOW_MS
    if (now - slot.lastAnalysisMs >= every && !slot.busy) {
      // Keep to the schedule rather than to the tick, so 250 ms really is 4 frames a second.
      slot.lastAnalysisMs = now - slot.lastAnalysisMs < 2 * every ? slot.lastAnalysisMs + every : now
      void analyse(beltId, slot, now)
    } else if (beltId === viewed && !stopped) {
      // Between analysed frames the open belt still redraws, so the travel reads as smooth.
      if (cam.render(now)) slot.listeners.forEach((l) => l())
    }
  }

  if (now >= nextAutoMs) {
    scheduleAuto(now)
    if (settingsStore.get().autoEvents && detector) replayDamage('random', 'any')
  }
}

function endEvent(beltId: string, slot: Slot, nowMs: number): void {
  slot.camera.endEvent(nowMs)
  slot.fastUntilMs = nowMs + AFTER_EVENT_FAST_MS
  setRuntime(beltId, { inEvent: false })
}

async function analyse(beltId: string, slot: Slot, nowMs: number): Promise<void> {
  const cam = slot.camera
  slot.busy = true
  try {
    const has = cam.render(nowMs)
    slot.listeners.forEach((l) => l())
    if (!detector || !model) return
    if (!has) {
      ingest(beltId, { timeMs: nowMs, detections: [], camera: { ok: false, brightness: 0, sharpness: 0 } }, null)
      return
    }
    inputCanvas ??= canvas(model.size, model.size)
    if (inputCanvas.width !== model.size) inputCanvas.width = inputCanvas.height = model.size
    statsCanvas ??= canvas(STATS_SIZE, STATS_SIZE)
    const small = context(statsCanvas)
    small.drawImage(cam.canvas, 0, 0, STATS_SIZE, STATS_SIZE)
    const stats = cameraStats(small.getImageData(0, 0, STATS_SIZE, STATS_SIZE).data, STATS_SIZE, STATS_SIZE)
    // The model was trained on frames stretched to a square, so the frame is stretched here too.
    const input = context(inputCanvas)
    input.drawImage(cam.canvas, 0, 0, model.size, model.size)
    const pixels = input.getImageData(0, 0, model.size, model.size).data
    context(slot.analysed).drawImage(cam.canvas, 0, 0)
    if (cam.inEvent) cam.eventFrames += 1

    const sent = performance.now()
    const result = await detector.detect({ pixels, truth: cam.truth() })
    const detectorMs = performance.now() - sent
    ingest(
      beltId,
      { timeMs: nowMs, detections: result.detections, camera: { ok: true, ...stats }, detectorMs },
      { inferMs: result.inferMs, capture: (box, label) => evidence(slot.analysed, box, label) },
    )
  } catch {
    const failed = plantStore.get().runtime[beltId]?.failedFrames ?? 0
    setRuntime(beltId, { failedFrames: failed + 1 })
  } finally {
    slot.busy = false
  }
}

/** The analysed frame at about 480 px with the box drawn, as a JPEG data URL. */
function evidence(frame: HTMLCanvasElement, box: Box | null, label: string): string | null {
  try {
    const out = canvas(EVIDENCE_W, Math.round((EVIDENCE_W * FRAME_H) / FRAME_W))
    const ctx = context(out)
    ctx.drawImage(frame, 0, 0, out.width, out.height)
    if (box) {
      const x = box[0] * out.width
      const y = box[1] * out.height
      const w = (box[2] - box[0]) * out.width
      const h = (box[3] - box[1]) * out.height
      ctx.lineWidth = 4
      ctx.strokeStyle = '#000000'
      ctx.strokeRect(x, y, w, h)
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.strokeRect(x, y, w, h)
      ctx.font = '600 14px "IBM Plex Mono", monospace'
      const text = label.toUpperCase()
      const tw = ctx.measureText(text).width + 10
      const ty = y > 22 ? y - 22 : y
      ctx.fillStyle = '#000000'
      ctx.fillRect(x - 2, ty, tw, 22)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(text, x + 3, ty + 16)
    }
    return out.toDataURL('image/jpeg', 0.72)
  } catch {
    return null
  }
}

export function setViewedBelt(beltId: string | null): void {
  viewed = beltId
}

export function cameraCanvas(beltId: string): HTMLCanvasElement | null {
  return slots.get(beltId)?.camera.canvas ?? null
}

/** Called each time the belt's camera picture is redrawn. */
export function onFrame(beltId: string, listener: () => void): () => void {
  const slot = slots.get(beltId)
  if (!slot) return () => undefined
  slot.listeners.add(listener)
  return () => slot.listeners.delete(listener)
}

/** Demo control. Returns the belt that got the event, or null if none could take one. */
export function replayDamage(target: string | 'random', kind: DamageKind): string | null {
  const now = Date.now()
  const plant = plantStore.get()
  const free = [...slots.entries()].filter(
    ([id, s]) => s.camera.source === 'demo' && !s.camera.inEvent && !s.camera.covered && plant.engines[id]?.belt !== 'STOPPED',
  )
  const pool = target === 'random' ? free : free.filter(([id]) => id === target)
  const pick = pool[Math.floor(Math.random() * pool.length)]
  if (!pick) return null
  const [beltId, slot] = pick
  if (!slot.camera.startEvent(kind, now)) return null
  slot.lastAnalysisMs = 0
  setRuntime(beltId, { inEvent: true })
  return beltId
}

export function setCovered(beltId: string, covered: boolean): void {
  const slot = slots.get(beltId)
  if (!slot) return
  slot.camera.covered = covered
  setRuntime(beltId, { covered })
}

export async function switchToDemo(beltId: string): Promise<void> {
  const slot = slots.get(beltId)
  if (!slot) return
  slot.camera.useDemo(Date.now())
  setRuntime(beltId, { source: 'demo' })
}

export async function switchToWebcam(beltId: string): Promise<void> {
  const slot = slots.get(beltId)
  if (!slot) return
  await slot.camera.useWebcam()
  setRuntime(beltId, { source: 'webcam', inEvent: false })
}

export async function switchToFile(beltId: string, file: File): Promise<void> {
  const slot = slots.get(beltId)
  if (!slot) return
  await slot.camera.useFile(file)
  setRuntime(beltId, { source: 'file', inEvent: false })
}

export async function wipeDemoData(): Promise<void> {
  const now = Date.now()
  slots.forEach((slot, beltId) => {
    slot.camera.frozen = false
    slot.camera.covered = false
    if (slot.camera.inEvent) slot.camera.endEvent(now)
    setRuntime(beltId, { covered: false, inEvent: false, frames: 0, failedFrames: 0 })
  })
  await clearDemoData()
}

export function thresholdsOf(beltId: string): Record<string, number> {
  return configFor(beltId)?.thresholds ?? {}
}
