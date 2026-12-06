// Runs each candidate model on a recording, two ways, and reports loops, English drift and accuracy.
//   baseline: transformers.js 30 s chunking (what failed in the first test)
//   guarded:  js/voice-core.js transcribeGuarded (what the app now does)
// Usage: node eval.mjs --audio rec.m4a [--ref reference.txt] [--models a,b] [--out results.json]
// Audio is decoded with ffmpeg. Results stay on this machine; nothing is uploaded.
import { pipeline, env } from '@huggingface/transformers';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const V = createRequire(import.meta.url)('../../js/voice-core.js');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? a.concat([[x.slice(2), all[i + 1]]]) : a), []));
if (!args.audio) { console.error('need --audio'); process.exit(1); }
if (args.cache) env.cacheDir = args.cache;

const CANDIDATES = {
  'whisper-small': { id: 'onnx-community/whisper-small', dtype: 'q8' },
  'whisper-small-fp32': { id: 'onnx-community/whisper-small', dtype: 'fp32' },
  'whisper-medium': { id: 'onnx-community/whisper-medium-ONNX', dtype: 'q8' },
  'whisper-large-v3-turbo': { id: 'onnx-community/whisper-large-v3-turbo', dtype: 'q8' },
  'malaysian-whisper-small': { id: process.env.MALAYSIAN_SMALL_ONNX || './models/malaysian-whisper-small', dtype: 'q8', local: true },
  'malaysian-whisper-medium': { id: process.env.MALAYSIAN_MEDIUM_ONNX || './models/malaysian-whisper-medium', dtype: 'q8', local: true },
};
const pick = (args.models || 'whisper-small,whisper-large-v3-turbo').split(',');
const modes = (args.modes || 'baseline,guarded').split(',');

function decode(file) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4).slice();
}
const words = (t) => t.toLowerCase().replace(/\[unclear audio [^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
function edit(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const wer = (ref, hyp) => edit(words(ref), words(hyp)) / Math.max(1, words(ref).length);
const cer = (ref, hyp) => { const r = [...words(ref).join(' ')], h = [...words(hyp).join(' ')]; return edit(r, h) / Math.max(1, r.length); };
// Rough drift signal: share of words that are common English function words but not BM.
const EN = new Set('the and is are was were you i he she it they we to of in that this have has for with not but what my your me so do did be been will would can'.split(' '));
const englishShare = (t) => { const w = words(t); return w.length ? w.filter(x => EN.has(x)).length / w.length : 0; };

const audio = decode(args.audio);
const durSec = audio.length / V.SR;
const ref = args.ref ? readFileSync(args.ref, 'utf8') : null;
console.error(`audio ${durSec.toFixed(1)} s; models ${pick.join(', ')}; modes ${modes.join(', ')}`);
const results = [];
for (const key of pick) {
  const c = CANDIDATES[key]; if (!c) { console.error('unknown model', key); continue; }
  if (c.local) env.allowLocalModels = true;
  let asr;
  try { asr = await pipeline('automatic-speech-recognition', c.id, { dtype: c.dtype, device: 'cpu' }); }
  catch (e) { console.error(`load failed ${key}: ${e.message}`); results.push({ model: key, error: e.message }); continue; }
  for (const mode of modes) {
    const t0 = performance.now();
    let text, segments = null;
    if (mode === 'baseline') text = (await asr(audio, { language: 'malay', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 })).text;
    else ({ text, segments } = await V.transcribeGuarded(asr, audio, c));
    const sec = (performance.now() - t0) / 1000;
    const r = {
      model: key, mode, seconds: +sec.toFixed(1), rtf: +(sec / durSec).toFixed(2), words: words(text).length,
      maxRepeatRun: V.maxRepeatRun(text), englishShare: +englishShare(text).toFixed(3),
      unclearSegments: segments ? segments.filter(s => s.flag === 'loop').length : null,
      retriedSegments: segments ? segments.filter(s => s.retried).length : null,
      segments: segments ? segments.length : null,
      wer: ref ? +wer(ref, text).toFixed(3) : null, cer: ref ? +cer(ref, text).toFixed(3) : null, text
    };
    results.push(r);
    console.error(`${key} ${mode}: ${r.seconds}s rtf ${r.rtf} words ${r.words} maxRepeat ${r.maxRepeatRun} en ${r.englishShare} wer ${r.wer} cer ${r.cer} unclear ${r.unclearSegments}`);
  }
  if (asr.dispose) await asr.dispose();
}
if (args.out) writeFileSync(args.out, JSON.stringify({ audio: args.audio, durSec, results }, null, 2));
console.log('| Model | Mode | Time (s) | RTF | Words | Longest repeat | English share | Unclear parts | WER | CER |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) if (!r.error) console.log(`| ${r.model} | ${r.mode} | ${r.seconds} | ${r.rtf} | ${r.words} | ${r.maxRepeatRun} | ${(r.englishShare * 100).toFixed(1)}% | ${r.unclearSegments ?? '-'} | ${r.wer ?? '-'} | ${r.cer ?? '-'} |`);
