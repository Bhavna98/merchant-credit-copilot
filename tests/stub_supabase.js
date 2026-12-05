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
  function me() { var e = sessionStorage.getItem(SES_KEY); if (!e) return null; return load().profiles.filter(function (p) { return p.email === e; })[0] || { email: e, user_id: 'u-' + e, role: null }; }
  function hasSession() { return !!sessionStorage.getItem(SES_KEY); }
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
      if (q.op === 'insert') {
        var r = Array.isArray(q.row) ? q.row : [q.row];
        if (!p.role) return { data: null, error: { message: 'permission denied for table ' + table } };
        if (table === 'applications') {
          var mm = db.merchants.filter(function (x) { return x.id === r[0].merchant_id; })[0];
          if (!mm || (mm.status || 'verified') !== 'verified') return { data: null, error: { message: 'This shop is awaiting Paytm verification, so it cannot apply yet.' } };
          r[0].snapshot = Object.assign({}, r[0].snapshot, { selfDeclared: !!mm.self_registered });
        }
        db[table] = db[table].concat(r); save(db); return { data: r, error: null };
      }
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
        rpc: function (fn, args) {
          var db = load(), p = me();
          if (!p) return Promise.resolve({ data: null, error: { message: 'Sign in first.' } });
          if (fn === 'register_merchant') {
            if (p.role) return Promise.resolve({ data: null, error: { message: 'This account already has a profile.' } });
            var x = args.p, id = 'shop-' + Math.random().toString(36).slice(2, 8);
            if (!x.weeks || !x.weeks.length || x.weeks.length + (x.bank_weeks || []).length < 26) return Promise.resolve({ data: null, error: { message: 'Enter at least 6 months of sales (26 to 104 weeks).' } });
            db.merchants.push({ id: id, owner: x.owner, shop: x.shop, segment: x.segment, area: x.area, paytm_since: 'December 2026', years: x.years, need: x.need, purpose: x.purpose, language: x.language,
              existing_loan: x.existing_monthly ? { what: 'Declared loan', amount: 0, monthly: x.existing_monthly } : null, registration: 'Not yet', bureau: 'Not checked yet', status: 'pending', self_registered: true, created_at: new Date().toISOString() });
            x.weeks.forEach(function (w) { db.weekly_sales.push({ merchant_id: id, week_start: w.week, source: 'paytm', sales: w.sales, zero_days: w.zeroDays, payers: w.payers === '' ? null : w.payers }); });
            (x.bank_weeks || []).forEach(function (w) { db.weekly_sales.push({ merchant_id: id, week_start: w.week, source: 'bank', sales: w.sales, zero_days: 0, payers: null }); });
            db.profiles.push({ user_id: p.user_id, email: p.email, role: 'merchant', merchant_id: id, lender_id: null, display_name: x.owner });
            db.audit_log.push({ at: new Date().toISOString(), actor: id, event: 'New shop registered', detail: x.shop });
            save(db); return Promise.resolve({ data: id, error: null });
          }
          if (fn === 'review_merchant') {
            if (p.role !== 'admin') return Promise.resolve({ data: null, error: { message: 'Only Paytm can verify shops.' } });
            var m = db.merchants.filter(function (z) { return z.id === args.p_id; })[0];
            if (!m || m.status !== 'pending') return Promise.resolve({ data: null, error: { message: 'This shop has already been reviewed.' } });
            if (args.p_decision === 'rejected' && !String(args.p_note || '').trim()) return Promise.resolve({ data: null, error: { message: 'A rejection needs a reason.' } });
            m.status = args.p_decision; m.review_note = args.p_note || null; m.reviewed_by = p.display_name; m.reviewed_at = new Date().toISOString();
            db.audit_log.push({ at: m.reviewed_at, actor: 'meera', event: args.p_decision === 'verified' ? 'Shop verified' : 'Shop rejected', detail: m.shop });
            save(db); return Promise.resolve({ data: null, error: null });
          }
          return Promise.resolve({ data: null, error: { message: 'unknown function ' + fn } });
        },
        auth: {
          signUp: function (c) {
            var db = load(); db.users = db.users || {};
            if (db.users[c.email] || db.profiles.some(function (p) { return p.email === c.email; })) return Promise.resolve({ data: {}, error: { message: 'User already registered' } });
            db.users[c.email] = c.password; save(db); sessionStorage.setItem(SES_KEY, c.email);
            return Promise.resolve({ data: { session: {} }, error: null });
          },
          signInWithPassword: function (c) {
            var db0 = load();
            var ok = (c.password === 'Demo@2026' && db0.profiles.some(function (p) { return p.email === c.email; })) || (db0.users && db0.users[c.email] === c.password);
            if (ok) sessionStorage.setItem(SES_KEY, c.email);
            return Promise.resolve(ok ? { data: {}, error: null } : { data: {}, error: { message: 'Invalid login credentials' } });
          },
          getUser: function () { var p = me(); return Promise.resolve({ data: { user: p ? { id: p.user_id, email: p.email } : null } }); },
          getSession: function () { return Promise.resolve({ data: { session: hasSession() ? {} : null } }); },
          signOut: function () { sessionStorage.removeItem(SES_KEY); return Promise.resolve({}); }
        }
      };
    }
  };
})();
