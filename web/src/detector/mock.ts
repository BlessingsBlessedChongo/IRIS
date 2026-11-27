import type { Box, DetClass, Detection } from '../engine/types'
import type { DetectRequest, DetectResult, Detector } from './types'

/** Fixed scores so the stand-in gives the same answer every time. */
const STAND_IN_SCORE: Record<DetClass, number> = { tear: 0.93, hole: 0.88, impact: 0.84, joint: 0.9 }

export interface Label {
  class: string
  box: [number, number, number, number]
}

export interface View {
  x: number
  y: number
  w: number
  h: number
}

/**
 * The labelled boxes of a picture as they appear inside a crop window, as fractions of the window.
 * A label that is mostly outside the window is dropped.
 */
export function labelsInView(labels: Label[], view: View): Detection[] {
  const out: Detection[] = []
  for (const label of labels) {
    const cls = label.class as DetClass
    if (!(cls in STAND_IN_SCORE)) continue
    const [x1, y1, x2, y2] = label.box
    const cx1 = Math.max(x1, view.x)
    const cy1 = Math.max(y1, view.y)
    const cx2 = Math.min(x2, view.x + view.w)
    const cy2 = Math.min(y2, view.y + view.h)
    const full = (x2 - x1) * (y2 - y1)
    const seen = Math.max(0, cx2 - cx1) * Math.max(0, cy2 - cy1)
    if (full <= 0 || seen / full < 0.25) continue
    const box: Box = [(cx1 - view.x) / view.w, (cy1 - view.y) / view.h, (cx2 - view.x) / view.w, (cy2 - view.y) / view.h]
    out.push({ cls, score: STAND_IN_SCORE[cls], box })
  }
  return out.sort((a, b) => b.score - a.score)
}

/**
 * Stand-in detector for unit tests and ?mock=1: it answers with the labelled boxes of the
 * demo picture in view, so the alarm flow can be shown before a trained model is in place.
 * It sees nothing on a live camera or a video file.
 */
export function createStandInDetector(): Detector {
  return {
    kind: 'stand-in',
    backend: 'none (labelled boxes from feed.json)',
    checked: null,
    detect(request: DetectRequest): Promise<DetectResult> {
      return Promise.resolve({ detections: request.truth ? request.truth.map((d) => ({ ...d })) : [], inferMs: 0 })
    },
    dispose() {},
  }
}
