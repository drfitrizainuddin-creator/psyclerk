// Structured treatment plan (pharmacotherapy + non-pharmacological), shared by all three modes.
// Builds its rows once at load into #sec-treatment with fixed ids, so the draft fingerprint stays stable.
// Clinician-entered only: no suggested drugs, doses or therapies are ever written into the note.
(function () {
  const RX_ROWS = 8, PSY_ROWS = 6;
  const ND = '[NOT DOCUMENTED]';
  const ACTIONS = ['Start', 'Continue', 'Increase', 'Reduce', 'Taper', 'Stop'];
  const ROUTES = ['PO', 'SL', 'IM', 'IM (LAI)', 'IV', 'SC', 'Transdermal', 'PR'];
  const FREQS = ['OD', 'OM', 'ON', 'BD', 'TDS', 'QID', 'PRN', 'STAT', 'Weekly', 'Every 2 weeks', 'Every 3 weeks', 'Every 4 weeks', 'Other (see note)'];
  const MONITOR = ['FBC', 'RP', 'LFT', 'TFT', 'Lipids', 'HbA1c/FBS', 'ECG/QTc', 'Prolactin', 'Drug level', 'Weight/BMI', 'BP', 'EPS'];
  const MODALITIES = ['Psychoeducation', 'Supportive psychotherapy', 'CBT', 'DBT', 'CBT-I', 'IPT', 'Motivational interviewing', 'Behavioural activation', 'ERP', 'Trauma-focused CBT', 'EMDR', 'Problem-solving therapy', 'Family therapy / intervention', 'Couple therapy', 'Group therapy', 'Mindfulness-based', 'Relapse prevention', 'Occupational therapy', 'Social work / welfare', 'Peer support', 'Other (see goal)'];
  const PROVIDERS = ['Treating team', 'Clinical psychologist', 'Counsellor', 'Occupational therapist', 'Medical social worker', 'External referral', 'Self-help / digital'];
  const DRUGS = ['Agomelatine', 'Amisulpride', 'Amitriptyline', 'Aripiprazole', 'Aripiprazole LAI', 'Atomoxetine', 'Benzhexol (Trihexyphenidyl)', 'Bupropion', 'Buspirone', 'Carbamazepine', 'Chlorpromazine', 'Clonazepam', 'Clozapine', 'Desvenlafaxine', 'Diazepam', 'Disulfiram', 'Duloxetine', 'Escitalopram', 'Flupenthixol decanoate', 'Fluoxetine', 'Fluphenazine decanoate', 'Fluvoxamine', 'Haloperidol', 'Haloperidol decanoate', 'Hydroxyzine', 'Lamotrigine', 'Lithium carbonate', 'Lorazepam', 'Melatonin', 'Methylphenidate', 'Mirtazapine', 'Naltrexone', 'Olanzapine', 'Paliperidone palmitate', 'Paroxetine', 'Perphenazine', 'Pregabalin', 'Promethazine', 'Propranolol', 'Quetiapine', 'Risperidone', 'Risperidone LAI', 'Sertraline', 'Sodium valproate', 'Sulpiride', 'Trazodone', 'Venlafaxine', 'Vortioxetine', 'Zolpidem', 'Zuclopenthixol decanoate'];

  const $ = (id) => document.getElementById(id);
  const opened = new Set(); // empty rows the clinician has opened with "Add"
  const INPUT = 'w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white';
  const CHIP = 'chip-toggle px-2 py-0.5 rounded border border-slate-200 bg-white cursor-pointer text-[11px]';
  const LBL = 'block text-[11px] font-semibold text-slate-500 mb-0.5';

  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); });
    kids.forEach(k => e.appendChild(k)); return e;
  }
  function select(id, label, options) {
    const s = el('select', { id, class: INPUT, 'aria-label': label });
    s.appendChild(el('option', { value: '', selected: '', text: '—' }));
    options.forEach(o => s.appendChild(el('option', { value: o, text: o })));
    return s;
  }
  function field(label, control, cls = '') { return el('div', { class: cls }, [el('label', { class: LBL, for: control.id, text: label }), control]); }
  function chip(text, cls = CHIP) { return el('span', { onclick: 'toggleChip(this)', class: cls, text }); }
  function removeBtn(kind, i) {
    const b = el('button', { type: 'button', class: 'text-[11px] text-slate-500 hover:text-rose-600 px-2 py-1', title: 'Clear and hide this row', text: 'Remove' });
    b.addEventListener('click', () => clearRow(kind, i)); return b;
  }

  function rxRow(i) {
    const p = `tp_rx${i}_`;
    const drug = el('input', { type: 'text', id: p + 'drug', list: 'tp-drug-list', placeholder: 'Drug (generic name)', class: INPUT + ' font-semibold', autocomplete: 'off' });
    return el('div', { id: `tp-rx-row-${i}`, 'data-tp-row': 'rx', class: 'border border-slate-200 rounded-xl p-2.5 space-y-2 bg-white' }, [
      el('div', { class: 'flex items-center justify-between' }, [el('span', { class: 'text-[11px] font-bold text-slate-500', text: 'Medication ' + i }), removeBtn('rx', i)]),
      el('div', { class: 'grid grid-cols-2 sm:grid-cols-6 gap-2' }, [
        field('Action', select(p + 'action', 'Action', ACTIONS), 'col-span-1'),
        field('Drug', drug, 'col-span-1 sm:col-span-2'),
        field('Dose', el('input', { type: 'text', id: p + 'dose', placeholder: 'e.g. 10 mg', class: INPUT, autocomplete: 'off' }), 'col-span-1'),
        field('Route', select(p + 'route', 'Route', ROUTES), 'col-span-1'),
        field('Frequency', select(p + 'freq', 'Frequency', FREQS), 'col-span-1'),
      ]),
      field('Target symptom / indication', el('input', { type: 'text', id: p + 'target', placeholder: 'e.g. low mood, insomnia', class: INPUT })),
      el('div', {}, [el('span', { class: LBL, text: 'Monitoring' }), el('div', { id: p + 'monitor', class: 'flex flex-wrap gap-1' }, MONITOR.map(m => chip(m)))]),
      field('Note (e.g. titration, duration, max PRN, reason for change)', el('input', { type: 'text', id: p + 'note', class: INPUT })),
    ]);
  }
  function psyRow(i) {
    const p = `tp_psy${i}_`;
    return el('div', { id: `tp-psy-row-${i}`, 'data-tp-row': 'psy', class: 'border border-slate-200 rounded-xl p-2.5 space-y-2 bg-white' }, [
      el('div', { class: 'flex items-center justify-between' }, [el('span', { class: 'text-[11px] font-bold text-slate-500', text: 'Intervention ' + i }), removeBtn('psy', i)]),
      el('div', { class: 'grid grid-cols-1 sm:grid-cols-3 gap-2' }, [
        field('Modality', select(p + 'modality', 'Modality', MODALITIES)),
        field('Frequency / sessions', el('input', { type: 'text', id: p + 'freq', placeholder: 'e.g. weekly × 12', class: INPUT })),
        field('Delivered by', select(p + 'provider', 'Delivered by', PROVIDERS)),
      ]),
      field('Target / goal', el('input', { type: 'text', id: p + 'goal', placeholder: 'e.g. reduce avoidance; restore sleep schedule', class: INPUT })),
    ]);
  }

  function build() {
    const card = $('sec-treatment'); if (!card || card.dataset.built) return;
    card.dataset.built = '1';
    const dl = el('datalist', { id: 'tp-drug-list' }); DRUGS.forEach(d => dl.appendChild(el('option', { value: d })));
    const addRx = el('button', { type: 'button', id: 'tp-add-rx', class: 'text-xs font-semibold text-sky-700 px-2 py-1.5', text: '+ Add medication' });
    const addPsy = el('button', { type: 'button', id: 'tp-add-psy', class: 'text-xs font-semibold text-sky-700 px-2 py-1.5', text: '+ Add intervention' });
    addRx.addEventListener('click', () => addRow('rx')); addPsy.addEventListener('click', () => addRow('psy'));
    const body = el('div', { class: 'space-y-4' }, [
      dl,
      el('p', { class: 'text-[11px] text-slate-500', text: 'Prints in every note format. Nothing here is pre-filled or suggested: blank sections print ' + ND + '.' }),
      el('div', { class: 'space-y-2' }, [
        el('div', { class: 'flex items-center justify-between gap-2' }, [el('span', { class: 'text-xs font-bold text-slate-800', text: 'Pharmacotherapy' }), el('div', { id: 'tp-rx-none' }, [chip('No pharmacotherapy', CHIP + ' text-xs')])]),
        ...Array.from({ length: RX_ROWS }, (_, k) => rxRow(k + 1)), addRx,
      ]),
      el('div', { class: 'space-y-2 pt-2 border-t border-slate-100' }, [
        el('div', { class: 'flex items-center justify-between gap-2' }, [el('span', { class: 'text-xs font-bold text-slate-800', text: 'Non-pharmacological' }), el('div', { id: 'tp-psy-none' }, [chip('None at this stage', CHIP + ' text-xs')])]),
        ...Array.from({ length: PSY_ROWS }, (_, k) => psyRow(k + 1)), addPsy,
      ]),
    ]);
    card.appendChild(body);
    card.querySelectorAll('input, select').forEach(e => e.addEventListener('input', () => { if (typeof triggerLiveUpdate === 'function') triggerLiveUpdate(); }));
    card.querySelectorAll('select').forEach(e => e.addEventListener('change', () => { if (typeof triggerLiveUpdate === 'function') triggerLiveUpdate(); }));
    refreshRows();
  }

  const v = (id) => { const e = $(id); return e ? e.value.trim() : ''; };
  const chipsIn = (id) => { const c = $(id); return c ? Array.from(c.querySelectorAll('.chip-toggle.active')).map(x => x.textContent.trim()) : []; };
  function rxData(i) {
    const p = `tp_rx${i}_`;
    return { i, action: v(p + 'action'), drug: v(p + 'drug'), dose: v(p + 'dose'), route: v(p + 'route'), freq: v(p + 'freq'), target: v(p + 'target'), note: v(p + 'note'), monitor: chipsIn(p + 'monitor') };
  }
  function psyData(i) {
    const p = `tp_psy${i}_`;
    return { i, modality: v(p + 'modality'), freq: v(p + 'freq'), provider: v(p + 'provider'), goal: v(p + 'goal') };
  }
  const rxFilled = (r) => !!(r.action || r.drug || r.dose || r.route || r.freq || r.target || r.note || r.monitor.length);
  const psyFilled = (r) => !!(r.modality || r.freq || r.provider || r.goal);
  const rxRows = () => Array.from({ length: RX_ROWS }, (_, k) => rxData(k + 1));
  const psyRows = () => Array.from({ length: PSY_ROWS }, (_, k) => psyData(k + 1));

  function refreshRows() {
    [['rx', RX_ROWS, rxRows(), rxFilled], ['psy', PSY_ROWS, psyRows(), psyFilled]].forEach(([kind, n, rows, filled]) => {
      let anyShown = false;
      rows.forEach(r => {
        const show = filled(r) || opened.has(kind + r.i);
        const row = $(`tp-${kind}-row-${r.i}`); if (row) row.classList.toggle('hidden', !show);
        anyShown = anyShown || show;
      });
      if (!anyShown) { const first = $(`tp-${kind}-row-1`); if (first) first.classList.remove('hidden'); }
      const add = $(`tp-add-${kind}`);
      if (add) add.classList.toggle('hidden', rows.every(r => !$(`tp-${kind}-row-${r.i}`) || !$(`tp-${kind}-row-${r.i}`).classList.contains('hidden')));
    });
  }
  function addRow(kind) {
    const n = kind === 'rx' ? RX_ROWS : PSY_ROWS;
    for (let i = 1; i <= n; i++) {
      const row = $(`tp-${kind}-row-${i}`);
      if (row && row.classList.contains('hidden')) { opened.add(kind + i); refreshRows(); const f = row.querySelector('input,select'); if (f) f.focus(); return; }
    }
  }
  function clearRow(kind, i) {
    const row = $(`tp-${kind}-row-${i}`); if (!row) return;
    row.querySelectorAll('input').forEach(e => { e.value = ''; });
    row.querySelectorAll('select').forEach(e => { e.selectedIndex = 0; });
    row.querySelectorAll('.chip-toggle').forEach(e => e.classList.remove('active'));
    opened.delete(kind + i);
    if (typeof generateNotes === 'function') generateNotes();
  }

  function rxLine(r, n) {
    const head = [r.drug || '(drug not named)', r.dose, r.route, r.freq].filter(Boolean).join(' ');
    let s = ` ${n}. ${r.action ? '[' + r.action.toUpperCase() + '] ' : ''}${head}`;
    if (r.target) s += ` — for ${r.target}`;
    if (r.monitor.length) s += `\n    Monitoring: ${r.monitor.join(', ')}`;
    if (r.note) s += `\n    Note: ${r.note}`;
    return s;
  }
  function psyLine(r, n) {
    let s = ` ${n}. ${r.modality || '(modality not stated)'}`;
    const bits = [r.goal && 'goal: ' + r.goal, r.freq && 'frequency: ' + r.freq, r.provider && 'by: ' + r.provider].filter(Boolean);
    return bits.length ? s + ' — ' + bits.join('; ') : s;
  }
  // Text block inserted into every note format.
  function noteBlock() {
    refreshRows();
    const rx = rxRows().filter(rxFilled), psy = psyRows().filter(psyFilled);
    const noRx = chipsIn('tp-rx-none').length > 0, noPsy = chipsIn('tp-psy-none').length > 0;
    const rxText = rx.length ? rx.map((r, k) => rxLine(r, k + 1)).join('\n') : (noRx ? ' No pharmacotherapy.' : ' ' + ND);
    const psyText = psy.length ? psy.map((r, k) => psyLine(r, k + 1)).join('\n') : (noPsy ? ' None at this stage.' : ' ' + ND);
    return `TREATMENT PLAN\nPharmacotherapy:\n${rxText}\nNon-pharmacological:\n${psyText}`;
  }

  // Consistency prompts (shown in the panel and gating Copy/Print with a confirm, never blocking).
  function flags() {
    const f = [];
    const rx = rxRows().filter(rxFilled), psy = psyRows().filter(psyFilled);
    if (rx.length && chipsIn('tp-rx-none').length) f.push('"No pharmacotherapy" is ticked but medication rows are filled.');
    if (psy.length && chipsIn('tp-psy-none').length) f.push('"None at this stage" (non-pharmacological) is ticked but intervention rows are filled.');
    rx.forEach(r => {
      const name = `Medication ${r.i}${r.drug ? ' (' + r.drug + ')' : ''}`;
      if (!r.drug) { f.push(`${name}: drug not named.`); return; }
      if (r.action === 'Stop') return;
      const missing = [!r.dose && 'dose', !r.route && 'route', !r.freq && 'frequency', !r.action && 'action'].filter(Boolean);
      if (missing.length) f.push(`${name}: ${missing.join(', ')} missing.`);
      if (r.dose && !/\d/.test(r.dose)) f.push(`${name}: dose "${r.dose}" has no number.`);
      if (r.dose && /^\s*[\d.,]+\s*$/.test(r.dose)) f.push(`${name}: dose "${r.dose}" has no unit.`);
      const d = r.drug.toLowerCase(), mon = r.monitor;
      if (/lithium/.test(d) && !mon.includes('Drug level')) f.push(`${name}: no lithium level monitoring ticked.`);
      if (/clozapine/.test(d) && !mon.includes('FBC')) f.push(`${name}: no FBC monitoring ticked.`);
      if (/valpro/.test(d)) {
        const sex = v('pt_gender'), age = parseInt(v('pt_age'), 10);
        if (sex === 'Female' && (!age || age < 55)) f.push(`${name}: valproate in a female who may be of childbearing potential. Document the pregnancy-prevention discussion.`);
      }
    });
    psy.forEach(r => { if (!r.modality) f.push(`Intervention ${r.i}: modality not stated.`); });
    return f;
  }

  function wrap() {
    if (typeof window.getConsistencyFlags === 'function' && !window.getConsistencyFlags.__tp) {
      const orig = window.getConsistencyFlags;
      window.getConsistencyFlags = function () { return orig().concat(flags()); };
      window.getConsistencyFlags.__tp = true;
    }
    if (window.PsyForm && !PsyForm.restoreForm.__tp) {
      const origRestore = PsyForm.restoreForm;
      PsyForm.restoreForm = function (state) { opened.clear(); const ok = origRestore(state); refreshRows(); return ok; };
      PsyForm.restoreForm.__tp = true;
      const origClear = PsyForm.clearFormSilently;
      PsyForm.clearFormSilently = function () { opened.clear(); return origClear.apply(this, arguments); };
    }
  }

  window.PsyTreatment = { build, noteBlock, flags, refreshRows, addRow, clearRow, RX_ROWS, PSY_ROWS };
  build();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrap); else wrap();
})();
