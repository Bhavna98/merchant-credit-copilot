/*
 * Tests the store's Supabase mode with a stand-in client (no network): sign-in, loading,
 * converting database rows, write order, and showing a refused change as an error.
 *   npm test
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const seed = require('../data/seed.json');

function fakeSupabase(opts) {
  const calls = [];
  const iso = (h) => new Date(Date.now() - h * 3600000).toISOString();
  const tables = {
    profiles: [{ user_id: 'u1', email: 'rahul.arvesh@example.com', role: 'lender', lender_id: 'arvesh', display_name: 'Rahul Mehta' }],
    applications: seed.applications.filter((a) => a.lenderId === 'arvesh').map((a) => ({
      id: a.id, merchant_id: a.merchantId, lender_id: a.lenderId, lender: a.lender, amount: a.amount, requested: a.requested, lowered: a.lowered,
      mode: a.mode, each_amount: a.each, repayment: a.repayment, apr: String(a.apr), total_cost: a.totalCost, consent_id: a.consentId,
      status: a.status, at: iso(a.ago), decided_at: null, snapshot: a.snapshot })),
    application_events: [{ application_id: 'APP-1001', at: iso(45), title: 'Cancelled by you in cooling-off', text: 'No fee or penalty', by_user: 'imran', by_name: null, to_merchant: true }],
    consents: [], audit_log: [], merchants: [], weekly_sales: [], merchant_declarations: [],
    lenders: [{ id: 'arvesh', name: 'Arvesh Finance', kind: 'NBFC', min_band: 'B', min_amount: 10000, max_amount: 500000, rate_pct: '20', fee_pct: '1.5', months: 9, modes: ['daily', 'weekly'], grievance: 'g' }]
  };
  function query(table) {
    const q = { _t: table, _op: 'select' };
    const result = () => {
      if (q._op === 'select') return { data: tables[table], error: null };
      if (q._op === 'update' && opts && opts.refuseUpdates) return { data: [], error: null }; // RLS hides the row: nothing updated
      return { data: [{ id: 'x' }], error: null };
    };
    const thenable = (extra) => Object.assign(q, extra, { then: (res, rej) => Promise.resolve(result()).then(res, rej) });
    q.select = () => thenable({});
    q.order = () => thenable({});
    q.eq = () => thenable({});
    q.maybeSingle = () => Promise.resolve({ data: tables.profiles[0], error: null });
    q.insert = (row) => { calls.push(['insert', table, row]); q._op = 'insert'; return thenable({}); };
    q.update = (row) => { calls.push(['update', table, row]); q._op = 'update'; return thenable({}); };
    return q;
  }
  const client = {
    from: query,
    auth: {
      signInWithPassword: ({ email, password }) => Promise.resolve(password === 'right' ? { data: {}, error: null } : { data: {}, error: new Error('Invalid login credentials') }),
      getUser: () => Promise.resolve({ data: { user: { id: 'u1', email: 'rahul.arvesh@example.com' } } }),
      getSession: () => Promise.resolve({ data: { session: null } }),
      signOut: () => Promise.resolve({})
    }
  };
  return { createClient: () => client, calls };
}

function storeWith(fake) {
  const window = { MCC_DATA: { seed, lenders: [] }, MCC_CONFIG: { supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' }, supabase: fake };
  const ctx = { window, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, Math, Date, JSON, Promise };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), ctx);
  return window;
}

test('Supabase mode turns on when the URL and anon key are set', () => {
  const w = storeWith(fakeSupabase());
  assert.equal(w.MCCStore.mode(), 'supabase');
});

test('wrong password is reported; right password loads only what the database returns', async () => {
  const w = storeWith(fakeSupabase());
  await assert.rejects(w.MCCStore.signIn('rahul.arvesh@example.com', 'wrong'), /Invalid login/);
  const p = await w.MCCStore.signIn('rahul.arvesh@example.com', 'right');
  assert.equal(p.role, 'lender');
  const apps = w.MCCStore.all().applications;
  assert.equal(apps.length, 4);
  const imran = apps.find((a) => a.id === 'APP-1001');
  assert.equal(imran.each, 197); assert.equal(imran.apr, 24.1, 'numeric text converted');
  assert.equal(imran.history.length, 1);
  assert.equal(w.MCC_DATA.lenders[0].feePct, 1.5, 'lender terms come from the database');
});

test('a decision is saved as a field update followed by a history entry, in that order', async () => {
  const fake = fakeSupabase();
  const w = storeWith(fake);
  await w.MCCStore.signIn('rahul.arvesh@example.com', 'right');
  w.MCCStore.act('APP-1004', { status: 'Approved (lower amount)', approvedAmount: 45000, approvedEach: 177, decidedBy: 'Rahul Mehta', decidedAt: new Date().toISOString() },
    { title: 'Approved a lower amount', text: 'x', by: 'rahul', byName: 'Rahul Mehta, Arvesh Finance', toMerchant: true });
  await w.MCCStore.whenSaved();
  const writes = fake.calls.map((c) => c[0] + ' ' + c[1]);
  assert.deepEqual(writes, ['update applications', 'insert application_events']);
  assert.deepEqual(Object.keys(fake.calls[0][2]).sort(), ['approved_amount', 'approved_each', 'decided_at', 'decided_by', 'status']);
  assert.equal(fake.calls[1][2].to_merchant, true);
});

test('a change the database refuses (row not updated) is reported as an error', async () => {
  const fake = fakeSupabase({ refuseUpdates: true });
  const w = storeWith(fake);
  const errors = [];
  w.MCCStore.on('error', (e) => errors.push(e));
  await w.MCCStore.signIn('rahul.arvesh@example.com', 'right');
  w.MCCStore.act('APP-1002', { status: 'Rejected', rejectReason: 'x' }, null);
  await w.MCCStore.whenSaved();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /did not accept/);
});

test('signing out clears the copy of the data', async () => {
  const w = storeWith(fakeSupabase());
  await w.MCCStore.signIn('rahul.arvesh@example.com', 'right');
  await w.MCCStore.signOut();
  assert.equal(w.MCCStore.all().applications.length, 0);
  assert.equal(w.MCCStore.me(), null);
});
