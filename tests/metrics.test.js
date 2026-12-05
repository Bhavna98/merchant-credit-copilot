/*
 * Tests for the Paytm monitoring figures (js/metrics.js).
 *   npm test
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../js/metrics.js');
const { lenders, merchants } = require('../data/demo.json');
const rawSeed = require('../data/seed.json');
// Turn "hours ago" into real times, as the store does when the demo data is first loaded.
function materialise(s) {
  const base = Date.parse('2026-12-05T12:00:00+05:30');
  const iso = (h) => new Date(base - h * 3600000).toISOString();
  const out = JSON.parse(JSON.stringify(s));
  out.applications.forEach((a) => { a.at = iso(a.ago); if (a.decidedAgo) a.decidedAt = iso(a.decidedAgo); });
  return out;
}
const seed = materialise(rawSeed);

const clone = (o) => JSON.parse(JSON.stringify(o));

test('seed totals: 6 applications, 3 under review, 2 approved (6 h and 30 h), 1 cancelled', () => {
  const m = X.summary(seed, lenders, merchants);
  assert.equal(m.total, 6);
  assert.equal(m.underReview, 3);
  assert.equal(m.approved, 2);
  assert.equal(m.withdrawnOrCancelled, 1);
  assert.equal(m.avgResponseHours, 18, 'average of 6 h (Tarani) and 30 h (Mitavya)');
  assert.equal(m.requestedAmount, 50000 + 70000 + 150000 + 55000 + 40000 + 25000);
  assert.equal(m.approvedAmount, 40000 + 25000);
  assert.equal(m.lenders.find((l) => l.id === 'arvesh').applications, 4);
  assert.equal(m.lenders.find((l) => l.id === 'tarani').avgResponseHours, 6);
  assert.equal(m.lenders.find((l) => l.id === 'mitavya').avgResponseHours, 30);
});

test('decisions feed approvals, approved amount, approval rate and response time', () => {
  const db = clone(seed);
  const k = db.applications.find((a) => a.merchantId === 'kavita');
  Object.assign(k, { status: 'Approved (lower amount)', approvedAmount: 45000, decidedAt: new Date(Date.parse(k.at) + 6 * 3600000).toISOString() }); // 6 h
  const p = db.applications.find((a) => a.merchantId === 'prakash');
  Object.assign(p, { status: 'Rejected', decidedAt: new Date(Date.parse(p.at) + 24 * 3600000).toISOString() }); // 24 h
  const m = X.summary(db, lenders, merchants);
  assert.equal(m.approved, 3); assert.equal(m.approvedLower, 1); assert.equal(m.rejected, 1);
  assert.equal(m.approvedAmount, 45000 + 40000 + 25000);
  assert.equal(m.avgResponseHours, (6 + 24 + 6 + 30) / 4);
  const arvesh = m.lenders.find((l) => l.id === 'arvesh');
  assert.equal(arvesh.approvalRatePct, 50);
  assert.equal(arvesh.avgResponseHours, 15);
});

test('outcomes are grouped by shop type and women-led status, with undeclared kept separate', () => {
  const db = clone(seed);
  db.applications.push({ id: 'APP-X', merchantId: 'own', lenderId: 'tarani', amount: 30000, status: 'Submitted', snapshot: { segment: 'kirana' } });
  const m = X.summary(db, lenders, merchants);
  const seg = Object.fromEntries(m.outcomes.segment.map((g) => [g.group, g.applications]));
  assert.deepEqual(seg, { kirana: 4, pharmacy: 2, wholesale: 1 });
  const w = Object.fromEntries(m.outcomes.womenLed.map((g) => [g.group, g.applications]));
  assert.equal(w['Not declared'], 1);
  assert.equal(w['Women-led'], 3); // Kavita, Sunita, Mousumi
});
