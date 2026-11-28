/// <reference lib="webworker" />
/**
 * Embedding worker — runs transformers.js (onnxruntime-web / WASM) off the UI
 * thread. Loaded lazily, only when "talk to docs" is enabled. The model is
 * fetched from the HF Hub on first use and cached by the renderer (Cache API),
 * so subsequent launches are offline-capable. No note text ever leaves the
 * machine — embedding is fully local.
 */
import {
  pipeline,
  env,
  type FeatureExtractionPipeline,
  type ProgressInfo
} from '@huggingface/transformers'
// The ONNX WASM runtime, bundled by vite so the app never fetches it from a
// CDN at launch (transformers.js points wasmPaths at jsDelivr when unset).
// The asyncify variant is the one ort picks on Chromium; passing an explicit
// {wasm, mjs} pair makes it use exactly these files. `@ort-wasm` is a vite
// alias (see electron.vite.config.ts) around onnxruntime-web's `exports` map.
import ortWasmUrl from '@ort-wasm/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjsUrl from '@ort-wasm/ort-wasm-simd-threaded.asyncify.mjs?url'
import { rolePrefix, wasmThreads, type EmbedRole } from './embedder'

// We always pull models from the Hub (there's no local model dir in the app).
env.allowLocalModels = false
const onnxWasm = env.backends.onnx?.wasm
if (onnxWasm) {
  onnxWasm.wasmPaths = {
    wasm: new URL(ortWasmUrl, self.location.href).href,
    mjs: new URL(ortMjsUrl, self.location.href).href
  }
}

type InMsg =
  | { type: 'init'; model: string; threads?: number }
  | { type: 'embed'; id: number; texts: string[]; role?: EmbedRole }

let extractor: FeatureExtractionPipeline | null = null
let modelId = ''

async function embed(
  texts: string[],
  role: EmbedRole = 'document'
): Promise<{ vectors: Float32Array[]; dims: number }> {
  const prefix = rolePrefix(modelId, role)
  const input = prefix ? texts.map((t) => prefix + t) : texts
  const out = await extractor!(input, { pooling: 'mean', normalize: true })
  const dims = out.dims[out.dims.length - 1]
  const data = out.data as Float32Array
  const vectors: Float32Array[] = []
  for (let i = 0; i < texts.length; i++) vectors.push(data.slice(i * dims, (i + 1) * dims))
  return { vectors, dims }
}

self.onmessage = async (e: MessageEvent<InMsg>): Promise<void> => {
  const msg = e.data
  try {
    if (msg.type === 'init') {
      modelId = msg.model
      const threads = wasmThreads(
        msg.threads ?? 0,
        navigator.hardwareConcurrency,
        typeof SharedArrayBuffer !== 'undefined'
      )
      if (onnxWasm) onnxWasm.numThreads = threads
      console.info(
        `[embed] wasm threads: ${threads}` +
          (typeof SharedArrayBuffer === 'undefined' ? ' (SharedArrayBuffer unavailable)' : '')
      )
      // Forward transformers.js download progress so the UI can show a real bar
      // instead of an indeterminate "Loading model…". Events that carry byte
      // counts (one per file being fetched) are the ones worth surfacing; the
      // model is cached after the first download, so later loads emit few/none.
      extractor = (await pipeline('feature-extraction', msg.model, {
        progress_callback: (p: ProgressInfo) => {
          if (p.status === 'progress' && p.total > 0) {
            self.postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total })
          }
        }
      })) as FeatureExtractionPipeline
      const { dims } = await embed(['probe'])
      self.postMessage({ type: 'ready', dims, engineVersion: env.version })
    } else if (msg.type === 'embed') {
      const { vectors } = await embed(msg.texts, msg.role)
      self.postMessage(
        { type: 'embedded', id: msg.id, vectors },
        vectors.map((v) => v.buffer)
      )
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: 'id' in msg ? msg.id : -1, message: String(err) })
  }
}
