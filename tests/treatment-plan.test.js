// Structured treatment plan: prints in every format, never invents content, survives draft restore.
const test = require('node:test'); const assert = require('node:assert');
const { openApp } = require('./helpers');

test('treatment plan', async (t) => {
  const app = await openApp(); const p = app.page;
  const { out, set, flags } = app;
  try {
    await p.evaluate(() => { localStorage.setItem('psyclerk.device', 'own'); });

    await t.test('blank plan prints NOT DOCUMENTED in every mode and format', async () => {
      for (const m of ['rapid', 'comprehensive', 'followup']) for (const f of ['emr', 'report', 'letter']) {
        await p.evaluate(([m, f]) => { setDocFormat(f); switchTemplateMode(m); }, [m, f]);
        const o = await out();
        assert.match(o, /TREATMENT PLAN\nPharmacotherapy:\n \[NOT DOCUMENTED\]\nNon-pharmacological:\n \[NOT DOCUMENTED\]/, `${m}/${f}`);
      }
    });

    await t.test('only the first row of each list shows until Add is pressed', async () => {
      const vis = await p.evaluate(() => [...document.querySelectorAll('[data-tp-row]')].filter(r => !r.classList.contains('hidden')).map(r => r.id));
      assert.deepStrictEqual(vis, ['tp-rx-row-1', 'tp-psy-row-1']);
      await p.evaluate(() => document.getElementById('tp-add-rx').click());
      assert.ok(await p.$eval('#tp-rx-row-2', e => !e.classList.contains('hidden')));
    });

    await t.test('filled rows print as structured lines', async () => {
      await p.evaluate(() => switchTemplateMode('comprehensive'));
      await set({ tp_rx1_action: 'Start', tp_rx1_drug: 'Sertraline', tp_rx1_dose: '50 mg', tp_rx1_route: 'PO', tp_rx1_freq: 'OM', tp_rx1_target: 'low mood',
        tp_psy1_modality: 'CBT-I', tp_psy1_goal: 'sleep restriction', tp_psy1_freq: 'weekly x 6', tp_psy1_provider: 'Clinical psychologist' });
      await app.click('#tp_rx1_monitor span', ['Weight/BMI']);
      await p.evaluate(() => generateNotes());
      const o = await out();
      assert.match(o, / 1\. \[START\] Sertraline 50 mg PO OM — for low mood\n    Monitoring: Weight\/BMI/);
      assert.match(o, / 1\. CBT-I — goal: sleep restriction; frequency: weekly x 6; by: Clinical psychologist/);
      assert.deepStrictEqual(await flags(), []);
    });

    await t.test('incomplete or unsafe rows raise consistency prompts', async () => {
      await set({ tp_rx2_drug: 'Lithium carbonate', tp_rx2_dose: '400' });
      const f = await flags();
      assert.ok(f.some(x => /Medication 2 \(Lithium carbonate\): route, frequency, action missing/.test(x)), f.join('|'));
      assert.ok(f.some(x => /has no unit/.test(x)));
      assert.ok(f.some(x => /no lithium level monitoring/.test(x)));
      await set({ tp_rx2_drug: 'Sodium valproate', tp_rx2_dose: '200 mg', tp_rx2_route: 'PO', tp_rx2_freq: 'BD', tp_rx2_action: 'Start', pt_gender: 'Female', pt_age: '28' });
      assert.ok((await flags()).some(x => /pregnancy-prevention/.test(x)));
      await app.click('#tp-rx-none span', ['No pharmacotherapy']);
      assert.ok((await flags()).some(x => /"No pharmacotherapy" is ticked/.test(x)));
    });

    await t.test('Remove clears and hides a row', async () => {
      await p.evaluate(() => PsyTreatment.clearRow('rx', 2));
      assert.ok(await p.$eval('#tp-rx-row-2', e => e.classList.contains('hidden')));
      assert.ok(!(await out()).includes('valproate'));
    });

    await t.test('"No pharmacotherapy" prints only when ticked', async () => {
      await p.evaluate(() => PsyTreatment.clearRow('rx', 1));
      assert.match(await out(), /Pharmacotherapy:\n No pharmacotherapy\./);
    });

    await t.test('plan survives a draft switch and Clear resets rows', async () => {
      await p.evaluate(() => { confirmClearForm(); document.getElementById('modal-confirm-btn').click(); });
      await set({ tp_rx3_drug: 'Clozapine', tp_rx3_dose: '25 mg' });
      await p.waitForTimeout(600);
      const id = await p.evaluate(() => PsyDrafts.getActive());
      assert.ok(id, 'draft created');
      await p.reload(); await p.waitForTimeout(500);
      assert.strictEqual(await p.$eval('#tp_rx3_drug', e => e.value), 'Clozapine');
      assert.ok(await p.$eval('#tp-rx-row-3', e => !e.classList.contains('hidden')), 'restored row is visible');
      assert.match(await out(), /Clozapine 25 mg/);
      await p.evaluate(() => PsyForm.clearFormSilently());
      const vis = await p.evaluate(() => [...document.querySelectorAll('[data-tp-row]')].filter(r => !r.classList.contains('hidden')).map(r => r.id));
      assert.deepStrictEqual(vis, ['tp-rx-row-1', 'tp-psy-row-1']);
    });

    await t.test('section menu lists Treatment plan in every mode', async () => {
      for (const m of ['rapid', 'comprehensive', 'followup']) {
        await p.evaluate(m => switchTemplateMode(m), m);
        assert.ok(await p.$('#section-menu-items button[data-target="sec-treatment"]'), m);
      }
    });

    await t.test('no JS errors', () => assert.deepStrictEqual(app.errors, []));
  } finally { await app.browser.close(); }
});
