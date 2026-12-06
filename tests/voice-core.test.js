const test = require('node:test'); const assert = require('node:assert');
const V = require('../js/voice-core.js');
const SR = 16000;
// Synthetic audio: tone bursts ("speech") separated by low noise ("silence").
function audio(parts) {
  const total = parts.reduce((s, p) => s + p[1], 0); const out = new Float32Array(Math.round(total * SR)); let i = 0;
  let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (const [kind, sec] of parts) for (let k = 0; k < Math.round(sec * SR); k++, i++)
    out[i] = kind === 'speech' ? 0.3 * Math.sin(2 * Math.PI * 220 * k / SR) * (0.6 + 0.4 * Math.sin(k / 900)) : 0.002 * rnd();
  return out;
}

test('segments skip long silence and keep speech', () => {
  const a = audio([['sil', 3], ['speech', 4], ['sil', 6], ['speech', 5], ['sil', 3]]);
  const segs = V.segmentBySpeech(a);
  assert.strictEqual(segs.length, 2);
  assert.ok(Math.abs(segs[0].start / SR - 3) < 0.4 && Math.abs(segs[0].end / SR - 7) < 0.4, JSON.stringify(segs));
  assert.ok(Math.abs(segs[1].start / SR - 13) < 0.4 && Math.abs(segs[1].end / SR - 18) < 0.4, JSON.stringify(segs));
});

test('no segment is longer than maxSec, even for one long unbroken run', () => {
  const a = audio([['speech', 70]]);
  const segs = V.segmentBySpeech(a, { maxSec: 25 });
  assert.ok(segs.length >= 3);
  for (const s of segs) assert.ok((s.end - s.start) / SR <= 25.01);
  assert.strictEqual(segs[0].start, 0); assert.ok(segs[segs.length - 1].end >= a.length - SR * 0.05);
});

test('short pauses are bridged and nearby runs packed up to maxSec', () => {
  const a = audio([['speech', 3], ['sil', 0.2], ['speech', 3], ['sil', 1], ['speech', 3]]);
  assert.strictEqual(V.segmentBySpeech(a).length, 1);
});

test('pure silence gives no segments (nothing for Whisper to hallucinate on)', () => {
  assert.deepStrictEqual(V.segmentBySpeech(audio([['sil', 20]])), []);
});

test('collapseRepeats removes the "Sosial" loop but keeps normal text', () => {
  const loop = 'Sejarah ' + Array(50).fill('Sosial,').join(' ') + ' pesakit bekerja.';
  const r = V.collapseRepeats(loop);
  assert.strictEqual(r.text, 'Sejarah Sosial, pesakit bekerja.');
  assert.strictEqual(r.removed, 49);
  assert.strictEqual(V.collapseRepeats('saya tak tidur, tak tidur langsung').text, 'saya tak tidur, tak tidur langsung');
  assert.strictEqual(V.collapseRepeats('a b c a b c a b c a b c d').text, 'a b c d');
});

test('judgeSegment flags loops and stock silence phrases, keeps real speech', () => {
  assert.strictEqual(V.judgeSegment(Array(30).fill('Sosial').join(' ')).flag, 'loop');
  assert.strictEqual(V.judgeSegment('Terima kasih kerana menonton.').flag, 'stock');
  assert.strictEqual(V.judgeSegment('Thank you for watching!').flag, 'stock');
  const ok = V.judgeSegment('Saya rasa sedih sejak dua bulan lepas, tak boleh tidur.');
  assert.strictEqual(ok.flag, null); assert.match(ok.text, /tak boleh tidur/);
});

test('assemble marks unclear audio with its time range instead of inserting a loop', () => {
  const t = V.assemble([
    { start: 0, end: 10 * SR, text: 'Pesakit datang dengan suami.', flag: null },
    { start: 80 * SR, end: 105 * SR, text: '', flag: 'loop' },
    { start: 110 * SR, end: 120 * SR, text: '', flag: 'stock' },
    { start: 120 * SR, end: 130 * SR, text: 'Tiada idea bunuh diri.', flag: null }
  ]);
  assert.strictEqual(t, 'Pesakit datang dengan suami. [unclear audio 01:20-01:45] Tiada idea bunuh diri.');
});

test('maxRepeatRun detects loops for the eval', () => {
  assert.strictEqual(V.maxRepeatRun(Array(50).fill('Sosial').join(' ')), 50);
  assert.strictEqual(V.maxRepeatRun('saya tak tidur langsung'), 1);
});

test('resample 48k to 16k keeps duration', () => {
  assert.strictEqual(V.resample(new Float32Array(48000), 48000).length, 16000);
});

test('transcribeGuarded retries a looping segment once, then marks it unclear', async () => {
  const a = audio([['speech', 5], ['sil', 6], ['speech', 5]]);
  const calls = [];
  const fakeAsr = async (piece, kw) => {
    calls.push(kw);
    if (calls.length === 1) return { text: 'Pesakit tidak tidur.' };
    return { text: Array(40).fill('Sosial').join(' ') }; // second segment loops, retry loops too
  };
  const r = await V.transcribeGuarded(fakeAsr, a);
  assert.strictEqual(calls.length, 3);
  assert.strictEqual(calls[0].language, 'malay'); assert.strictEqual(calls[0].task, 'transcribe');
  assert.strictEqual(calls[2].repetition_penalty, 1.3);
  assert.ok(calls[0].max_new_tokens <= 7 * 6 + 16);
  assert.match(r.text, /^Pesakit tidak tidur\. \[unclear audio 00:1\d-00:1\d\]$/);
});
