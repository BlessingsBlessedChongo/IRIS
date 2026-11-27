import { DET_CLASSES } from '../engine/engine'
import type { DetClass, Detection } from '../engine/types'

const COLUMNS = 6
/** Rows under this are padding, not candidates. The per-class thresholds are applied by the engine. */
export const MIN_SCORE = 0.05

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/**
 * Model output [1, rows, 6] (x1, y1, x2, y2, score, class; pixels of the S x S input) to
 * detections with boxes as fractions of the frame. The model has already done NMS.
 */
export function rowsToDetections(rows: Float32Array, size: number, classes: string[], minScore = MIN_SCORE): Detection[] {
  const out: Detection[] = []
  const count = Math.floor(rows.length / COLUMNS)
  for (let r = 0; r < count; r++) {
    const o = r * COLUMNS
    const score = rows[o + 4] ?? 0
    if (!Number.isFinite(score) || score < minScore) continue
    const name = classes[Math.round(rows[o + 5] ?? -1)]
    if (!name || !(DET_CLASSES as string[]).includes(name)) continue
    const x1 = clamp01((rows[o] ?? 0) / size)
    const y1 = clamp01((rows[o + 1] ?? 0) / size)
    const x2 = clamp01((rows[o + 2] ?? 0) / size)
    const y2 = clamp01((rows[o + 3] ?? 0) / size)
    if (!(x2 > x1) || !(y2 > y1)) continue
    out.push({ cls: name as DetClass, score: Math.min(1, score), box: [x1, y1, x2, y2] })
  }
  return out
}
