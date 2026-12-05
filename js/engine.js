/*
 * Merchant Credit Copilot - credit engine (synthetic demo, not a credit decision).
 *
 * One file holds every rule, so the website and the tests use the same maths:
 *   1. features()      weekly Paytm sales -> monthly sales, growth, stability, gaps, diversity
 *   2. scoreMerchant() features -> points (out of 100), band A-D, borrowing limit
 *   3. payment(), apr() repayment and all-in yearly cost of a loan
 *   4. buildOffers()   lenders x affordability -> the offers a merchant may see
 *
 * Works in the browser (window.MCCEngine) and in Node (require('./engine.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MCCEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- Rules (also listed in the Sprint 0 doc, section 5) ----------
  var RULES = {
    minWeeksPaytm: 26,          // fewer weeks than this = thin file, needs bank data
    // Affordability caps: ILLUSTRATIVE PILOT ASSUMPTIONS, not validated lending thresholds.
    // Share of average gross Paytm collections that all repayments (existing + new) may take.
    affordabilityByShop: { kirana: 0.12, pharmacy: 0.15, wholesale: 0.08 },
    affordabilityBaseline: 0.15, // the original single rule, kept for comparison (sensitivity test)
    weakWeekShare: 0.15,         // separate resilience test for uneven sales: 15% of a weak week
    unevenCv: 0.20,             // weekly CV above this = uneven sales, weak-week rule applies
    weakWeekQuantile: 0.25,     // a "weak week" = the slowest quarter of weeks
    limitCap: 1000000,          // limits capped at Rs 10 lakh
    limitMultiple: { A: 1.5, B: 1.2, C: 0.75, D: 0 },
    amountStep: 1000            // a lower lender-specific amount is rounded down to Rs 1,000
  };

  // Points tables: [upper bound (exclusive), points]. The last row catches everything above.
  var LEVEL = [[30000, 5], [60000, 12], [100000, 18], [200000, 22], [Infinity, 25]];      // monthly sales, out of 25
  var GROWTH = [[0, 3], [0.05, 6], [0.10, 12], [0.20, 17], [Infinity, 20]];             // half-year growth, out of 20
  var STABILITY = [[0.10, 25], [0.14, 18], [0.20, 10], [Infinity, 3]];                  // weekly CV, out of 25
  var GAPS = [[0.0155, 15], [0.035, 10], [0.06, 6], [Infinity, 2]];                      // share of zero-sales days, out of 15
  // Diversity (out of 15) is ranked within the merchant's segment: top third 15, middle 10, bottom 5.

  function lookup(table, x) {
    for (var i = 0; i < table.length; i++) if (x < table[i][0]) return table[i][1];
    return table[table.length - 1][1];
  }
  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0; }
  function sd(a) {
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return a.length > 1 ? Math.sqrt(s / (a.length - 1)) : 0;
  }
  function quantile(a, q) {
    var b = a.slice().sort(function (x, y) { return x - y; });
    if (!b.length) return 0;
    var pos = (b.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return b[lo] + (b[hi] - b[lo]) * (pos - lo);
  }
  function median(a) { return quantile(a, 0.5); }
  function roundTo(x, step) { return Math.round(x / step) * step; }

  /**
   * weeks: [{ sales, zeroDays, payers }] oldest first (one row per week).
   * Returns the five features the scorecard uses.
   */
  function features(weeks) {
    var sales = weeks.map(function (w) { return Number(w.sales) || 0; });
    var n = sales.length;
    var half = Math.floor(n / 2);
    var first = mean(sales.slice(0, half)), last = mean(sales.slice(n - half));
    var zero = 0;
    weeks.forEach(function (w) { zero += Number(w.zeroDays) || 0; });
    return {
      weeks: n,
      monthly: roundTo(mean(sales) * 52 / 12, 1000),  // rounded to Rs 1,000
      growth: first > 0 ? last / first - 1 : -1,      // later half vs earlier half
      cv: mean(sales) > 0 ? sd(sales) / mean(sales) : 3,
      zeroShare: n ? zero / (n * 7) : 1,
      // bank-statement weeks carry no payer count, so only Paytm weeks are used here
      payers: (function () {
        var p = weeks.filter(function (w) { return w.payers !== null && w.payers !== undefined && w.payers !== ''; })
                     .map(function (w) { return Number(w.payers); });
        return p.length ? median(p) : null;
      })(),
      weakWeek: roundTo(quantile(sales, RULES.weakWeekQuantile), 1000)
    };
  }

  /** cuts = { kirana: [p33, p67], ... } median weekly payers by segment (from the population). */
  function diversityPoints(payers, segment, cuts) {
    var c = cuts && cuts[segment];
    if (!c || payers === null) return 10; // no customer counts: middle score, flagged as assumed
    return payers >= c[1] ? 15 : payers >= c[0] ? 10 : 5;
  }

  function band(score) { return score >= 75 ? 'A' : score >= 60 ? 'B' : score >= 45 ? 'C' : 'D'; }

  /**
   * merchant: { segment, weeks: [...], bankWeeks?: [...] }
   * bankWeeks = older weekly bank deposits, used only for a thin file and only with consent.
   */
  function scoreMerchant(merchant, cuts) {
    var paytmWeeks = merchant.weeks || [];
    if (paytmWeeks.length < RULES.minWeeksPaytm && !(merchant.bankWeeks && merchant.bankWeeks.length)) {
      return { status: 'thin', weeksOnPaytm: paytmWeeks.length, needsWeeks: RULES.minWeeksPaytm };
    }
    var weeks = (merchant.bankWeeks || []).concat(paytmWeeks);
    var f = features(weeks);
    var parts = [
      { key: 'level', name: 'Sales level', pts: lookup(LEVEL, f.monthly), max: 25 },
      { key: 'growth', name: 'Growth', pts: lookup(GROWTH, f.growth), max: 20 },
      { key: 'stability', name: 'Stability', pts: lookup(STABILITY, f.cv), max: 25 },
      { key: 'gaps', name: 'Trading gaps', pts: lookup(GAPS, f.zeroShare), max: 15 },
      { key: 'diversity', name: 'Customer diversity', pts: diversityPoints(f.payers, merchant.segment, cuts), max: 15, assumed: f.payers === null }
    ];
    var score = parts.reduce(function (s, p) { return s + p.pts; }, 0);
    var b = band(score);
    return {
      status: 'scored',
      segment: merchant.segment,
      usedBankData: !!(merchant.bankWeeks && merchant.bankWeeks.length && paytmWeeks.length < RULES.minWeeksPaytm),
      features: f,
      parts: parts,
      score: score,
      band: b,
      limit: Math.min(RULES.limitCap, Math.round(f.monthly * RULES.limitMultiple[b])),
      uneven: f.cv > RULES.unevenCv
    };
  }

  // ---------- Loan maths ----------
  var PERIODS = { daily: 365, weekly: 52 };

  /** Equal repayments on a reducing balance. Returns { each, count }. */
  function payment(amount, ratePct, months, mode) {
    var ppy = PERIODS[mode || 'daily'];
    var n = Math.round(ppy * months / 12 - 1e-9); // 6 months = 182 days
    var i = ratePct / 100 / ppy;
    return { each: amount * i / (1 - Math.pow(1 + i, -n)), count: n };
  }

  /** All-in yearly rate (APR, %): the fee is taken out of the money paid to the merchant. */
  function apr(amount, feePct, each, count, mode) {
    var ppy = PERIODS[mode || 'daily'];
    var received = amount * (1 - feePct / 100);
    var lo = 0, hi = 1;
    for (var k = 0; k < 200; k++) {
      var mid = (lo + hi) / 2;
      var pv = each * (1 - Math.pow(1 + mid, -count)) / mid;
      if (pv > received) lo = mid; else hi = mid;
    }
    return lo * ppy * 100;
  }

  function quote(lender, amount, mode) {
    var p = payment(amount, lender.ratePct, lender.months, mode);
    var fee = amount * lender.feePct / 100;
    var interest = p.each * p.count - amount;
    return {
      lenderId: lender.id, name: lender.name, kind: lender.kind,
      amount: amount, mode: mode, each: p.each, count: p.count,
      fee: fee, interest: interest, totalCost: interest + fee,
      apr: apr(amount, lender.feePct, p.each, p.count, mode),
      ratePct: lender.ratePct, feePct: lender.feePct, months: lender.months
    };
  }

  var BAND_ORDER = { A: 4, B: 3, C: 2, D: 1 };

  /** The affordability share for a shop type (an illustrative pilot assumption). */
  function capFor(segment) {
    var c = RULES.affordabilityByShop[segment];
    return typeof c === 'number' ? c : RULES.affordabilityBaseline;
  }

  /**
   * Repayment room left for a new loan. Two independent checks; the stricter one applies.
   * 1. Average rule: shop-type cap x average gross collections, minus existing repayments.
   * 2. Weak-week rule (uneven sales only): 15% of a weak week's collections, minus existing repayments.
   * capShare overrides the shop-type cap (used to compare against the 15% baseline).
   */
  function room(scored, existingMonthly, capShare) {
    var existing = Number(existingMonthly) || 0;
    var f = scored.features;
    var share = typeof capShare === 'number' ? capShare : capFor(scored.segment);
    var r = {
      share: share,
      dailyCap: share * f.monthly * 12 / 365,
      existingDaily: existing * 12 / 365,
      existingWeekly: existing * 12 / 52,
      weakWeekRule: !!scored.uneven
    };
    r.avgDaily = r.dailyCap - r.existingDaily;          // average rule, per day
    r.daily = r.avgDaily;
    r.weekly = r.avgDaily * 7;
    if (scored.uneven) {
      r.weeklyCap = RULES.weakWeekShare * f.weakWeek;
      r.weakWeekly = r.weeklyCap - r.existingWeekly;      // weak-week rule, per week
      r.weekly = Math.min(r.weekly, r.weakWeekly);
      r.daily = Math.min(r.daily, r.weakWeekly / 7);
      r.binding = r.weakWeekly < r.avgDaily * 7 ? 'weak-week' : 'average';
    } else {
      r.binding = 'average';
    }
    return r;
  }

  function roomFor(mode, r) { return mode === 'weekly' ? r.weekly : r.daily; }
  function fits(q, r) { return q.each <= roomFor(q.mode, r) + 1e-9; }

  /**
   * Offers for one merchant.
   * opts: { need, existingMonthly, mode: 'daily' | 'weekly', capShare? }
   * For each eligible lender (band, repayment rhythm):
   *   target = the smallest of: amount asked, borrowing limit, lender maximum.
   *   If the repayment on the target fits the room, offer it.
   *   Otherwise offer the largest amount (Rs 1,000 steps) whose repayment, on that lender's own
   *   terms, fits: a "lower lender-specific offer", never an approval of the original request.
   *   If that is below the lender's minimum, leave the lender out and say why.
   * Offers are sorted by APR; none is pre-selected.
   */
  function buildOffers(scored, lenders, opts) {
    var mode = opts.mode || 'daily';
    var asked = Number(opts.need) || 0;
    var r = room(scored, opts.existingMonthly, opts.capShare);
    var result = { asked: asked, limit: scored.limit, room: r, mode: mode, offers: [], excluded: [] };
    if (scored.status !== 'scored' || scored.limit <= 0) { result.safeAmount = 0; return result; }
    var target = Math.min(asked, scored.limit);
    var per = mode === 'weekly' ? ' a week' : ' a day';
    var money = function (n) { return 'Rs ' + Math.round(n).toLocaleString('en-IN'); };

    lenders.forEach(function (l) {
      if (BAND_ORDER[scored.band] < BAND_ORDER[l.minBand]) { result.excluded.push({ name: l.name, code: 'band', band: l.minBand, reason: 'Lends to band ' + l.minBand + ' and above' }); return; }
      if (l.modes.indexOf(mode) < 0) { result.excluded.push({ name: l.name, code: 'mode', modes: l.modes, reason: 'Offers ' + l.modes.join(' or ') + ' repayment only' }); return; }
      var want = Math.min(target, l.maxAmount);
      if (want < l.minAmount) { result.excluded.push({ name: l.name, code: 'min', min: l.minAmount, reason: 'Loans start at ' + money(l.minAmount) }); return; }
      var q = quote(l, want, mode);
      if (fits(q, r)) { q.requested = want; q.lowered = false; result.offers.push(q); return; }
      // Repayment is proportional to the amount, so the largest affordable amount is room / (repayment per rupee).
      var perRupee = q.each / want;
      var best = Math.floor(roomFor(mode, r) / perRupee / RULES.amountStep) * RULES.amountStep;
      if (best >= l.minAmount && best > 0) {
        var lower = quote(l, best, mode);
        lower.requested = want; lower.lowered = true;
        result.offers.push(lower);
      } else {
        result.excluded.push({ name: l.name, code: 'room', min: l.minAmount, room: Math.max(0, roomFor(mode, r)), mode: mode, reason: 'Even its smallest loan (' + money(l.minAmount) + ') needs more than your room of ' + money(Math.max(0, roomFor(mode, r))) + per, quote: q });
      }
    });
    result.offers.sort(function (a, b) { return a.apr - b.apr; });
    result.safeAmount = result.offers.reduce(function (m, q) { return Math.max(m, q.amount); }, 0);
    var anyLowered = result.offers.some(function (q) { return q.lowered; });
    result.reducedBy = asked > scored.limit ? 'limit' : anyLowered ? (r.existingDaily > 0 ? 'existing-loans' : (r.binding === 'weak-week' ? 'weak-week' : 'affordability')) : null;
    return result;
  }

  /**
   * Check an amount a lender wants to approve (the applied amount or a lower one).
   * Returns { ok, quote, problems[] }. Used by the lender console before it records a decision.
   * Rules: positive, not above the amount applied for, within the lender's min/max,
   * and the repayment on the lender's own terms still fits the merchant's room.
   */
  function checkApprovalAmount(scored, lender, amount, opts) {
    var mode = opts.mode || 'daily';
    var problems = [];
    var a = Number(amount);
    if (!(a > 0)) return { ok: false, problems: ['Enter an amount above zero.'] };
    if (opts.applied && a > opts.applied) problems.push('Above the amount applied for (Rs ' + Math.round(opts.applied).toLocaleString('en-IN') + '). Approve the same or a lower amount.');
    if (a < lender.minAmount) problems.push('Below ' + lender.name + "'s minimum of Rs " + lender.minAmount.toLocaleString('en-IN') + '.');
    if (a > lender.maxAmount) problems.push('Above ' + lender.name + "'s maximum of Rs " + lender.maxAmount.toLocaleString('en-IN') + '.');
    if (lender.modes.indexOf(mode) < 0) problems.push(lender.name + ' does not offer ' + mode + ' repayment.');
    var q = quote(lender, a, mode);
    var r = room(scored, opts.existingMonthly, opts.capShare);
    if (!fits(q, r)) problems.push('Repayment of Rs ' + Math.round(q.each).toLocaleString('en-IN') + (mode === 'weekly' ? ' a week' : ' a day') + ' is over the merchant\'s room of Rs ' + Math.round(roomFor(mode, r)).toLocaleString('en-IN') + '.');
    return { ok: problems.length === 0, quote: q, room: r, problems: problems };
  }

  /**
   * What the lender sees for an application: score, features and repayment room at the moment of applying.
   * One function, used by the data build and by the merchant app, so both store the same shape.
   */
  function makeSnapshot(m, scored, offersResult, existingMonthly) {
    var r = offersResult.room;
    var existing = Number(existingMonthly) || 0;
    return {
      who: m.owner, shop: m.shop, segment: scored.segment, area: m.area, years: m.years, registration: m.registration,
      bureau: m.bureau, ownData: m.id === 'own',
      score: scored.score, band: scored.band, parts: scored.parts.map(function (p) { return [p.name, p.pts, p.max]; }),
      monthly: scored.features.monthly, weeks: scored.features.weeks, zeroShare: scored.features.zeroShare,
      weakWeek: scored.features.weakWeek, uneven: !!scored.uneven, usedBankData: !!scored.usedBankData,
      existingMonthly: existing,
      loans: existing ? 'Rs ' + Math.round(existing).toLocaleString('en-IN') + ' a month' + (m.existingLoan && m.existingLoan.what ? ' (' + m.existingLoan.what.toLowerCase() + ')' : '') : 'None declared',
      room: { share: r.share, daily: Math.round(r.daily), weekly: Math.round(r.weekly), binding: r.binding }
    };
  }

  /** A minimal "scored" object rebuilt from a snapshot, enough for room() and checkApprovalAmount(). */
  function scoredFromSnapshot(sn) {
    return { status: 'scored', segment: sn.segment, uneven: sn.uneven, features: { monthly: sn.monthly, weakWeek: sn.weakWeek } };
  }

  return {
    RULES: RULES, features: features, scoreMerchant: scoreMerchant, band: band,
    payment: payment, apr: apr, quote: quote, room: room, capFor: capFor, buildOffers: buildOffers, checkApprovalAmount: checkApprovalAmount, makeSnapshot: makeSnapshot, scoredFromSnapshot: scoredFromSnapshot,
    _util: { mean: mean, sd: sd, quantile: quantile, median: median }
  };
});
