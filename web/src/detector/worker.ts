/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm'
// Vite serves this file in development and copies it into the build, so the runtime comes from this site.
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { WorkerReply, WorkerRequest } from './types'

let session: ort.InferenceSession | null = null
let inputName = 'image'
let outputName = 'detections'
let size = 0

function reply(message: WorkerReply, transfer: Transferable[] = []): void {
  ;(self as DedicatedWorkerGlobalScope).postMessage(message, transfer)
}

function text(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function run(data: Float32Array): Promise<{ rows: Float32Array; dims: readonly number[]; inferMs: number }> {
  if (!session) throw new Error('Detector not loaded.')
  const started = performance.now()
  const input = new ort.Tensor('float32', data, [1, 3, size, size])
  const result = await session.run({ [inputName]: input })
  const out = result[outputName]
  if (!out) throw new Error(`Model gave no "${outputName}" output.`)
  const rows = new Float32Array(out.data as Float32Array)
  return { rows, dims: out.dims, inferMs: performance.now() - started }
}

async function init(message: Extract<WorkerRequest, { type: 'init' }>): Promise<void> {
  // One thread: no SharedArrayBuffer, so the site needs no COOP/COEP headers.
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href }
  inputName = message.inputName
  outputName = message.outputName
  size = message.size
  session = await ort.InferenceSession.create(message.modelUrl, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  if (!session.inputNames.includes(inputName)) throw new Error(`Model has no "${inputName}" input.`)
  // One run on an empty frame proves the model answers in the agreed shape before any belt relies on it.
  const warm = await run(new Float32Array(3 * size * size))
  const columns = warm.dims[warm.dims.length - 1] ?? 0
  const rows = warm.dims[warm.dims.length - 2] ?? 0
  if (columns !== 6) throw new Error(`Model output has ${columns} columns, expected 6.`)
  reply({ type: 'ready', rows, columns })
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data
  if (message.type === 'init') {
    init(message).catch((e: unknown) => reply({ type: 'failed', error: text(e) }))
    return
  }
  run(message.data)
    .then((r) => reply({ type: 'result', id: message.id, rows: r.rows, inferMs: r.inferMs }, [r.rows.buffer]))
    .catch((e: unknown) => reply({ type: 'error', id: message.id, error: text(e) }))
}
