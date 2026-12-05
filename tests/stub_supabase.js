/*
 * TEST ONLY: an in-memory stand-in for the Supabase browser client, used by tests/e2e_supabase.py
 * to check the website's Supabase screens without a real project. It imitates sign-in and the
 * most important Row Level Security rules (who can read which applications).
 * The "database" is shared between tabs through localStorage; each tab has its own sign-in (sessionStorage).
 */
(function () {
  var DB_KEY = 'stub_supabase_db', SES_KEY = 'stub_supabase_session';
  function iso(h) { return new Date(Date.now() - h * 3600000).toISOString(); }
  function fresh() {
    var D = window.MCC_DATA, s = D.seed;
    var db = {
      profiles: D.accounts.map(function (a, i) { return { user_id: 'u' + i, email: a.email, role: a.role, merchant_id: a.merchantId, lender_id: a.lenderId, display_name: a.name }; }),
      lenders: D.lenders.map(function (l) { return { id: l.id, name: l.name, kind: l.kind, min_band: l.minBand, min_amount: l.minAmount, max_amount: l.maxAmount, rate_pct: l.ratePct, fee_pct: l.feePct, months: l.months, modes: l.modes, grievance: l.grievance }; }),
      merchants: D.merchants.map(function (m) { return { id: m.id, owner: m.owner, shop: m.shop, segment: m.segment, area: m.area, paytm_since: m.paytmSince, years: m.years, need: m.need, purpose: m.purpose, language: m.language, existing_loan: m.existingLoan, registration: m.registration, bureau: m.bureau }; }),
      merchant_declarations: D.merchants.map(function (m) { return { merchant_id: m.id, women_led: m.womenLed }; }),
      weekly_sales: [],
      consents: s.consents.map(function (c) { return { id: c.id, merchant_id: c.merchantId, data: c.data, purpose: c.purpose, language: c.language, given_at: iso(c.ago), valid_until: null, withdrawn_at: null }; }),
      applications: s.applications.map(function (a) { return { id: a.id, merchant_id: a.merchantId, lender_id: a.lenderId, lender: a.lender, amount: a.amount, requested: a.requested, lowered: a.lowered, mode: a.mode, each_amount: a.each, repayment: a.repayment, apr: a.apr, total_cost: a.totalCost, consent_id: a.consentId, status: a.status, at: iso(a.ago), decided_at: a.decidedAgo ? iso(a.decidedAgo) : null, approved_amount: a.approvedAmount || null, approved_each: a.approvedEach || null, docs_requested: a.docsRequested || null, snapshot: a.snapshot }; }),
      application_events: [], audit_log: []
    };
    s.applications.forEach(function (a) { (a.history || []).forEach(function (h) { db.application_events.push({ application_id: a.id, at: iso(h.ago), title: h.title, text: h.text, by_user: h.by, by_name: h.byName, to_merchant: h.toMerchant }); }); });
    D.merchants.forEach(function (m) {
      (m.bankWeeks || []).forEach(function (w) { db.weekly_sales.push({ merchant_id: m.id, week_start: w.week, source: 'bank', sales: w.sales, zero_days: w.zeroDays, payers: null }); });
      m.weeks.forEach(function (w) { db.weekly_sales.push({ merchant_id: m.id, week_start: w.week, source: 'paytm', sales: w.sales, zero_days: w.zeroDays, payers: w.payers }); });
    });
    return db;
  }
  function load() { var x = localStorage.getItem(DB_KEY); if (x) return JSON.parse(x); var d = fresh(); save(d); return d; }
  function save(d) { localStorage.setItem(DB_KEY, JSON.stringify(d)); }
  function me() { var e = sessionStorage.getItem(SES_KEY); if (!e) return null; return load().profiles.filter(function (p) { return p.email === e; })[0] || null; }
  // Row filters imitating schema.sql
  function visible(table, rows, p) {
    if (!p) return [];
    var db = load();
    var appIds = function (pred) { return db.applications.filter(pred).map(function (a) { return a.id; }); };
    switch (table) {
      case 'profiles': return rows.filter(function (r) { return r.email === p.email || p.role === 'admin'; });
      case 'lenders': return rows;
      case 'merchants': return rows.filter(function (r) { return r.id === p.merchant_id || p.role === 'admin' || (p.role === 'lender' && db.applications.some(function (a) { return a.merchant_id === r.id && a.lender_id === p.lender_id; })); });
      case 'merchant_declarations': return rows.filter(function (r) { return r.merchant_id === p.merchant_id || p.role === 'admin'; });
      case 'weekly_sales': return rows.filter(function (r) { return r.merchant_id === p.merchant_id || p.role === 'admin'; });
      case 'consents': return rows.filter(function (r) { return r.merchant_id === p.merchant_id || p.role === 'admin'; });
      case 'applications': return rows.filter(function (r) { return r.merchant_id === p.merchant_id || r.lender_id === p.lender_id || p.role === 'admin'; });
      case 'application_events':
        var lid = appIds(function (a) { return a.lender_id === p.lender_id; }), mid = appIds(function (a) { return a.merchant_id === p.merchant_id; });
        return rows.filter(function (r) { return p.role === 'admin' || lid.indexOf(r.application_id) >= 0 || (r.to_merchant && mid.indexOf(r.application_id) >= 0); });
      case 'audit_log': return p.role === 'admin' ? rows : [];
    }
    return [];
  }
  function from(table) {
    var q = { op: 'select', filters: [], row: null };
    function run() {
      var db = load(), p = me();
      if (!p) return { data: null, error: { message: 'not signed in' } };
      if (q.op === 'insert') { var r = Array.isArray(q.row) ? q.row : [q.row]; db[table] = db[table].concat(r); save(db); return { data: r, error: null }; }
      var rows = visible(table, db[table], p).filter(function (r) { return q.filters.every(function (f) { return r[f[0]] === f[1]; }); });
      if (q.op === 'update') {
        if (table === 'applications' && p.role === 'admin') rows = []; // no update policy for admins
        rows.forEach(function (r) { var real = db[table].filter(function (x) { return x === r || (x.id && x.id === r.id); })[0]; Object.assign(real, q.row); });
        save(db); return { data: rows.map(function (r) { return { id: r.id }; }), error: null };
      }
      return { data: rows, error: null };
    }
    var api = {
      select: function () { return api; }, order: function () { return api; },
      eq: function (k, v) { q.filters.push([k, v]); return api; },
      insert: function (row) { q.op = 'insert'; q.row = row; return api; },
      update: function (row) { q.op = 'update'; q.row = row; return api; },
      maybeSingle: function () { var r = run(); return Promise.resolve({ data: r.data && r.data[0] || null, error: r.error }); },
      then: function (res, rej) { return Promise.resolve(run()).then(res, rej); }
    };
    return api;
  }
  window.supabase = {
    createClient: function () {
      return {
        from: from,
        auth: {
          signInWithPassword: function (c) {
            var ok = c.password === 'Demo@2026' && load().profiles.some(function (p) { return p.email === c.email; });
            if (ok) sessionStorage.setItem(SES_KEY, c.email);
            return Promise.resolve(ok ? { data: {}, error: null } : { data: {}, error: { message: 'Invalid login credentials' } });
          },
          getUser: function () { var p = me(); return Promise.resolve({ data: { user: p ? { id: p.user_id, email: p.email } : null } }); },
          getSession: function () { return Promise.resolve({ data: { session: me() ? {} : null } }); },
          signOut: function () { sessionStorage.removeItem(SES_KEY); return Promise.resolve({}); }
        }
      };
    }
  };
})();
