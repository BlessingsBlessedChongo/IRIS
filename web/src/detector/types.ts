import type { DetClass, Detection } from '../engine/types'

export interface ModelInfo {
  file: string
  inputName: string
  outputName: string
  /** The frame is stretched to size x size before it goes to the model. */
  size: number
  rows: number
  classes: string[]
  thresholds: Record<DetClass, number>
  /** True when model.json carries its own thresholds; otherwise the defaults are in use. */
  hasOwnThresholds: boolean
  measured: unknown
}

export interface DetectRequest {
  /** RGBA pixels of the stretched size x size frame. */
  pixels: Uint8ClampedArray
  /** Labelled boxes for the picture in view. Only the stand-in detector reads this. */
  truth: Detection[] | null
}

export interface DetectResult {
  detections: Detection[]
  /** Model run time only. */
  inferMs: number
}

export interface Detector {
  kind: 'onnx' | 'stand-in'
  backend: string
  /** Output shape seen on the warm-up run, e.g. 40 rows of 6. Null for the stand-in. */
  checked: { rows: number; columns: number } | null
  detect(request: DetectRequest): Promise<DetectResult>
  dispose(): void
}

export type WorkerRequest =
  | { type: 'init'; modelUrl: string; inputName: string; outputName: string; size: number }
  | { type: 'detect'; id: number; data: Float32Array }

export type WorkerReply =
  | { type: 'ready'; rows: number; columns: number }
  | { type: 'failed'; error: string }
  | { type: 'result'; id: number; rows: Float32Array; inferMs: number }
  | { type: 'error'; id: number; error: string }
