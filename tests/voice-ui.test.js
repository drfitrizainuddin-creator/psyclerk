const test = require('node:test'); const assert = require('node:assert');
const { openApp, APP } = require('./helpers'); const { serve } = require('./serve');
let srv;
test.before(async () => { srv = await serve(); });
test.after(() => srv.server.close());
async function withApp(fn, { url } = {}) {
  const app = await openApp({ url: url || srv.url, offline: false, viewport: { width: 1366, height: 800 } });
  try {
    await app.page.click('#device-own');
    await app.page.evaluate(() => { window.PSY_VOICE_WORKER_URL = 'tests/fixtures/fake-voice-worker.js'; switchTemplateMode('comprehensive'); });
    await fn(app);
  } finally { await app.browser.close(); }
}
const shown = (page, sel) => page.$eval(sel, el => getComputedStyle(el).display !== 'none');

test('Record button sits beside each dictation hint', () => withApp(async ({ page }) => {
  const fors = await page.$$eval('.voice-record-btn', bs => bs.map(b => b.dataset.for).sort());
  assert.deepStrictEqual(fors, ['comp_hpi_narrative', 'fu_interval_text', 'full_mse_notes']);
}));

test('patient recording is blocked until consent is ticked', () => withApp(async ({ page }) => {
  await page.click('.voice-record-btn[data-for="comp_hpi_narrative"]');
  assert.ok(await shown(page, '#voice-panel'));
  assert.strictEqual(await page.$eval('#voice-start', b => b.disabled), false); // self dictation: no gate
  await page.check('#voice-who-patient');
  assert.strictEqual(await page.$eval('#voice-start', b => b.disabled), true);
  await page.check('#voice-consent');
  assert.strictEqual(await page.$eval('#voice-start', b => b.disabled), false);
}));

test('patient transcript is inserted under the verify marker with the consent line, and the note updates', () => withApp(async ({ page, out, requests }) => {
  await page.fill('#comp_hpi_narrative', 'Seen in clinic.');
  await page.click('.voice-record-btn[data-for="comp_hpi_narrative"]');
  await page.check('#voice-who-patient'); await page.check('#voice-consent');
  await page.evaluate(() => PsyVoice.transcribeSamples(new Float32Array(16000 * 60)));
  const v = await page.$eval('#comp_hpi_narrative', e => e.value);
  assert.strictEqual(v, 'Seen in clinic.\n\n[Transcribed: verify before filing]\nVerbal consent for audio recording obtained.\nSaya tak boleh tidur sejak dua minggu. [unclear audio 00:20-00:45]');
  assert.match(await page.$eval('#toast-msg', e => e.textContent), /1 part\(s\) unclear/);
  assert.strictEqual(await shown(page, '#voice-panel'), false);
  await page.waitForTimeout(300);
  assert.match(await out(), /\[Transcribed: verify before filing\]/);
  assert.ok(requests.every(u => u.startsWith(srv.url)), 'only same-origin requests: ' + requests.filter(u => !u.startsWith(srv.url)));
}));

test('own dictation has no consent line; single-line MSE box stays on one line', () => withApp(async ({ page }) => {
  await page.click('.voice-record-btn[data-for="full_mse_notes"]');
  await page.evaluate(() => PsyVoice.transcribeSamples(new Float32Array(16000)));
  const v = await page.$eval('#full_mse_notes', e => e.value);
  assert.ok(v.startsWith('[Transcribed: verify before filing] Saya tak boleh'), v);
  assert.ok(!v.includes('consent'));
}));

test('opened from a file, Record explains it needs the web address', async () => {
  const app = await openApp({ url: APP, viewport: { width: 1366, height: 800 } });
  try {
    await app.page.click('#device-own'); await app.page.evaluate(() => switchTemplateMode('comprehensive'));
    await app.page.click('.voice-record-btn[data-for="comp_hpi_narrative"]');
    assert.strictEqual(await shown(app.page, '#voice-panel'), false);
    assert.match(await app.page.$eval('#toast-msg', e => e.textContent), /web address/);
  } finally { await app.browser.close(); }
});
