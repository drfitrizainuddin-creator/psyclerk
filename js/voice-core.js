// Voice transcription helpers that guard against Whisper's long-audio failure modes.
// Pure functions, no DOM: used by the browser worker and by tools/voice-eval in Node.
//
// Why this exists: Whisper decodes 30 s windows and feeds each window's text into the next.
// On long Malay audio that let one bad window (an English guess, a translation, or a stuck
// word like "Sosial" x50) poison everything after it. Here each speech segment is decoded on
// its own, silence is never sent to the model, and any segment that comes back as a loop is
// replaced by a visible [unclear audio] marker instead of being inserted as if it were speech.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PsyVoiceCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SR = 16000;

  // Split audio into speech segments using an adaptive energy threshold.
  // Returns [{ start, end }] in samples, each at most maxSec long, with silence gaps dropped.
  function segmentBySpeech(samples, opts = {}) {
    const o = Object.assign({ sr: SR, frameMs: 30, minSpeechMs: 250, minSilenceMs: 400, padMs: 200, maxSec: 25, aboveFloorDb: 12, absFloorDb: -55 }, opts);
    const frame = Math.round(o.sr * o.frameMs / 1000);
    const n = Math.floor(samples.length / frame);
    if (!n) return [];
    const db = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0; const off = i * frame;
      for (let j = 0; j < frame; j++) { const v = samples[off + j]; s += v * v; }
      db[i] = 10 * Math.log10(s / frame + 1e-12);
    }
    const sorted = Array.from(db).sort((a, b) => a - b);
    const floor = sorted[Math.floor(n * 0.1)];
    const peak = sorted[Math.floor(n * 0.98)];
    // Threshold sits above the room's noise floor but never above the loud parts of the recording.
    const thr = Math.max(o.absFloorDb, Math.min(floor + o.aboveFloorDb, peak - 6));
    const fr = (ms) => Math.max(1, Math.round(ms / o.frameMs));

    // 1. raw speech runs [startFrame, endFrame)
    let runs = []; let cur = -1;
    for (let i = 0; i < n; i++) {
      if (db[i] > thr) { if (cur < 0) cur = i; }
      else if (cur >= 0) { runs.push([cur, i]); cur = -1; }
    }
    if (cur >= 0) runs.push([cur, n]);
    // 2. bridge short pauses, then drop clicks
    const merged = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (last && r[0] - last[1] < fr(o.minSilenceMs)) last[1] = r[1]; else merged.push(r.slice());
    }
    runs = merged.filter(r => r[1] - r[0] >= fr(o.minSpeechMs));
    // 3. pad
    const pad = fr(o.padMs);
    runs = runs.map(([a, b]) => [Math.max(0, a - pad), Math.min(n, b + pad)]);
    // 4. split any run longer than maxSec at its quietest frame in the last third of the window
    const maxF = Math.floor(o.maxSec * 1000 / o.frameMs);
    const split = [];
    for (let [a, b] of runs) {
      while (b - a > maxF) {
        let cut = a + maxF, lo = Infinity;
        for (let i = a + Math.floor(maxF * 0.66); i < a + maxF; i++) if (db[i] < lo) { lo = db[i]; cut = i; }
        split.push([a, cut]); a = cut;
      }
      split.push([a, b]);
    }
    // 5. pack neighbouring runs into chunks up to maxSec (fewer model calls, more context per call)
    const packed = [];
    for (const r of split) {
      const last = packed[packed.length - 1];
      if (last && r[0] <= last[1] + fr(1500) && r[1] - last[0] <= maxF) last[1] = Math.max(last[1], r[1]);
      else packed.push(r.slice());
    }
    return packed.map(([a, b]) => ({ start: a * frame, end: Math.min(samples.length, b * frame) }));
  }

  const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  // Remove a phrase repeated `minRepeats`+ times in a row (keeps one copy). Returns { text, removed }.
  function collapseRepeats(text, minRepeats = 3, maxN = 8) {
    let words = String(text || '').split(/\s+/).filter(Boolean);
    const total = words.length;
    let changed = true;
    while (changed) {
      changed = false;
      for (let nGram = 1; nGram <= maxN && !changed; nGram++) {
        for (let i = 0; i + nGram * minRepeats <= words.length; i++) {
          const key = words.slice(i, i + nGram).map(norm).join(' ');
          if (!key.replace(/ /g, '')) continue;
          let reps = 1;
          while (i + (reps + 1) * nGram <= words.length && words.slice(i + reps * nGram, i + (reps + 1) * nGram).map(norm).join(' ') === key) reps++;
          if (reps >= minRepeats) { words.splice(i + nGram, (reps - 1) * nGram); changed = true; break; }
        }
      }
    }
    return { text: words.join(' '), removed: total - words.length };
  }

  // Whisper's stock outputs for silence or noise (YouTube-subtitle artefacts), in BM and English.
  const STOCK = [
    /^(terima kasih|thank you)( kerana menonton| for watching)?[.!]*$/i,
    /^(sarikata|subtitles?|subtitle) (oleh|by)\b/i,
    /^(sila )?(langgan|subscribe)\b/i,
    /^\W*$/
  ];

  // Decide what to do with one segment's raw model output.
  // flag: 'loop' (mostly repetition), 'stock' (silence artefact), 'empty', or null (keep).
  function judgeSegment(raw) {
    const text = String(raw || '').trim();
    if (!text) return { text: '', flag: 'empty' };
    if (STOCK.some(re => re.test(text))) return { text: '', flag: 'stock' };
    const { text: clean, removed } = collapseRepeats(text);
    const total = text.split(/\s+/).filter(Boolean).length;
    if (total >= 6 && removed / total > 0.4) return { text: '', flag: 'loop', removed };
    return { text: clean, flag: null, removed };
  }

  const mmss = (samples, sr = SR) => { const s = Math.round(samples / sr); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

  // Join judged segments into the text inserted into the form. Loops become visible markers,
  // so a clinician sees that something was said there and the transcript did not capture it.
  function assemble(segments, sr = SR) {
    const out = [];
    for (const s of segments) {
      if (s.flag === 'loop') out.push(`[unclear audio ${mmss(s.start, sr)}-${mmss(s.end, sr)}]`);
      else if (s.text) out.push(s.text);
    }
    return out.join(' ').replace(/\s+/g, ' ').trim();
  }

  // Longest run of one phrase repeated back-to-back (used by the eval to detect loops).
  function maxRepeatRun(text, maxN = 8) {
    const w = String(text || '').split(/\s+/).filter(Boolean).map(norm).filter(Boolean);
    let best = 1;
    for (let n = 1; n <= maxN; n++) for (let i = 0; i + n <= w.length; i++) {
      const key = w.slice(i, i + n).join(' '); let r = 1;
      while (i + (r + 1) * n <= w.length && w.slice(i + r * n, i + (r + 1) * n).join(' ') === key) r++;
      if (r > best) best = r;
    }
    return best;
  }

  // Linear resampling to 16 kHz mono; good enough for speech recognition.
  function resample(samples, fromSr, toSr = SR) {
    if (fromSr === toSr) return samples;
    const ratio = fromSr / toSr, len = Math.floor(samples.length / ratio), out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const x = i * ratio, i0 = Math.floor(x), f = x - i0;
      out[i] = samples[i0] * (1 - f) + (samples[Math.min(i0 + 1, samples.length - 1)] || 0) * f;
    }
    return out;
  }

  // The full guarded pipeline. `asr(audio, kwargs)` is a transformers.js ASR pipeline (browser or
  // Node), so the app and tools/voice-eval run exactly the same steps.
  async function transcribeGuarded(asr, audio, model = {}, onProgress = () => {}) {
    const segs = segmentBySpeech(audio, { maxSec: model.maxSec || 25 });
    const decode = async (piece, extra) => {
      const sec = piece.length / SR;
      const r = await asr(piece, Object.assign({
        language: model.language || 'malay', task: 'transcribe', return_timestamps: false,
        max_new_tokens: Math.min(440, Math.ceil(sec * 7) + 16),
        no_repeat_ngram_size: model.noRepeatNgram ?? 4
      }, extra));
      return (r && r.text) || '';
    };
    const out = [];
    for (let i = 0; i < segs.length; i++) {
      onProgress(i, segs.length);
      const s = segs[i], piece = audio.subarray(s.start, s.end);
      let raw = await decode(piece, {});
      let j = judgeSegment(raw), retried = false;
      // One retry for a looping segment with a repetition penalty; if it still loops, mark it unclear.
      if (j.flag === 'loop') { retried = true; raw = await decode(piece, { repetition_penalty: 1.3 }); j = judgeSegment(raw); }
      out.push({ start: s.start, end: s.end, raw, text: j.text, flag: j.flag, retried });
    }
    return { text: assemble(out), segments: out };
  }

  return { SR, transcribeGuarded, segmentBySpeech, collapseRepeats, judgeSegment, assemble, maxRepeatRun, resample, mmss };
});
