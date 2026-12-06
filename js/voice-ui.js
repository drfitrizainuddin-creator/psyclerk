// Record and transcribe on this device (spec 4A). Adds a Record button beside each dictation hint.
// Audio is held in memory only, sent to a Web Worker on this device, and dropped once transcribed.
(function () {
  const $ = (id) => document.getElementById(id);
  const MODEL_KEY = 'psyclerk.voice.model.v1';
  const MARKER = '[Transcribed: verify before filing]';
  const CONSENT_LINE = 'Verbal consent for audio recording obtained.';

  // Candidate models. `mb` is the approximate one-off download. See docs/voice/2026-12-06-bm-transcription.md
  // for how each did on the BM test recording; DEFAULT is the recommended one.
  const MODELS = {
    'whisper-small': { id: 'onnx-community/whisper-small', dtype: 'q8', mb: 250, label: 'Whisper small (multilingual)' },
    'malaysian-whisper-small': { id: 'onnx-community/malaysian-whisper-small-ONNX', dtype: 'q8', mb: 250, label: 'Malaysian Whisper small (BM fine-tune)' },
    'whisper-large-v3-turbo': { id: 'onnx-community/whisper-large-v3-turbo', dtype: 'q4', mb: 600, label: 'Whisper large-v3-turbo (PC only)' }
  };
  const DEFAULT = 'whisper-small';

  let state = 'idle'; // idle | ready | recording | working
  let target = null, recorder = null, stream = null, chunks = [], worker = null, timer = null, startedAt = 0;

  const modelKey = () => { const k = localStorage.getItem(MODEL_KEY); return MODELS[k] ? k : DEFAULT; };
  const canRun = () => location.protocol !== 'file:' && !!(navigator.mediaDevices && window.MediaRecorder && window.Worker);

  function setStatus(text, pct) {
    $('voice-status').textContent = text || '';
    const bar = $('voice-progress');
    if (pct == null) bar.parentElement.style.display = 'none';
    else { bar.parentElement.style.display = ''; bar.style.width = Math.max(2, Math.min(100, pct)) + '%'; }
  }
  function show(step) { for (const s of ['voice-step-setup', 'voice-step-recording', 'voice-step-working']) $(s).style.display = s === step ? '' : 'none'; }

  function open(fieldId) {
    if (!canRun()) { showToast('Recording needs the app opened from its web address, not from a file.', 'fa-triangle-exclamation', true); return; }
    target = $(fieldId); if (!target) return;
    $('voice-target-label').textContent = (target.closest('div')?.querySelector('label')?.textContent || 'this box').trim();
    $('voice-who-self').checked = true; $('voice-consent').checked = false;
    const sel = $('voice-model'); sel.replaceChildren();
    for (const [k, m] of Object.entries(MODELS)) { const o = document.createElement('option'); o.value = k; o.textContent = `${m.label} · ~${m.mb} MB`; sel.appendChild(o); }
    sel.value = modelKey();
    updateGate(); show('voice-step-setup'); setStatus(''); state = 'ready';
    $('voice-panel').style.display = '';
  }
  function who() { return $('voice-who-patient').checked ? 'patient' : 'self'; }
  function updateGate() {
    const patient = who() === 'patient';
    $('voice-consent-row').style.display = patient ? '' : 'none';
    $('voice-start').disabled = patient && !$('voice-consent').checked;
  }

  async function start() {
    if (who() === 'patient' && !$('voice-consent').checked) return; // consent gate
    localStorage.setItem(MODEL_KEY, $('voice-model').value);
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch { showToast('Microphone permission was refused.', 'fa-triangle-exclamation', true); return; }
    chunks = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = onStopped;
    recorder.start(1000); state = 'recording'; startedAt = Date.now(); show('voice-step-recording');
    timer = setInterval(() => { const s = Math.floor((Date.now() - startedAt) / 1000); $('voice-timer').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }, 250);
  }
  function stop() { if (recorder && recorder.state !== 'inactive') recorder.stop(); }
  function releaseMic() { clearInterval(timer); if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; recorder = null; }

  async function onStopped() {
    releaseMic();
    if (state !== 'recording') { chunks = []; return; } // cancelled
    const blob = new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' }); chunks = [];
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
      const samples = PsyVoiceCore.resample(buf.getChannelData(0), buf.sampleRate);
      await transcribeSamples(samples);
    } catch (err) { fail(err); }
  }

  // Exposed for tests and for the eval page: transcribe 16 kHz mono samples and insert the result.
  function transcribeSamples(samples) {
    state = 'working'; show('voice-step-working'); setStatus('Preparing the speech model…', 0);
    const model = MODELS[modelKey()];
    return new Promise((resolve) => {
      worker = new Worker(window.PSY_VOICE_WORKER_URL || 'js/voice-worker.js', { type: 'module' });
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress' && m.stage === 'download') setStatus(`Downloading speech model (first time only, ~${model.mb} MB)…`, m.total ? 100 * m.loaded / m.total : null);
        else if (m.type === 'progress' && m.stage === 'transcribe') setStatus(`Transcribing part ${m.done + 1} of ${m.total}…`, 100 * m.done / m.total);
        else if (m.type === 'done') { insert(m); finish(); resolve(m); }
        else if (m.type === 'error') { fail(new Error(m.message)); resolve(null); }
      };
      worker.onerror = (e) => { fail(new Error(e.message || 'Speech worker failed to start')); resolve(null); };
      worker.postMessage({ type: 'transcribe', audio: samples, model }, [samples.buffer]);
    });
  }

  function insert(result) {
    const single = target.tagName === 'INPUT';
    const lines = [MARKER];
    if (who() === 'patient') lines.push(CONSENT_LINE);
    lines.push(result.text || '[no speech recognised]');
    const unclear = (result.segments || []).filter(s => s.flag === 'loop').length;
    const block = lines.join(single ? ' ' : '\n');
    const before = target.value.replace(/\s+$/, '');
    target.value = before ? before + (single ? ' ' : '\n\n') + block : block;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    showToast(unclear ? `Transcribed. ${unclear} part(s) unclear: check them.` : 'Transcribed. Check it before filing.', unclear ? 'fa-triangle-exclamation' : 'fa-circle-check', !!unclear);
  }
  function finish() { if (worker) worker.terminate(); worker = null; state = 'idle'; $('voice-panel').style.display = 'none'; }
  function fail(err) { console.warn('voice:', err); finish(); showToast('Transcription failed: ' + String(err.message || err).slice(0, 120), 'fa-triangle-exclamation', true); }
  function cancel() { const wasRecording = state === 'recording'; state = 'idle'; if (wasRecording) stop(); else releaseMic(); finish(); }

  function addButtons() {
    document.querySelectorAll('.dictation-hint[data-for]').forEach(hint => {
      if (hint.querySelector('.voice-record-btn')) return;
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'voice-record-btn ml-2 px-2 py-0.5 rounded-md border border-sky-300 text-sky-700 bg-white hover:bg-sky-50 font-semibold';
      b.dataset.for = hint.dataset.for; b.innerHTML = '<i class="fa-solid fa-circle-dot"></i> Record';
      b.title = 'Record and transcribe on this device';
      b.onclick = () => open(hint.dataset.for);
      hint.appendChild(b);
    });
  }

  function init() {
    addButtons();
    $('voice-who-self').onchange = $('voice-who-patient').onchange = $('voice-consent').onchange = updateGate;
    $('voice-start').onclick = start; $('voice-stop').onclick = stop;
    document.querySelectorAll('[data-voice-cancel]').forEach(b => b.onclick = cancel);
  }
  window.PsyVoice = { MODELS, DEFAULT, MARKER, CONSENT_LINE, open, transcribeSamples, cancel, get state() { return state; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
