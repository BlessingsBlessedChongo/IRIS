import { thresholdsFromModel } from '../engine/engine'
import { rowsToDetections } from './postprocess'
import { rgbaToChw } from './preprocess'
import type { DetectRequest, DetectResult, Detector, ModelInfo, WorkerReply, WorkerRequest } from './types'

const LOAD_TIMEOUT_MS = 60_000

interface ModelJson {
  file?: string
  input?: { name?: string; size?: number }
  output?: { name?: string; rows?: number }
  classes?: string[]
  thresholds?: Record<string, number>
  measured?: unknown
}

export async function loadModelInfo(baseUrl: string): Promise<ModelInfo> {
  const response = await fetch(new URL('model/model.json', baseUrl), { cache: 'no-cache' })
  if (!response.ok) throw new Error(`model.json: HTTP ${response.status}`)
  const json = (await response.json()) as ModelJson
  const size = json.input?.size
  if (!json.file || typeof size !== 'number' || size <= 0 || !Array.isArray(json.classes)) {
    throw new Error('model.json is missing file, input.size or classes.')
  }
  return {
    file: json.file,
    inputName: json.input?.name ?? 'image',
    outputName: json.output?.name ?? 'detections',
    size,
    rows: json.output?.rows ?? 40,
    classes: json.classes,
    thresholds: thresholdsFromModel(json),
    hasOwnThresholds: !!json.thresholds,
    measured: json.measured ?? null,
  }
}

/** The real detector: ONNX model on single-threaded WASM inside a Web Worker. */
export function createOnnxDetector(info: ModelInfo, baseUrl: string): Promise<Detector> {
  return new Promise<Detector>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    const pending = new Map<number, { resolve: (r: DetectResult) => void; reject: (e: Error) => void }>()
    let nextId = 1
    let settled = false

    const fail = (error: Error): void => {
      for (const p of pending.values()) p.reject(error)
      pending.clear()
      if (!settled) {
        settled = true
        worker.terminate()
        reject(error)
      }
    }
    const timer = setTimeout(() => fail(new Error('Timed out loading the model.')), LOAD_TIMEOUT_MS)

    const detector: Detector = {
      kind: 'onnx',
      backend: 'WebAssembly (CPU, 1 thread)',
      checked: null,
      detect(request: DetectRequest): Promise<DetectResult> {
        return new Promise<DetectResult>((res, rej) => {
          const id = nextId++
          pending.set(id, { resolve: res, reject: rej })
          const data = rgbaToChw(request.pixels, info.size)
          const message: WorkerRequest = { type: 'detect', id, data }
          worker.postMessage(message, [data.buffer])
        })
      },
      dispose() {
        worker.terminate()
      },
    }

    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const message = event.data
      if (message.type === 'ready') {
        clearTimeout(timer)
        settled = true
        detector.checked = { rows: message.rows, columns: message.columns }
        resolve(detector)
      } else if (message.type === 'failed') {
        clearTimeout(timer)
        fail(new Error(message.error))
      } else if (message.type === 'result') {
        const p = pending.get(message.id)
        pending.delete(message.id)
        p?.resolve({ detections: rowsToDetections(message.rows, info.size, info.classes), inferMs: message.inferMs })
      } else {
        const p = pending.get(message.id)
        pending.delete(message.id)
        p?.reject(new Error(message.error))
      }
    }
    worker.onerror = (event) => {
      clearTimeout(timer)
      fail(new Error(event.message || 'Detector worker failed.'))
    }

    const init: WorkerRequest = {
      type: 'init',
      modelUrl: new URL(`model/${info.file}`, baseUrl).href,
      inputName: info.inputName,
      outputName: info.outputName,
      size: info.size,
    }
    worker.postMessage(init)
  })
}
