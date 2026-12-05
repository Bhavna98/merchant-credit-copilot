/*
 * Monitoring figures for the Paytm admin dashboard, worked out from the stored applications.
 * Pure functions (no screen code), so tests can check them. Read-only: nothing here changes a decision.
 * Works in the browser (window.MCCMetrics) and in Node (require('./metrics.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MCCMetrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var APPROVED = ['Approved', 'Approved (lower amount)'];
  var OPEN = ['Submitted', 'Documents requested', 'Documents sent'];

  function hours(a, b) { var x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : (y - x) / 3600000; }
  function avg(list) { return list.length ? list.reduce(function (s, v) { return s + v; }, 0) / list.length : null; }

  /**
   * db: { applications, consents, audit }; lenders: [...]; merchants: [{ id, segment, womenLed }]
   * Women-led status is read here only to report aggregated outcomes. It is never passed to the engine.
   */
  function summary(db, lenders, merchants) {
    var apps = db.applications || [];
    var byStatus = {};
    apps.forEach(function (a) { byStatus[a.status] = (byStatus[a.status] || 0) + 1; });
    var count = function (list) { return apps.filter(function (a) { return list.indexOf(a.status) >= 0; }).length; };
    var approvedApps = apps.filter(function (a) { return APPROVED.indexOf(a.status) >= 0; });
    var decided = apps.filter(function (a) { return a.decidedAt && (APPROVED.indexOf(a.status) >= 0 || a.status === 'Rejected'); });

    var lenderRows = lenders.map(function (l) {
      var mine = apps.filter(function (a) { return a.lenderId === l.id; });
      var dec = mine.filter(function (a) { return a.decidedAt && (APPROVED.indexOf(a.status) >= 0 || a.status === 'Rejected'); });
      var appr = mine.filter(function (a) { return APPROVED.indexOf(a.status) >= 0; }).length;
      var rt = dec.map(function (a) { return hours(a.at, a.decidedAt); }).filter(function (h) { return h !== null && h >= 0; });
      return {
        id: l.id, name: l.name, applications: mine.length,
        underReview: mine.filter(function (a) { return OPEN.indexOf(a.status) >= 0; }).length,
        docsRequested: mine.filter(function (a) { return a.status === 'Documents requested'; }).length,
        approved: appr, rejected: mine.filter(function (a) { return a.status === 'Rejected'; }).length,
        approvalRatePct: dec.length ? Math.round(100 * appr / dec.length) : null,
        avgResponseHours: avg(rt)
      };
    });

    var merchantOf = {};
    (merchants || []).forEach(function (m) { merchantOf[m.id] = m; });
    function outcome(groupOf) {
      var g = {};
      apps.forEach(function (a) {
        var key = groupOf(a);
        if (!key) return;
        g[key] = g[key] || { group: key, applications: 0, decided: 0, approved: 0 };
        g[key].applications++;
        if (APPROVED.indexOf(a.status) >= 0 || a.status === 'Rejected') g[key].decided++;
        if (APPROVED.indexOf(a.status) >= 0) g[key].approved++;
      });
      return Object.keys(g).sort().map(function (k) { var r = g[k]; r.approvalRatePct = r.decided ? Math.round(100 * r.approved / r.decided) : null; return r; });
    }
    var segOf = function (a) { return (a.snapshot && a.snapshot.segment) || (merchantOf[a.merchantId] && merchantOf[a.merchantId].segment) || null; };
    var womenOf = function (a) {
      var m = merchantOf[a.merchantId];
      if (!m || typeof m.womenLed !== 'boolean') return 'Not declared';
      return m.womenLed ? 'Women-led' : 'Others';
    };

    return {
      total: apps.length,
      underReview: count(OPEN),
      docsRequested: byStatus['Documents requested'] || 0,
      approved: approvedApps.length,
      approvedLower: byStatus['Approved (lower amount)'] || 0,
      rejected: byStatus.Rejected || 0,
      withdrawnOrCancelled: (byStatus['Withdrawn by merchant'] || 0) + (byStatus['Cancelled in cooling-off'] || 0),
      byStatus: byStatus,
      requestedAmount: apps.reduce(function (s, a) { return s + (a.amount || 0); }, 0),
      approvedAmount: approvedApps.reduce(function (s, a) { return s + (a.approvedAmount || a.amount || 0); }, 0),
      avgResponseHours: avg(decided.map(function (a) { return hours(a.at, a.decidedAt); }).filter(function (h) { return h !== null && h >= 0; })),
      lenders: lenderRows,
      consents: { total: (db.consents || []).length, withdrawn: (db.consents || []).filter(function (c) { return c.withdrawnAt; }).length },
      outcomes: { segment: outcome(segOf), womenLed: outcome(womenOf) }
    };
  }

  return { summary: summary, APPROVED: APPROVED, OPEN: OPEN };
});
