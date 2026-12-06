// Stands in for js/voice-worker.js in UI tests: no model, deterministic output.
self.onmessage = (e) => {
  const n = e.data.audio.length;
  postMessage({ type: 'progress', stage: 'download', loaded: 50, total: 100 });
  postMessage({ type: 'progress', stage: 'transcribe', done: 0, total: 2 });
  postMessage({ type: 'done', text: 'Saya tak boleh tidur sejak dua minggu. [unclear audio 00:20-00:45]', device: 'wasm', seconds: 0.1,
    segments: [{ start: 0, end: n / 2, text: 'Saya tak boleh tidur sejak dua minggu.', flag: null }, { start: n / 2, end: n, text: '', flag: 'loop' }] });
};
