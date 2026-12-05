/*
 * Builds every data file the website and Google Sheets use.
 *   node tools/build_data.js
 *
 * Inputs : data/merchants.csv, data/weekly_sales.csv (300 synthetic merchants, from generate_data.py)
 *          data/lenders.json
 * Outputs: data/demo.json           six named demo merchants (Sunita, Imran, Mousumi, Dinesh, Prakash, Kavita)
 *          data/population.json     diversity cut-offs, eligibility, AUC and fairness on the 300 merchants
 *          data/sheets/*.csv        one file per Google Sheets tab
 * Fixed seed, so every run gives the same files.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../js/engine.js');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const lenders = JSON.parse(fs.readFileSync(path.join(DATA, 'lenders.json'), 'utf8'));

function readCsv(file) {
  const [head, ...rows] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const keys = head.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [keys[i], v])));
}
function toCsv(rows, keys) {
  const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [keys.join(',')].concat(rows.map((r) => keys.map((k) => esc(r[k])).join(','))).join('\n') + '\n';
}

// Seeded random numbers (mulberry32), so the demo data never changes between runs.
function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

// ---------- 1. Population: diversity cut-offs, then scores ----------
const merchants = readCsv(path.join(DATA, 'merchants.csv'));
const weekly = readCsv(path.join(DATA, 'weekly_sales.csv'));
const weeksBy = {};
weekly.forEach((w) => {
  (weeksBy[w.merchant_id] = weeksBy[w.merchant_id] || []).push({ week: w.week_start, sales: +w.sales_inr, zeroDays: +w.zero_sale_days, payers: +w.unique_payers });
});
Object.values(weeksBy).forEach((a) => a.sort((x, y) => (x.week < y.week ? -1 : 1)));

const cuts = {};
['kirana', 'pharmacy', 'wholesale'].forEach((seg) => {
  const p = merchants.filter((m) => m.segment === seg && weeksBy[m.merchant_id].length >= E.RULES.minWeeksPaytm)
    .map((m) => E.features(weeksBy[m.merchant_id]).payers);
  cuts[seg] = [E._util.quantile(p, 1 / 3), E._util.quantile(p, 2 / 3)].map((x) => Math.round(x));
});

const scored = merchants.map((m) => {
  const s = E.scoreMerchant({ segment: m.segment, weeks: weeksBy[m.merchant_id] }, cuts);
  return { m, s };
});
const full = scored.filter((x) => x.s.status === 'scored');
const eligible = (x) => x.s.band !== 'D';

function auc(rows) { // higher score should mean lower default
  const pos = rows.filter((x) => x.m.defaulted === 'False'), neg = rows.filter((x) => x.m.defaulted === 'True');
  let wins = 0;
  pos.forEach((p) => neg.forEach((n) => { wins += p.s.score > n.s.score ? 1 : p.s.score === n.s.score ? 0.5 : 0; }));
  return wins / (pos.length * neg.length);
}
function rate(rows) { return rows.length ? Math.round(100 * rows.filter(eligible).length / rows.length) : 0; }
const groups = {
  segment: ['kirana', 'pharmacy', 'wholesale'].map((g) => ({ group: g, eligiblePct: rate(full.filter((x) => x.m.segment === g)), n: full.filter((x) => x.m.segment === g).length })),
  womenLed: [['Women-led', 'True'], ['Others', 'False']].map(([g, v]) => ({ group: g, eligiblePct: rate(full.filter((x) => x.m.women_led === v)), n: full.filter((x) => x.m.women_led === v).length }))
};
function gap(list) { const v = list.map((g) => g.eligiblePct); return Math.max(...v) - Math.min(...v); }
const population = {
  note: 'Synthetic population of 300 merchants. Not a real credit model.',
  diversityCuts: cuts,
  merchants: merchants.length,
  thinFile: scored.length - full.length,
  scored: full.length,
  eligiblePct: rate(full),
  auc: Math.round(auc(full) * 100) / 100,
  bands: ['A', 'B', 'C', 'D'].map((b) => ({ band: b, n: full.filter((x) => x.s.band === b).length })),
  fairness: {
    segment: { rows: groups.segment, gapPts: gap(groups.segment), flagged: gap(groups.segment) >= 10 },
    womenLed: { rows: groups.womenLed, gapPts: gap(groups.womenLed), flagged: gap(groups.womenLed) >= 10 },
    // Thin file = under 26 weeks on Paytm. Without bank data they cannot be scored at all, so their
    // eligibility before the Account Aggregator route is 0%. This is what the bank-data route exists to fix.
    history: (function () {
      const rows = [
        { group: '26+ weeks on Paytm', n: full.length, eligiblePct: rate(full) },
        { group: 'Under 26 weeks (thin file, before bank data)', n: scored.length - full.length, eligiblePct: 0 }
      ];
      return { rows: rows, gapPts: gap(rows), flagged: gap(rows) >= 10, note: 'Thin-file merchants need the bank-data route; the synthetic population has no bank data, so their eligibility after it is not measured.' };
    })()
  },
  scoringInputs: 'Sales level, growth, stability, trading gaps, customer diversity. Women-led status and shop-type fairness groups are never scoring inputs; they are used only for aggregated monitoring.'
};

// ---------- 2. Demo merchants ----------
// Each has a target breakdown (the numbers on the wireframes). The generator tries seeds
// until the engine, run on the generated weeks, gives exactly that breakdown.
const DEMO = [
  { id: 'sunita', owner: 'Sunita Patil', shop: 'Sunita General Stores', segment: 'kirana', area: 'Andheri', paytmSince: 'March 2023', years: 6, need: 40000, purpose: 'Diwali stock', language: 'Hindi',
    existingLoan: null, registration: 'Udyam', bureau: 'Record found, no active loans', womenLed: true,
    gen: { monthly: 80000, growth: 0.075, noise: 0.075, zeroDays: 5, payers: 'top', festival: [45, 50, 1.22] }, target: [18, 12, 18, 15, 15] },
  { id: 'imran', owner: 'Imran Shaikh', shop: 'Imran Medical', segment: 'pharmacy', area: 'Kurla', paytmSince: 'December 2024', years: 4, need: 60000, purpose: 'New medicine stock', language: 'Hindi',
    existingLoan: { what: 'Bank business loan', amount: 30000, monthly: 1500 }, registration: 'GST (voluntary)', bureau: 'Record found, 1 active loan', womenLed: false,
    gen: { monthly: 50000, growth: 0.15, noise: 0.075, zeroDays: 7, payers: 'mid', festival: [30, 41, 1.12] }, target: [12, 17, 18, 10, 10] },
  { id: 'mousumi', owner: 'Mousumi Das', shop: 'Mousumi Stores', segment: 'kirana', area: 'Navi Mumbai', paytmSince: 'August 2026', years: 8, need: 25000, purpose: 'New fridge', language: 'Bengali',
    existingLoan: null, registration: 'Not yet', bureau: 'No record, new to credit', womenLed: true,
    gen: { monthly: 45000, growth: 0.07, noise: 0.16, zeroDays: 9, payers: 'mid', paytmWeeks: 17 }, target: [12, 12, 10, 10, 10] },
  { id: 'dinesh', owner: 'Dinesh Jain', shop: 'Jain Traders', segment: 'wholesale', area: 'Bhiwandi', paytmSince: 'June 2022', years: 9, need: 150000, purpose: 'Bulk festive stock', language: 'Hindi',
    existingLoan: null, registration: 'GST (required, over Rs 40 lakh)', bureau: 'Record found, no active loans', womenLed: false,
    gen: { monthly: 350000, growth: 0.07, noise: 0.08, zeroDays: 9, payers: 'top', lumpy: true }, target: [25, 12, 3, 10, 15] },
  { id: 'prakash', owner: 'Prakash Shetty', shop: 'Shetty Provision Stores', segment: 'kirana', area: 'Dadar', paytmSince: 'December 2025', years: 10, need: 75000, purpose: 'Shop shelving', language: 'Marathi',
    existingLoan: null, registration: 'Udyam', bureau: 'Record found, no active loans', womenLed: false,
    gen: { monthly: 70000, growth: 0.07, noise: 0.075, zeroDays: 9, payers: 'top' }, target: [18, 12, 18, 10, 15] },
  { id: 'kavita', owner: 'Kavita Desai', shop: 'Desai Pharmacy', segment: 'pharmacy', area: 'Chembur', paytmSince: 'December 2025', years: 7, need: 55000, purpose: 'Cold-storage stock', language: 'English',
    existingLoan: null, registration: 'Not yet', bureau: 'No record, new to credit', womenLed: true,
    gen: { monthly: 65000, growth: 0.025, noise: 0.075, zeroDays: 11, payers: 'mid' }, target: [18, 6, 18, 10, 10] }
];

const START = new Date(Date.UTC(2025, 11, 1)); // Mon 1 Dec 2025, as in weekly_sales.csv
function weekDate(i) { return new Date(START.getTime() + i * 7 * 86400000).toISOString().slice(0, 10); }

function generate(d, seed) {
  const r = rng(seed), g = d.gen, n = 52;
  const mean = g.monthly * 12 / 52;
  const c = cuts[d.segment];
  const payersBase = g.payers === 'top' ? c[1] * 1.25 : g.payers === 'mid' ? (c[0] + c[1]) / 2 : c[0] * 0.7;
  const zeroWeeks = new Set();
  while (zeroWeeks.size < Math.min(g.zeroDays, n)) zeroWeeks.add(Math.floor(r() * n));
  const raw = [];
  for (let i = 0; i < n; i++) {
    const trend = 1 + g.growth * ((i - (n - 1) / 2) / (n / 2));
    let v = trend * (1 + g.noise * gauss(r));
    if (g.festival && i >= g.festival[0] && i <= g.festival[1]) v *= g.festival[2];
    if (g.lumpy) v *= i % 4 === 3 ? 2.1 : (i % 4 === 1 ? 0.95 : 0.6); // big bulk orders every 4th week
    raw.push(Math.max(0.2, v));
  }
  const scale = mean / E._util.mean(raw);
  const weeks = raw.map((v, i) => ({
    week: weekDate(i),
    sales: Math.round(v * scale),
    zeroDays: zeroWeeks.has(i) ? 1 : 0,
    payers: Math.max(5, Math.round(payersBase * (1 + 0.08 * gauss(r)))),
    txns: Math.round(v * scale / (d.segment === 'wholesale' ? 2400 : 160))
  }));
  if (g.paytmWeeks) { // thin file: older weeks only exist as bank deposits
    const cut = n - g.paytmWeeks;
    return {
      bankWeeks: weeks.slice(0, cut).map((w) => ({ week: w.week, sales: w.sales, zeroDays: w.zeroDays, payers: null, source: 'bank' })),
      weeks: weeks.slice(cut)
    };
  }
  return { weeks };
}

function partsOf(s) { return s.parts.map((p) => p.pts); }
const demo = DEMO.map((d) => {
  for (let seed = 1; seed < 20000; seed++) {
    const data = generate(d, seed * 7919 + d.id.length);
    const s = E.scoreMerchant({ segment: d.segment, weeks: data.weeks, bankWeeks: data.bankWeeks }, cuts);
    if (s.status !== 'scored') continue;
    if (s.features.monthly !== d.gen.monthly) continue;
    if (partsOf(s).join() !== d.target.join()) continue;
    if (d.id === 'dinesh' && s.features.weakWeek !== 45000) continue;
    const out = Object.assign({}, d, data, { seed: seed });
    delete out.gen; delete out.target;
    return out;
  }
  if (process.env.DEBUG) { const c = {}; for (let seed = 1; seed < 400; seed++) { const data = generate(d, seed); const s = E.scoreMerchant({ segment: d.segment, weeks: data.weeks, bankWeeks: data.bankWeeks }, cuts); const k = s.features.monthly + ' ' + partsOf(s).join('/'); c[k] = (c[k] || 0) + 1; } console.log(d.id, Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 12)); }
  throw new Error('No seed found for ' + d.id);
});

// ---------- 3. Google Sheets tabs ----------
const SHEETS = path.join(DATA, 'sheets');
fs.mkdirSync(SHEETS, { recursive: true });

const merchantRows = demo.map((d) => ({
  merchant_id: d.id, owner: d.owner, shop: d.shop, segment: d.segment, area: d.area, paytm_since: d.paytmSince,
  years_in_business_self_declared: d.years, need_inr: d.need, purpose: d.purpose, language: d.language,
  existing_loan: d.existingLoan ? d.existingLoan.what + ' Rs ' + d.existingLoan.amount : '', existing_monthly_repayment_inr: d.existingLoan ? d.existingLoan.monthly : 0,
  registration: d.registration, bureau_result_synthetic: d.bureau, women_led: d.womenLed, weeks_on_paytm: d.weeks.length
}));
fs.writeFileSync(path.join(SHEETS, '1_merchants.csv'), toCsv(merchantRows, Object.keys(merchantRows[0])));

const salesRows = [];
demo.forEach((d) => {
  (d.bankWeeks || []).forEach((w) => salesRows.push({ merchant_id: d.id, week_start: w.week, sales_inr: w.sales, zero_sale_days: w.zeroDays, unique_payers: '', source: 'bank (Account Aggregator, simulated)' }));
  d.weeks.forEach((w) => salesRows.push({ merchant_id: d.id, week_start: w.week, sales_inr: w.sales, zero_sale_days: w.zeroDays, unique_payers: w.payers, source: 'paytm' }));
});
fs.writeFileSync(path.join(SHEETS, '2_weekly_sales.csv'), toCsv(salesRows, ['merchant_id', 'week_start', 'sales_inr', 'zero_sale_days', 'unique_payers', 'source']));

fs.writeFileSync(path.join(SHEETS, '3_lenders.csv'), toCsv(lenders.map((l) => Object.assign({}, l, { modes: l.modes.join(' or ') })),
  ['id', 'name', 'kind', 'minBand', 'minAmount', 'maxAmount', 'ratePct', 'feePct', 'months', 'modes', 'grievance']));

// Seeded applications: every amount, repayment and APR is worked out by the engine, never typed in.
// Times are "hours before setup" (ago), so the demo always looks recent: the browser store and
// supabase/seed.sql turn them into real dates when the data is first loaded.
// Two applications start already decided, so Monitoring shows realistic lender response times.
const SEED = [
  { id: 'APP-1001', merchantId: 'imran', lenderId: 'arvesh', mode: 'daily', consentId: 'CNS-7A21K', ago: 50, consentAgo: 50.1,
    steps: [{ ago: 45, status: 'Cancelled in cooling-off', title: 'Cancelled by you in cooling-off', text: 'No fee or penalty', by: 'imran', toMerchant: true }] },
  { id: 'APP-1002', merchantId: 'prakash', lenderId: 'arvesh', mode: 'daily', consentId: 'CNS-3QX9P', ago: 48, consentAgo: 48.1, steps: [] },
  { id: 'APP-1003', merchantId: 'dinesh', lenderId: 'arvesh', mode: 'weekly', consentId: 'CNS-4WD8J', ago: 26, consentAgo: 26.1, steps: [] },
  { id: 'APP-1004', merchantId: 'kavita', lenderId: 'arvesh', mode: 'daily', consentId: 'CNS-5HD4W', ago: 22, consentAgo: 22.1, steps: [] },
  { id: 'APP-1005', merchantId: 'sunita', lenderId: 'tarani', mode: 'daily', consentId: 'CNS-6SU2T', ago: 40, consentAgo: 40.1,
    steps: [{ ago: 34, status: 'Approved', decision: true, approve: 'full', title: 'Approved', by: 'anjali', byName: 'Anjali Rao, Tarani Bank', toMerchant: true }] },
  { id: 'APP-1006', merchantId: 'mousumi', lenderId: 'mitavya', mode: 'daily', consentId: 'CNS-8MD3B', ago: 44, consentAgo: 44.2,
    steps: [
      { ago: 40, status: 'Documents requested', docs: ['Bank statements, last 6 months'], title: 'Documents requested', text: 'Bank statements, last 6 months', by: 'vikram', byName: 'Vikram Joshi, Mitavya Finance', toMerchant: true },
      { ago: 38, status: 'Documents sent', title: 'Documents sent', text: 'Simulated upload', by: 'mousumi', toMerchant: true },
      { ago: 14, status: 'Approved', decision: true, approve: 'full', title: 'Approved', by: 'vikram', byName: 'Vikram Joshi, Mitavya Finance', toMerchant: true }
    ] }
];
function inrText(n) { return 'Rs ' + Math.round(n).toLocaleString('en-IN'); }
const seed = { note: 'Times are hours before the data is first loaded (ago).', applications: [], consents: [], audit: [] };
SEED.forEach((x) => {
  const m = demo.find((d) => d.id === x.merchantId);
  const s = E.scoreMerchant(m, cuts);
  const existing = m.existingLoan ? m.existingLoan.monthly : 0;
  const o = E.buildOffers(s, lenders, { need: m.need, existingMonthly: existing, mode: x.mode });
  const q = o.offers.find((y) => y.lenderId === x.lenderId);
  if (!q) throw new Error('Seed ' + x.id + ': ' + x.lenderId + ' makes no offer to ' + m.id);
  const per = x.mode === 'weekly' ? ' a week' : ' a day';
  const app = {
    id: x.id, merchantId: m.id, lenderId: q.lenderId, lender: q.name, amount: q.amount, requested: q.requested, lowered: q.lowered,
    mode: x.mode, each: Math.round(q.each), repayment: inrText(q.each) + per, apr: Math.round(q.apr * 10) / 10, totalCost: Math.round(q.totalCost),
    consentId: x.consentId, status: 'Submitted', ago: x.ago, history: [], snapshot: E.makeSnapshot(m, s, o, existing)
  };
  const lender = lenders.find((l) => l.id === q.lenderId);
  seed.consents.push({ id: x.consentId, merchantId: m.id, data: 'Business profile; ' + m.weeks.length + ' weeks of Paytm sales' + (m.bankWeeks ? '; bank deposits (Account Aggregator, simulated)' : ''), purpose: 'Loan assessment', language: m.language, ago: x.consentAgo, validDays: 90 });
  seed.audit.push({ ago: x.consentAgo, actor: m.id, event: 'Consent given (' + x.consentId + ')', detail: 'Shown in ' + m.language });
  seed.audit.push({ ago: x.ago, actor: m.id, event: 'Applied to ' + q.name, detail: inrText(q.amount) + (q.lowered ? ' (lower lender-specific offer; asked ' + inrText(q.requested) + ')' : '') + ', ' + app.repayment + ', ' + q.apr.toFixed(1) + '% APR' + (existing ? ', existing loan counted' : '') + (s.uneven ? ', weak-week check passed' : '') });
  x.steps.forEach((st) => {
    app.status = st.status;
    let text = st.text || '';
    if (st.docs) app.docsRequested = st.docs;
    if (st.decision) {
      // A seeded approval is checked by the same rule the lender console uses.
      const c = E.checkApprovalAmount(s, lender, app.amount, { mode: x.mode, applied: app.amount, existingMonthly: existing });
      if (!c.ok) throw new Error('Seed ' + x.id + ' approval fails: ' + c.problems.join('; '));
      app.approvedAmount = app.amount; app.approvedEach = Math.round(c.quote.each);
      app.decidedAgo = st.ago; app.decidedBy = st.byName.split(',')[0];
      text = inrText(app.amount) + ' at ' + inrText(c.quote.each) + per + '; ' + q.name + ' will pay into your bank account';
    }
    app.history.push({ ago: st.ago, title: st.title + (st.decision ? ' ' + inrText(app.amount) : ''), text: text, by: st.by, byName: st.byName || '', toMerchant: st.toMerchant });
    seed.audit.push({ ago: st.ago, actor: st.by, event: st.title + ' (' + x.id + ')', detail: text });
  });
  seed.applications.push(app);
});
seed.audit.sort((a, b) => b.ago - a.ago);

// Google Sheets copies (kept for reference; Supabase is now the shared database).
fs.writeFileSync(path.join(SHEETS, '4_applications.csv'), toCsv(seed.applications.map((a) => ({ application_id: a.id, merchant_id: a.merchantId, lender_id: a.lenderId, amount_inr: a.amount, requested_inr: a.requested, lower_offer: a.lowered, repayment_mode: a.mode, repayment_inr: a.each, apr_pct: a.apr, total_cost_inr: a.totalCost, consent_id: a.consentId, status: a.status, hours_before_setup: a.ago })),
  ['application_id', 'merchant_id', 'lender_id', 'amount_inr', 'requested_inr', 'lower_offer', 'repayment_mode', 'repayment_inr', 'apr_pct', 'total_cost_inr', 'consent_id', 'status', 'hours_before_setup']));
fs.writeFileSync(path.join(SHEETS, '5_consents.csv'), toCsv(seed.consents.map((c) => ({ consent_id: c.id, merchant_id: c.merchantId, data_shared: c.data, purpose: c.purpose, language: c.language, hours_before_setup: c.ago })),
  ['consent_id', 'merchant_id', 'data_shared', 'purpose', 'language', 'hours_before_setup']));
fs.writeFileSync(path.join(SHEETS, '6_audit_log.csv'), toCsv(seed.audit, ['ago', 'actor', 'event', 'detail']));

// ---------- 4. Supabase seed (supabase/seed.sql) ----------
const DEMO_ACCOUNTS = [
  ['sunita@example.com', 'merchant', 'sunita', null, 'Sunita Patil'],
  ['imran@example.com', 'merchant', 'imran', null, 'Imran Shaikh'],
  ['mousumi@example.com', 'merchant', 'mousumi', null, 'Mousumi Das'],
  ['dinesh@example.com', 'merchant', 'dinesh', null, 'Dinesh Jain'],
  ['prakash@example.com', 'merchant', 'prakash', null, 'Prakash Shetty'],
  ['kavita@example.com', 'merchant', 'kavita', null, 'Kavita Desai'],
  ['rahul.arvesh@example.com', 'lender', null, 'arvesh', 'Rahul Mehta'],
  ['anjali.tarani@example.com', 'lender', null, 'tarani', 'Anjali Rao'],
  ['suresh.navyug@example.com', 'lender', null, 'navyug', 'Suresh Pillai'],
  ['farah.tejora@example.com', 'lender', null, 'tejora', 'Farah Khan'],
  ['vikram.mitavya@example.com', 'lender', null, 'mitavya', 'Vikram Joshi'],
  ['meera.paytm@example.com', 'admin', null, null, 'Meera Iyer']
];
const q = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const ago = (h) => "now() - interval '" + h + " hours'";
const sql = [];
sql.push('-- Generated by tools/build_data.js from the credit engine. Do not edit by hand.');
sql.push('-- Run AFTER schema.sql. Re-running it resets the demo data (it does not touch sign-in users).');
sql.push('-- Times are relative to when you run it, so the demo always looks recent.', '');
sql.push('truncate public.application_events, public.applications, public.consents, public.weekly_sales, public.merchant_declarations, public.merchants, public.lenders, public.audit_log, public.demo_accounts cascade;', '');
sql.push('insert into public.demo_accounts (email, role, merchant_id, lender_id, display_name) values');
sql.push(DEMO_ACCOUNTS.map((d) => '  (' + d.map(q).join(', ') + ')').join(',\n') + ';', '');
sql.push('-- Re-link any sign-in users that already exist (e.g. if you created them before running this file).');
sql.push('insert into public.profiles (user_id, email, role, merchant_id, lender_id, display_name)');
sql.push('select u.id, d.email, d.role, d.merchant_id, d.lender_id, d.display_name from auth.users u join public.demo_accounts d on lower(d.email) = lower(u.email)');
sql.push('on conflict (user_id) do update set role = excluded.role, merchant_id = excluded.merchant_id, lender_id = excluded.lender_id, display_name = excluded.display_name;', '');
sql.push('insert into public.lenders (id, name, kind, min_band, min_amount, max_amount, rate_pct, fee_pct, months, modes, grievance) values');
sql.push(lenders.map((l) => '  (' + [l.id, l.name, l.kind, l.minBand, l.minAmount, l.maxAmount, l.ratePct, l.feePct, l.months].map(q).join(', ') + ", array[" + l.modes.map(q).join(', ') + '], ' + q(l.grievance) + ')').join(',\n') + ';', '');
sql.push('insert into public.merchants (id, owner, shop, segment, area, paytm_since, years, need, purpose, language, existing_loan, registration, bureau) values');
sql.push(demo.map((d) => '  (' + [d.id, d.owner, d.shop, d.segment, d.area, d.paytmSince, d.years, d.need, d.purpose, d.language].map(q).join(', ') + ', ' + (d.existingLoan ? q(JSON.stringify(d.existingLoan)) + '::jsonb' : 'null') + ', ' + q(d.registration) + ', ' + q(d.bureau) + ')').join(',\n') + ';', '');
sql.push('insert into public.merchant_declarations (merchant_id, women_led) values');
sql.push(demo.map((d) => '  (' + q(d.id) + ', ' + q(d.womenLed) + ')').join(',\n') + ';', '');
sql.push('insert into public.weekly_sales (merchant_id, week_start, source, sales, zero_days, payers) values');
const wrows = [];
demo.forEach((d) => {
  (d.bankWeeks || []).forEach((w) => wrows.push('  (' + [d.id, w.week, 'bank', w.sales, w.zeroDays].map(q).join(', ') + ', null)'));
  d.weeks.forEach((w) => wrows.push('  (' + [d.id, w.week, 'paytm', w.sales, w.zeroDays, w.payers].map(q).join(', ') + ')'));
});
sql.push(wrows.join(',\n') + ';', '');
sql.push('insert into public.consents (id, merchant_id, data, purpose, language, given_at, valid_until) values');
sql.push(seed.consents.map((c) => '  (' + [c.id, c.merchantId, c.data, c.purpose, c.language].map(q).join(', ') + ', ' + ago(c.ago) + ', (' + ago(c.ago) + " + interval '" + c.validDays + " days')::date)").join(',\n') + ';', '');
sql.push('-- Applications are inserted as the database owner, so the change rules (trigger) do not apply to seed rows.');
sql.push('alter table public.applications disable trigger guard_application_update;');
sql.push('alter table public.applications disable trigger check_new_application;');
sql.push('insert into public.applications (id, merchant_id, lender_id, lender, amount, requested, lowered, mode, each_amount, repayment, apr, total_cost, consent_id, status, at, decided_at, decided_by, approved_amount, approved_each, docs_requested, snapshot) values');
sql.push(seed.applications.map((a) => '  (' + [a.id, a.merchantId, a.lenderId, a.lender, a.amount, a.requested, a.lowered, a.mode, a.each, a.repayment, a.apr, a.totalCost, a.consentId, a.status].map(q).join(', ') + ', ' + ago(a.ago) + ', ' + (a.decidedAgo ? ago(a.decidedAgo) : 'null') + ', ' + q(a.decidedBy) + ', ' + q(a.approvedAmount) + ', ' + q(a.approvedEach) + ', ' + (a.docsRequested ? 'array[' + a.docsRequested.map(q).join(', ') + ']' : 'null') + ', ' + q(JSON.stringify(a.snapshot)) + '::jsonb)').join(',\n') + ';');
sql.push('alter table public.applications enable trigger guard_application_update;');
sql.push('alter table public.applications enable trigger check_new_application;', '');
const ev = [];
seed.applications.forEach((a) => a.history.forEach((h) => ev.push('  (' + [a.id].map(q).join(', ') + ', ' + ago(h.ago) + ', ' + [h.title, h.text, h.by, h.byName, h.toMerchant].map(q).join(', ') + ')')));
sql.push('insert into public.application_events (application_id, at, title, text, by_user, by_name, to_merchant) values');
sql.push(ev.join(',\n') + ';', '');
sql.push('insert into public.audit_log (at, actor, event, detail) values');
sql.push(seed.audit.map((e) => '  (' + ago(e.ago) + ', ' + [e.actor, e.event, e.detail].map(q).join(', ') + ')').join(',\n') + ';', '');
fs.writeFileSync(path.join(ROOT, 'supabase', 'seed.sql'), sql.join('\n'));
fs.writeFileSync(path.join(ROOT, 'supabase', 'demo_accounts.json'), JSON.stringify(DEMO_ACCOUNTS.map((d) => ({ email: d[0], role: d[1], merchant: d[2], lender: d[3], name: d[4] })), null, 1));

const fairRows = [];
Object.entries(population.fairness).forEach(([k, v]) => v.rows.forEach((r) => fairRows.push({ dimension: k, group: r.group, merchants: r.n, eligible_pct: r.eligiblePct, gap_pts: v.gapPts, flagged: v.flagged })));
fs.writeFileSync(path.join(SHEETS, '7_fairness.csv'), toCsv(fairRows, Object.keys(fairRows[0])));

fs.writeFileSync(path.join(DATA, 'demo.json'), JSON.stringify({ lenders, cuts, merchants: demo }, null, 1));
fs.writeFileSync(path.join(DATA, 'seed.json'), JSON.stringify(seed, null, 1));
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify(population, null, 1));
// Same data as a script, so index.html works when opened straight from the folder (no server needed).
fs.writeFileSync(path.join(ROOT, 'js', 'data.js'), '// Generated by tools/build_data.js - do not edit by hand.\nwindow.MCC_DATA = ' + JSON.stringify({ lenders, cuts, merchants: demo, population, seed, accounts: DEMO_ACCOUNTS.map((d) => ({ email: d[0], role: d[1], merchantId: d[2], lenderId: d[3], name: d[4] })) }) + ';\n');

console.log('Diversity cut-offs (median weekly payers, 33rd and 67th percentile):', JSON.stringify(cuts));
demo.forEach((d) => {
  const s = E.scoreMerchant({ segment: d.segment, weeks: d.weeks, bankWeeks: d.bankWeeks }, cuts);
  console.log(d.id.padEnd(8), 'seed', String(d.seed).padStart(5), '| score', s.score, s.band, '| limit', s.limit, '| parts', partsOf(s).join('/'), '| CV', s.features.cv.toFixed(3), '| growth', (s.features.growth * 100).toFixed(1) + '%', '| zero', (s.features.zeroShare * 100).toFixed(1) + '%', '| weak week', s.features.weakWeek);
});
console.log('Population:', JSON.stringify({ scored: population.scored, thin: population.thinFile, eligiblePct: population.eligiblePct, auc: population.auc, bands: population.bands }));
console.log('Fairness:', JSON.stringify(population.fairness));
