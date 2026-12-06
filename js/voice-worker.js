// Transcribes audio on this device. Runs as a module Web Worker so the page stays responsive.
// Network use: only the model files (first use, then browser cache). Audio and text never leave
// this worker except back to the page that sent them.
import { pipeline, env } from '../vendor/transformers/transformers.min.js';
import './voice-core.js'; // sets self.PsyVoiceCore

const V = self.PsyVoiceCore;
env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/transformers/', import.meta.url).href;

let loaded = null; // { key, asr }

async function getAsr(model) {
  const key = JSON.stringify(model);
  if (loaded && loaded.key === key) return loaded.asr;
  const webgpu = !!(self.navigator && navigator.gpu) && model.webgpu !== false;
  const opts = {
    device: webgpu ? 'webgpu' : 'wasm',
    dtype: webgpu ? (model.dtypeWebgpu || model.dtype) : model.dtype,
    progress_callback: (p) => { if (p.status === 'progress') postMessage({ type: 'progress', stage: 'download', file: p.file, loaded: p.loaded, total: p.total }); }
  };
  if (model.revision) opts.revision = model.revision;
  const asr = await pipeline('automatic-speech-recognition', model.id, opts);
  loaded = { key, asr, device: opts.device };
  return asr;
}

async function transcribe(audio, model) {
  const t0 = performance.now();
  const asr = await getAsr(model);
  const r = await V.transcribeGuarded(asr, audio, model, (done, total) => postMessage({ type: 'progress', stage: 'transcribe', done, total }));
  return { ...r, seconds: (performance.now() - t0) / 1000, device: loaded.device };
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'transcribe') {
      const r = await transcribe(m.audio, m.model);
      postMessage({ type: 'done', ...r });
    }
  } catch (err) {
    postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
