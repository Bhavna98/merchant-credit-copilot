/*
 * Tests: the engine must reproduce every number shown on the clickable wireframes.
 *   npm test
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const { lenders, cuts, merchants } = require('../data/demo.json');

const M = Object.fromEntries(merchants.map((m) => [m.id, m]));
const L = Object.fromEntries(lenders.map((l) => [l.id, l]));
const score = (id) => E.scoreMerchant(M[id], cuts);
const pts = (s) => s.parts.map((p) => p.pts);
const r = Math.round;
const offersFor = (id, mode, need, capShare) => {
  const m = M[id];
  return E.buildOffers(score(id), lenders, { need: need || m.need, existingMonthly: m.existingLoan ? m.existingLoan.monthly : 0, mode: mode || 'daily', capShare });
};
const BASE = 0.15; // the original single rule, kept as the comparison baseline
const byName = (o) => Object.fromEntries(o.offers.map((q) => [q.lenderId, q]));

test('loan maths: repayments, total cost and APR match the wireframes', () => {
  const cases = [
    // [lender, amount, mode, each, total cost, APR]
    ['tarani', 40000, 'daily', 119, 3694, 18.1],
    ['arvesh', 40000, 'daily', 157, 3689, 24.1],
    ['tejora', 40000, 'daily', 230, 3032, 30.4],
    ['mitavya', 40000, 'daily', 233, 3254, 32.3],
    ['arvesh', 50000, 'daily', 197, 4611, 24.1],
    ['arvesh', 150000, 'daily', 590, 13833, 24.1],
    ['arvesh', 150000, 'weekly', 4149, 14069, 24.1],
    ['navyug', 150000, 'weekly', 3220, 20420, 26.1],
    ['tejora', 50000, 'daily', 287, 3790, 30.4],
    ['mitavya', 150000, 'daily', 875, 12204, 32.3],
    ['mitavya', 25000, 'daily', 146, 2034, 32.3]
  ];
  cases.forEach(([id, amount, mode, each, cost, apr]) => {
    const q = E.quote(L[id], amount, mode);
    assert.equal(r(q.each), each, id + ' ' + amount + ' repayment');
    assert.equal(r(q.totalCost), cost, id + ' ' + amount + ' total cost');
    assert.equal(Math.round(q.apr * 10) / 10, apr, id + ' ' + amount + ' APR');
  });
});

test('shop-type caps are the agreed illustrative assumptions', () => {
  assert.deepEqual(E.RULES.affordabilityByShop, { kirana: 0.12, pharmacy: 0.15, wholesale: 0.08 });
  assert.equal(E.RULES.weakWeekShare, 0.15);
  assert.equal(E.RULES.affordabilityBaseline, 0.15);
});

test('Sunita: 78, band A, limit Rs 1,20,000, four offers for Rs 40,000', () => {
  const s = score('sunita');
  assert.deepEqual(pts(s), [18, 12, 18, 15, 15]);
  assert.equal(s.score, 78); assert.equal(s.band, 'A'); assert.equal(s.limit, 120000);
  const o = offersFor('sunita');
  assert.equal(o.safeAmount, 40000);
  assert.equal(r(o.room.daily), 316, 'kirana cap 12%');
  assert.equal(r(offersFor('sunita', 'daily', null, BASE).room.daily), 395, '15% baseline');
  assert.ok(o.offers.every((q) => !q.lowered), 'no offer lowered at 12%');
  assert.deepEqual(o.offers.map((q) => q.lenderId), ['tarani', 'arvesh', 'tejora', 'mitavya'], 'sorted by APR');
  assert.ok(o.excluded.some((x) => x.name === 'Navyug Small Finance Bank'), 'Navyug excluded (weekly only / starts at Rs 1 lakh)');
});

test('Imran: 67, band B, Rs 60,000 asked; existing loan lowers every offer, Arvesh to Rs 50,000', () => {
  const s = score('imran');
  assert.deepEqual(pts(s), [12, 17, 18, 10, 10]);
  assert.equal(s.score, 67); assert.equal(s.band, 'B'); assert.equal(s.limit, 60000);
  const o = offersFor('imran');
  assert.equal(r(o.room.dailyCap), 247);
  assert.equal(r(o.room.existingDaily), 49);
  assert.equal(r(o.room.daily), 197);
  assert.equal(o.safeAmount, 50000);
  assert.equal(o.reducedBy, 'existing-loans');
  const b = byName(o);
  assert.deepEqual(o.offers.map((q) => q.lenderId), ['arvesh', 'tejora', 'mitavya'], 'sorted by APR');
  assert.equal(b.arvesh.amount, 50000); assert.equal(r(b.arvesh.each), 197); assert.equal(b.arvesh.lowered, true);
  assert.equal(b.tejora.amount, 34000); assert.equal(b.tejora.lowered, true);
  assert.equal(b.mitavya.amount, 33000); assert.equal(b.mitavya.lowered, true);
  assert.ok(o.excluded.some((x) => x.name === 'Tarani Bank' && /band A/.test(x.reason)));
});

test('Imran without his existing loan would get Rs 60,000 from Arvesh', () => {
  const o = E.buildOffers(score('imran'), lenders, { need: 60000, existingMonthly: 0, mode: 'daily' });
  assert.equal(o.safeAmount, 60000);
  assert.equal(r(byName(o).arvesh.each), 236);
});

test('Mousumi: thin file without bank data; 54, band C, Mitavya Rs 25,000 with it', () => {
  const thin = E.scoreMerchant({ segment: 'kirana', weeks: M.mousumi.weeks }, cuts);
  assert.equal(thin.status, 'thin');
  assert.equal(thin.weeksOnPaytm, 17);
  const s = score('mousumi');
  assert.equal(s.usedBankData, true);
  assert.deepEqual(pts(s), [12, 12, 10, 10, 10]);
  assert.equal(s.score, 54); assert.equal(s.band, 'C'); assert.equal(s.limit, 33750);
  const o = offersFor('mousumi');
  assert.deepEqual(o.offers.map((q) => q.lenderId), ['mitavya']);
  assert.equal(r(o.offers[0].each), 146);
  assert.equal(r(o.offers[0].totalCost), 2034);
});

test('Dinesh: 65, band B, uneven sales, weak week Rs 45,000, daily and weekly offers', () => {
  const s = score('dinesh');
  assert.deepEqual(pts(s), [25, 12, 3, 10, 15]);
  assert.equal(s.score, 65); assert.equal(s.band, 'B'); assert.equal(s.limit, 420000);
  assert.equal(s.uneven, true);
  assert.equal(s.features.weakWeek, 45000);
  const base = offersFor('dinesh', 'daily', null, BASE);
  assert.equal(r(base.room.weakWeekly), 6750, 'weak-week rule: 15% of Rs 45,000');
  assert.equal(base.room.binding, 'weak-week', 'at 15% the weak-week rule is the stricter one');
  const daily = offersFor('dinesh', 'daily');
  assert.equal(r(daily.room.weakWeekly), 6750, 'weak-week rule stays at 15%, separate from the shop cap');
  assert.equal(r(daily.room.avgDaily), 921, 'wholesale cap 8%');
  assert.equal(daily.room.binding, 'average', 'at 8% the average rule is the stricter one');
  assert.equal(r(daily.room.weekly), 6444);
  const d = byName(daily);
  assert.deepEqual(Object.keys(d).sort(), ['arvesh', 'mitavya', 'tejora']);
  assert.equal(r(d.arvesh.each), 590);
  assert.equal(d.tejora.amount, 50000); assert.equal(r(d.tejora.each), 287);
  assert.equal(r(d.mitavya.each), 875);
  assert.ok(daily.excluded.some((x) => x.name === 'Tarani Bank'));
  const weekly = byName(offersFor('dinesh', 'weekly'));
  assert.deepEqual(Object.keys(weekly).sort(), ['arvesh', 'navyug']);
  assert.equal(r(weekly.arvesh.each), 4149);
  assert.equal(r(weekly.navyug.each), 3220);
});

test('Prakash: the 12% kirana cap lowers Arvesh from Rs 75,000 (baseline) to Rs 70,000', () => {
  const base = byName(offersFor('prakash', 'daily', null, BASE));
  assert.equal(base.arvesh.amount, 75000); assert.equal(r(base.arvesh.each), 295);
  const now = byName(offersFor('prakash'));
  assert.equal(now.arvesh.amount, 70000); assert.equal(r(now.arvesh.each), 275); assert.equal(now.arvesh.lowered, true);
});

test('Kavita: new to credit (no bureau record) but 52 weeks on Paytm; Arvesh Rs 55,000 at Rs 216', () => {
  assert.equal(M.kavita.weeks.length, 52);
  const o = byName(offersFor('kavita'));
  assert.equal(o.arvesh.amount, 55000); assert.equal(r(o.arvesh.each), 216); assert.equal(o.arvesh.lowered, false);
});

test('lower lender-specific offers respect every safeguard', () => {
  merchants.forEach((m) => {
    ['daily', 'weekly'].forEach((mode) => {
      [undefined, BASE].forEach((cap) => {
        const o = offersFor(m.id, mode, null, cap);
        o.offers.forEach((q) => {
          const l = L[q.lenderId];
          assert.ok(q.amount <= Math.min(m.need, score(m.id).limit), m.id + ' ' + q.lenderId + ' not above the ask or limit');
          assert.ok(q.amount <= l.maxAmount && q.amount >= l.minAmount, m.id + ' ' + q.lenderId + ' within lender min/max');
          assert.ok(q.each <= (mode === 'weekly' ? o.room.weekly : o.room.daily) + 1e-9, m.id + ' ' + q.lenderId + ' fits the room');
          if (q.lowered) assert.ok(q.amount < q.requested && q.amount % 1000 === 0, m.id + ' ' + q.lenderId + ' lowered in Rs 1,000 steps');
        });
      });
    });
  });
});

test('sensitivity: only Prakash changes between the 15% baseline and the shop-type caps', () => {
  const changed = [];
  merchants.forEach((m) => {
    // the app offers weekly repayment only to merchants with uneven sales (Dinesh)
    (score(m.id).uneven ? ['daily', 'weekly'] : ['daily']).forEach((mode) => {
      const key = (o) => o.offers.map((q) => q.lenderId + ':' + q.amount).join();
      if (key(offersFor(m.id, mode, null, BASE)) !== key(offersFor(m.id, mode))) changed.push(m.id + ' ' + mode);
    });
  });
  assert.deepEqual(changed, ['prakash daily']);
});

test('Lender queue merchants: Prakash 73 and Kavita 62', () => {
  assert.deepEqual(pts(score('prakash')), [18, 12, 18, 10, 15]);
  assert.deepEqual(pts(score('kavita')), [18, 6, 18, 10, 10]);
});

test('affordability rule never shows an offer over 15% of sales, existing loans included', () => {
  merchants.forEach((m) => {
    ['daily', 'weekly'].forEach((mode) => {
      const o = offersFor(m.id, mode);
      o.offers.forEach((q) => {
        if (mode === 'daily') assert.ok(q.each <= o.room.daily + 1e-9, m.id + ' ' + q.lenderId);
        else assert.ok(q.each <= o.room.weekly + 1e-9, m.id + ' ' + q.lenderId);
      });
    });
  });
});

// ---------- Milestone 2 ----------
const seed = require('../data/seed.json');
const population = require('../data/population.json');

test('seeded applications are generated by the engine and match what the merchant app would offer', () => {
  assert.equal(seed.applications.length, 6);
  seed.applications.forEach((a) => {
    const o = offersFor(a.merchantId, a.mode);
    const q = byName(o)[a.lenderId];
    assert.ok(q, a.id + ': lender still offers');
    assert.equal(a.amount, q.amount, a.id + ' amount');
    assert.equal(a.each, r(q.each), a.id + ' repayment');
    assert.equal(a.apr, Math.round(q.apr * 10) / 10, a.id + ' APR');
    assert.equal(a.lowered, q.lowered, a.id + ' lower-offer flag');
    assert.ok(a.snapshot && a.snapshot.score === score(a.merchantId).score, a.id + ' score snapshot');
  });
  const prakash = seed.applications.find((a) => a.merchantId === 'prakash');
  assert.equal(prakash.amount, 70000); assert.equal(prakash.each, 275);
});

test('every seeded application has a matching consent, logged before the application', () => {
  seed.applications.forEach((a) => {
    const c = seed.consents.find((x) => x.id === a.consentId);
    assert.ok(c, a.id + ' consent'); assert.ok(c.ago > a.ago, a.id + ' consent first');
  });
});

test('lender approval check: same or lower amount that still fits is allowed; anything else is refused with reasons', () => {
  const s = score('prakash');
  const ok = E.checkApprovalAmount(s, L.arvesh, 60000, { mode: 'daily', applied: 70000 });
  assert.equal(ok.ok, true);
  assert.ok(ok.quote.each < 275);
  const tooMuch = E.checkApprovalAmount(s, L.arvesh, 80000, { mode: 'daily', applied: 70000 });
  assert.equal(tooMuch.ok, false);
  assert.ok(tooMuch.problems.some((p) => /Above the amount applied for/.test(p)));
  assert.ok(tooMuch.problems.some((p) => /over the merchant's room/.test(p)));
  const tiny = E.checkApprovalAmount(s, L.arvesh, 5000, { mode: 'daily', applied: 70000 });
  assert.ok(tiny.problems.some((p) => /minimum/.test(p)));
  const imranKeepsLoan = E.checkApprovalAmount(score('imran'), L.arvesh, 50000, { mode: 'daily', applied: 50000, existingMonthly: 1500 });
  assert.equal(imranKeepsLoan.ok, true, 'existing loan still counted');
  const dineshWeekly = E.checkApprovalAmount(score('dinesh'), L.navyug, 150000, { mode: 'weekly', applied: 150000 });
  assert.equal(dineshWeekly.ok, true);
  const navyugDaily = E.checkApprovalAmount(score('dinesh'), L.navyug, 150000, { mode: 'daily', applied: 150000 });
  assert.ok(navyugDaily.problems.some((p) => /does not offer daily/.test(p)));
});

test('fairness monitoring includes thin files, and women-led status is not a scoring input', () => {
  assert.ok(population.fairness.history);
  assert.equal(population.fairness.history.rows[1].eligiblePct, 0);
  assert.equal(population.fairness.history.rows[1].n, population.thinFile);
  // Scoring a merchant with and without the women-led field gives the same result.
  const m = Object.assign({}, M.sunita);
  const a = E.scoreMerchant(m, cuts).score;
  const b = E.scoreMerchant(Object.assign({}, m, { womenLed: !m.womenLed }), cuts).score;
  assert.equal(a, b);
});
