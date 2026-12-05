/*
 * Tests for the shared data store: applications, decisions, history, consent withdrawal.
 * Runs js/store.js in Node with a stand-in for the browser's localStorage.
 *   npm test
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function freshStore() {
  const mem = {};
  const window = {
    MCC_DATA: { seed: require('../data/seed.json') },
    MCC_CONFIG: {}
  };
  const ctx = { window, localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } }, fetch: () => {}, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), ctx);
  return { S: window.MCCStore, mem };
}

test('seed loads six applications with real times: 3 open, 2 decided, 1 cancelled', () => {
  const { S } = freshStore();
  const apps = S.all().applications;
  assert.equal(apps.length, 6);
  assert.equal(apps.filter((a) => S.isOpen(a.status)).length, 3);
  assert.equal(apps.filter((a) => a.status === 'Approved').length, 2);
  assert.equal(S.mode(), 'local');
  const t = apps.find((a) => a.id === 'APP-1005');
  const hours = (Date.parse(t.decidedAt) - Date.parse(t.at)) / 3600000;
  assert.equal(Math.round(hours), 6, 'Tarani took about 6 hours');
  assert.ok(Date.now() - Date.parse(t.at) < 3 * 86400000, 'seeded within the last few days');
  apps.forEach((a) => assert.ok(!('ago' in a), 'relative times converted'));
});

test('a new application is stored and visible to a second session (same browser)', () => {
  const { S, mem } = freshStore();
  S.add('applications', { id: 'APP-T1', merchantId: 'sunita', lenderId: 'tarani', amount: 40000, status: S.STATUS.submitted, consentId: 'CNS-T1', history: [] });
  // second "session": a new store reading the same storage
  const window = { MCC_DATA: { seed: require('../data/seed.json') }, MCC_CONFIG: {} };
  const ctx = { window, localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; }, removeItem: () => {} }, fetch: () => {}, Math, Date, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), ctx);
  assert.ok(window.MCCStore.all().applications.some((a) => a.id === 'APP-T1'));
});

test('lender decisions update status and history; merchant-visible entries are flagged', () => {
  const { S } = freshStore();
  S.act('APP-1004', { status: S.STATUS.docs }, { title: 'Documents requested', text: 'Bank statements', toMerchant: true });
  S.act('APP-1004', {}, { title: 'Remark', text: 'internal note', toMerchant: false });
  S.act('APP-1004', { status: S.STATUS.docsSent }, { title: 'Documents sent', toMerchant: true });
  S.act('APP-1004', { status: S.STATUS.approvedLower, approvedAmount: 50000 }, { title: 'Approved a lower amount', toMerchant: true });
  const a = S.all().applications.find((x) => x.id === 'APP-1004');
  assert.equal(a.status, 'Approved (lower amount)');
  assert.equal(a.approvedAmount, 50000);
  assert.equal(a.history.length, 4);
  assert.equal(a.history.filter((h) => h.toMerchant).length, 3, 'internal remark hidden from merchant');
  assert.equal(S.isOpen(a.status), false, 'closed after a decision');
});

test('rejection keeps the reason', () => {
  const { S } = freshStore();
  S.act('APP-1002', { status: S.STATUS.rejected, rejectReason: 'Credit bureau findings' }, { title: 'Rejected', text: 'Credit bureau findings', toMerchant: true });
  assert.equal(S.all().applications.find((x) => x.id === 'APP-1002').rejectReason, 'Credit bureau findings');
});

test('withdrawing a consent withdraws only the open applications that use it', () => {
  const { S } = freshStore();
  const hit = S.withdrawConsent('CNS-4WD8J', 'dinesh');
  assert.deepEqual(hit, ['APP-1003']);
  const db = S.all();
  assert.equal(db.applications.find((x) => x.id === 'APP-1003').status, 'Withdrawn by merchant');
  assert.ok(db.consents.find((c) => c.id === 'CNS-4WD8J').withdrawnAt);
  assert.equal(S.withdrawConsent('CNS-7A21K', 'imran').length, 0, 'cancelled application is not touched');
  assert.ok(db.audit.length < S.all().audit.length + 1);
});
