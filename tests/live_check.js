/*
 * Milestone 7: checks the LIVE Supabase database with the six demo merchants and the lender staff.
 *
 * Run on your own computer, from the project folder (needs Node 18 or newer, nothing to install):
 *     node tests/live_check.js
 *
 * It uses only the publishable key in js/config.js and the demo password, never the secret key.
 * It prints PASS or FAIL for every check.
 *
 * It ADDS one test application (Kavita -> Arvesh, marked "LIVE-TEST") and takes it through
 * documents -> lower approval -> cancelled in cooling-off. The database does not allow deleting
 * applications, so it stays visible as "Cancelled". Re-run supabase/seed.sql afterwards to get the clean demo data back.
 */
'use strict';
global.window = {};
require('../js/config.js');
require('../js/data.js');
const E = require('../js/engine.js');
const CFG = window.MCC_CONFIG, D = window.MCC_DATA;
const URL = (CFG.supabaseUrl || '').replace(/\/$/, ''), KEY = CFG.supabaseAnonKey;
const PASSWORD = process.env.DEMO_PASSWORD || 'Demo@2026';

let failed = 0, passed = 0;
function check(ok, msg, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + msg + (!ok && extra ? '   -> ' + extra : ''));
  ok ? passed++ : failed++;
}

// ---------- tiny Supabase client (plain HTTPS calls) ----------
async function signIn(email) {
  const r = await fetch(URL + '/auth/v1/token?grant_type=password', {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD })
  });
  const j = await r.json();
  if (!r.ok) throw new Error('sign-in failed for ' + email + ': ' + (j.error_description || j.msg || r.status));
  return j.access_token;
}
function api(token) {
  const h = { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  async function call(method, path, body) {
    const r = await fetch(URL + '/rest/v1/' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    return { ok: r.ok, status: r.status, data, error: r.ok ? null : (data && data.message) || text };
  }
  return {
    get: (table, q) => call('GET', table + '?select=*' + (q ? '&' + q : '')),
    insert: (table, row) => call('POST', table, row),
    update: (table, q, row) => call('PATCH', table + '?' + q, row)
  };
}

// ---------- what each merchant must see (engine figures agreed earlier) ----------
const EXPECT = {
  sunita: { score: 78, band: 'A', top: ['tarani', 40000, 119], count: 4 },
  imran: { score: 67, band: 'B', top: ['arvesh', 50000, 197], count: 3 },
  mousumi: { score: 54, band: 'C', top: ['mitavya', 25000, 146], count: 1, bank: true },
  dinesh: { score: 65, band: 'B', top: ['arvesh', 150000, 4149], count: 2, mode: 'weekly' },
  prakash: { score: 73, band: 'B', top: ['arvesh', 70000, 275], count: 3 },
  kavita: { score: 62, band: 'B', top: ['arvesh', 55000, 216], count: 3 }
};
const LENDER_STAFF = { arvesh: 'rahul.arvesh', tarani: 'anjali.tarani', navyug: 'suresh.navyug', tejora: 'farah.tejora', mitavya: 'vikram.mitavya' };

function merchantFromDb(m, weeks) {
  const mine = weeks.filter(w => w.merchant_id === m.id).sort((a, b) => a.week_start < b.week_start ? -1 : 1);
  const bank = mine.filter(w => w.source === 'bank').map(w => ({ week: w.week_start, sales: w.sales, zeroDays: w.zero_days, payers: null, source: 'bank' }));
  return {
    id: m.id, segment: m.segment, need: m.need, existingLoan: m.existing_loan,
    weeks: mine.filter(w => w.source === 'paytm').map(w => ({ week: w.week_start, sales: w.sales, zeroDays: w.zero_days, payers: w.payers })),
    bankWeeks: bank.length ? bank : null
  };
}
function lenderFromDb(l) {
  return { id: l.id, name: l.name, kind: l.kind, minBand: l.min_band, minAmount: l.min_amount, maxAmount: l.max_amount,
    ratePct: Number(l.rate_pct), feePct: Number(l.fee_pct), months: l.months, modes: l.modes, grievance: l.grievance };
}

async function main() {
  if (!URL || !KEY) { console.log('js/config.js has no Supabase settings. Nothing to check.'); process.exit(1); }
  if (/service_role|sb_secret_/.test(KEY)) { console.log('STOP: js/config.js holds a secret key. Replace it with the publishable key.'); process.exit(1); }
  console.log('Checking ' + URL + '\n');

  // ---------- 1. Six merchants ----------
  console.log('--- Merchants: sign-in, privacy, score and offers from the live data');
  let kavitaToken, lendersLive;
  for (const id of Object.keys(EXPECT)) {
    const x = EXPECT[id];
    const tok = await signIn(id + '@example.com'); const db = api(tok);
    if (id === 'kavita') kavitaToken = tok;
    const prof = (await db.get('profiles')).data || [];
    check(prof.length === 1 && prof[0].role === 'merchant' && prof[0].merchant_id === id, id + ': signs in as a merchant and sees only her/his own profile');
    const ms = (await db.get('merchants')).data || [];
    check(ms.length === 1 && ms[0].id === id, id + ': sees only her/his own shop', ms.map(m => m.id).join(','));
    const ws = (await db.get('weekly_sales')).data || [];
    check(ws.length > 0 && ws.every(w => w.merchant_id === id), id + ': sees only her/his own sales');
    const apps = (await db.get('applications')).data || [];
    check(apps.every(a => a.merchant_id === id), id + ': sees only her/his own applications (' + apps.length + ')');
    const cons = (await db.get('consents')).data || [];
    check(cons.every(c => c.merchant_id === id), id + ': sees only her/his own consents');
    check(((await db.get('audit_log')).data || []).length === 0, id + ': cannot read the audit log');

    if (!lendersLive) lendersLive = ((await db.get('lenders')).data || []).map(lenderFromDb);
    const m = merchantFromDb(ms[0], ws);
    const thin = m.weeks.length < E.RULES.minWeeksPaytm;
    const s = E.scoreMerchant({ segment: m.segment, weeks: m.weeks, bankWeeks: thin && x.bank ? m.bankWeeks : null }, D.cuts);
    check(s.score === x.score && s.band === x.band, id + ': score ' + x.score + ', band ' + x.band, 'got ' + s.score + ' ' + s.band);
    const o = E.buildOffers(s, lendersLive, { need: m.need, existingMonthly: m.existingLoan ? m.existingLoan.monthly : 0, mode: x.mode || 'daily' });
    const q = o.offers[0];
    const ok = q && q.lenderId === x.top[0] && q.amount === x.top[1] && Math.round(q.each) === x.top[2];
    check(ok && o.offers.length === x.count, id + ': ' + x.count + ' offer(s); first is ' + x.top[0] + ' ₹' + x.top[1] + ' at ₹' + x.top[2] + (x.mode === 'weekly' ? ' a week' : ' a day'),
      'got ' + o.offers.map(z => z.lenderId + ' ' + z.amount + '@' + Math.round(z.each)).join(', '));
  }

  // ---------- 2. Lender staff and Paytm admin ----------
  console.log('\n--- Lenders and Paytm admin: who sees what');
  const tokens = {};
  for (const lid of Object.keys(LENDER_STAFF)) {
    tokens[lid] = await signIn(LENDER_STAFF[lid] + '@example.com');
    const apps = (await api(tokens[lid]).get('applications')).data || [];
    check(apps.every(a => a.lender_id === lid), LENDER_STAFF[lid] + ': sees only ' + lid + ' applications (' + apps.length + ')');
    const decl = (await api(tokens[lid]).get('merchant_declarations')).data || [];
    check(decl.length === 0, LENDER_STAFF[lid] + ': cannot see self-declared details (women-led)');
  }
  const meera = api(await signIn('meera.paytm@example.com'));
  const allApps = (await meera.get('applications')).data || [];
  check(allApps.length >= 6, 'meera: sees all applications (' + allApps.length + ')');
  check(((await meera.get('audit_log')).data || []).length > 0, 'meera: can read the audit log');
  if (allApps[0]) {
    const r = await meera.update('applications', 'id=eq.' + allApps[0].id, { status: 'Rejected', reject_reason: 'test' });
    check(!r.ok || (r.data || []).length === 0, 'meera: cannot approve or reject anything');
  }

  // ---------- 3. One full loan, live ----------
  console.log('\n--- One full loan: Kavita -> Arvesh (test application)');
  const kav = api(kavitaToken), rahul = api(tokens.arvesh), farah = api(tokens.tejora);
  const tag = 'LIVE-TEST-' + Date.now().toString(36).toUpperCase();
  const msRow = (await kav.get('merchants')).data[0];
  const kavM = merchantFromDb(msRow, (await kav.get('weekly_sales')).data);
  const kavS = E.scoreMerchant({ segment: kavM.segment, weeks: kavM.weeks, bankWeeks: null }, D.cuts);
  const kavO = E.buildOffers(kavS, lendersLive, { need: kavM.need, existingMonthly: 0, mode: 'daily' });
  const q = kavO.offers.find(z => z.lenderId === 'arvesh');

  let r = await kav.insert('consents', { id: 'CNS-' + tag, merchant_id: 'kavita', data: 'Business profile; Paytm sales totals', purpose: 'Loan assessment (live test)', language: 'English', valid_until: new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10) });
  check(r.ok, 'kavita gives consent', r.error);
  r = await kav.insert('consents', { id: 'CNS-' + tag + '-X', merchant_id: 'sunita', data: 'x', purpose: 'x' });
  check(!r.ok, 'kavita cannot give consent on Sunita\'s behalf');

  const row = { id: 'APP-' + tag, merchant_id: 'kavita', lender_id: 'arvesh', lender: q.name, amount: q.amount, requested: q.requested, lowered: !!q.lowered,
    mode: 'daily', each_amount: Math.round(q.each), repayment: 'Rs ' + Math.round(q.each) + ' a day', apr: Math.round(q.apr * 10) / 10, total_cost: Math.round(q.totalCost),
    consent_id: 'CNS-' + tag, status: 'Submitted', snapshot: E.makeSnapshot(kavM, kavS, kavO, 0) };
  r = await kav.insert('applications', Object.assign({}, row, { id: row.id + '-CHEAT', each_amount: 50 }));
  check(!r.ok, 'database refuses an application with a made-up low repayment');
  r = await kav.insert('applications', Object.assign({}, row, { id: row.id + '-BIG', amount: 500000, requested: 500000 }));
  check(!r.ok, 'database refuses an application above the merchant\'s repayment room');
  r = await kav.insert('applications', row);
  check(r.ok, 'kavita applies to Arvesh for ₹' + q.amount, r.error);
  const app = 'id=eq.' + row.id;

  check((((await rahul.get('applications', app)).data) || []).length === 1, 'rahul (Arvesh) sees the new application');
  check((((await farah.get('applications', app)).data) || []).length === 0, 'farah (Tejora) cannot see it');
  r = await farah.update('applications', app, { status: 'Rejected', reject_reason: 'x' });
  check(!r.ok || (r.data || []).length === 0, 'farah (Tejora) cannot decide on it');
  r = await kav.update('applications', app, { status: 'Approved', approved_amount: q.amount });
  check(!r.ok, 'kavita cannot approve her own application');
  r = await kav.update('applications', app, { amount: 1000 });
  check(!r.ok, 'kavita cannot change the amount after applying');

  r = await rahul.update('applications', app, { status: 'Rejected' });
  check(!r.ok, 'rahul cannot reject without a reason');
  r = await rahul.update('applications', app, { status: 'Documents requested', docs_requested: ['Bank statements, last 6 months'] });
  check(r.ok, 'rahul requests documents', r.error);
  await rahul.insert('application_events', { application_id: row.id, title: 'Documents requested', text: 'Bank statements, last 6 months (live test)', to_merchant: true });
  const seen = (await kav.get('application_events', 'application_id=eq.' + row.id)).data || [];
  check(seen.some(e => e.title === 'Documents requested'), 'kavita sees the document request');
  r = await kav.update('applications', app, { status: 'Documents sent' });
  check(r.ok, 'kavita sends the documents', r.error);

  r = await rahul.update('applications', app, { status: 'Approved (lower amount)', approved_amount: q.amount + 1000 });
  check(!r.ok, 'rahul cannot approve more than was applied for');
  const lower = q.amount - 5000;
  r = await rahul.update('applications', app, { status: 'Approved (lower amount)', approved_amount: lower });
  const after = r.ok && r.data && r.data[0];
  const l = lendersLive.find(z => z.id === 'arvesh');
  const expectEach = Math.round(E.payment(lower, l.ratePct, l.months, 'daily').each);
  check(after && Math.abs(after.approved_each - expectEach) <= 1, 'rahul approves ₹' + lower + '; database works out ₹' + expectEach + ' a day', r.error || (after && after.approved_each));
  r = await rahul.update('applications', app, { status: 'Rejected', reject_reason: 'changed mind' });
  check(!r.ok || (r.data || []).length === 0, 'rahul cannot change a decision once made');

  const kavView = ((await kav.get('applications', app)).data || [])[0];
  check(kavView && kavView.status === 'Approved (lower amount)' && kavView.approved_amount === lower, 'kavita sees "Approved (lower amount)" for ₹' + lower);
  r = await kav.update('applications', app, { status: 'Cancelled in cooling-off' });
  check(r.ok, 'kavita cancels in the cooling-off period (leaves the test application closed)', r.error);

  console.log('\n' + passed + ' passed, ' + failed + ' failed.');
  console.log('Test application ' + row.id + ' stays as "Cancelled in cooling-off". Re-run supabase/seed.sql for clean demo data.');
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.log('STOPPED: ' + e.message); process.exit(1); });
