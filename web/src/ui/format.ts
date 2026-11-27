import { isMonitored } from '../engine/engine'
import type { BeltState } from '../engine/types'
import type { DetectorStatus } from '../store/plant'

const two = (n: number): string => String(n).padStart(2, '0')

export function clock(ms: number): string {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

export function clockShort(ms: number): string {
  const d = new Date(ms)
  return `${two(d.getHours())}:${two(d.getMinutes())}`
}

export function dateText(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export type BeltStatus = 'RUNNING' | 'STOPPED' | 'NOT MONITORED'

/** What the belt's row shows. A belt nobody is watching never reads as running. */
export function beltStatus(engine: BeltState | undefined, detector: DetectorStatus): BeltStatus {
  if (engine?.belt === 'STOPPED') return 'STOPPED'
  if (!engine || detector.status !== 'ready' || !isMonitored(engine)) return 'NOT MONITORED'
  return 'RUNNING'
}

export function cameraHealth(engine: BeltState | undefined, detector: DetectorStatus): { ok: boolean; text: string } {
  if (detector.status === 'failed') return { ok: false, text: 'No detector' }
  if (detector.status === 'loading') return { ok: false, text: 'Detector loading' }
  if (!engine) return { ok: false, text: 'No camera' }
  if (engine.health.lost) return { ok: false, text: 'Signal lost' }
  if (engine.lastPictureMs === null) return { ok: false, text: 'Waiting for picture' }
  if (engine.health.dark) return { ok: false, text: 'Too dark' }
  if (engine.health.blurred) return { ok: false, text: 'Blurred or obstructed' }
  return { ok: true, text: 'Healthy' }
}

export function fixed(value: number | null | undefined, digits: number): string {
  return value === null || value === undefined || !Number.isFinite(value) ? '–' : value.toFixed(digits)
}
