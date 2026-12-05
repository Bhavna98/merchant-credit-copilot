/*
 * Where applications, consents and audit events are kept.
 *
 * Two modes, chosen automatically:
 *  - "supabase": js/config.js has a Supabase URL and anon key. Data is shared between all
 *    browsers and devices, people sign in with real (demo) accounts, and the database's
 *    Row Level Security decides what each person can read or change.
 *  - "local": no Supabase settings, or it cannot be reached. Everything stays in this
 *    browser (localStorage), seeded from js/data.js. This is the offline backup for the demo.
 *
 * The screens always read from a copy kept in memory (all()), so they stay simple and fast.
 * Changes update that copy straight away and are then sent to Supabase in order, one by one.
 */
(function () {
  'use strict';
  var KEY = 'mcc_store_v4'; // v4: milestone 5, relative seed times, two decided demo applications
  var cfg = window.MCC_CONFIG || {};

  // ---------- statuses ----------
  var STATUS = {
    submitted: 'Submitted', docs: 'Documents requested', docsSent: 'Documents sent',
    approved: 'Approved', approvedLower: 'Approved (lower amount)', rejected: 'Rejected',
    cancelled: 'Cancelled in cooling-off', withdrawn: 'Withdrawn by merchant'
  };
  var OPEN = [STATUS.submitted, STATUS.docs, STATUS.docsSent];

  function id(prefix) {
    var c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = '';
    for (var i = 0; i < 5; i++) s += c[Math.floor(Math.random() * c.length)];
    return prefix + '-' + s;
  }
  function now() { return new Date().toISOString(); }
  function agoIso(base, hours) { return new Date(base - hours * 3600000).toISOString(); }

  // ---------- local seed: "hours ago" become real times the first time the data is loaded ----------
  function seed() {
    var s = JSON.parse(JSON.stringify((window.MCC_DATA && window.MCC_DATA.seed) || { applications: [], consents: [], audit: [] }));
    var base = Date.now();
    s.applications.forEach(function (a) {
      a.at = agoIso(base, a.ago);
      if (a.decidedAgo) a.decidedAt = agoIso(base, a.decidedAgo);
      (a.history || []).forEach(function (h) { h.at = agoIso(base, h.ago); delete h.ago; });
      delete a.ago; delete a.decidedAgo;
    });
    s.consents.forEach(function (c) { c.at = agoIso(base, c.ago); c.validUntil = agoIso(base, c.ago - c.validDays * 24).slice(0, 10); delete c.ago; delete c.validDays; });
    s.audit.forEach(function (e) { e.at = agoIso(base, e.ago); delete e.ago; });
    delete s.note;
    return s;
  }

  var memory = null;   // local mode: used if the browser blocks localStorage
  var cache = null;    // supabase mode: what this signed-in person is allowed to see
  // Read from localStorage every time, so a change made in another tab (for example the lender
  // console) shows up here. "memory" is only a fallback when the browser blocks localStorage.
  function loadLocal() {
    try { var s = localStorage.getItem(KEY); if (s) return (memory = JSON.parse(s)); } catch (e) {}
    if (memory) return memory;
    memory = seed(); saveLocal(memory); return memory;
  }
  function saveLocal(db) { memory = db; try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }

  // ---------- Supabase ----------
  var client = null;
  var mode = 'local';
  if (cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase && window.supabase.createClient) {
    try {
      // Each browser tab keeps its own sign-in (sessionStorage), so a merchant in one tab and a lender
      // in another do not replace each other. Closing the tab signs that person out.
      var tabStore = null;
      try { tabStore = window.sessionStorage; tabStore.getItem('x'); } catch (e) { tabStore = null; }
      var page = /backoffice/.test((window.location && window.location.pathname) || '') ? 'backoffice' : 'merchant';
      client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: Object.assign({ storageKey: 'mcc-auth-' + page, persistSession: true, autoRefreshToken: true }, tabStore ? { storage: tabStore } : {})
      });
      mode = 'supabase';
    } catch (e) { client = null; }
  }
  var listeners = { change: [], error: [] };
  function emit(kind, x) { listeners[kind].forEach(function (f) { try { f(x); } catch (e) {} }); }

  // Writes go out one after another, so an application is saved before its history, and so on.
  var queue = Promise.resolve();
  function send(label, fn) {
    queue = queue.then(fn).then(function (res) {
      if (res && res.error) throw res.error;
    }).catch(function (err) {
      emit('error', { label: label, message: (err && err.message) || String(err) });
    });
    return queue;
  }

  // Database rows <-> the shape the screens use
  function appFromDb(r, events) {
    return {
      id: r.id, merchantId: r.merchant_id, lenderId: r.lender_id, lender: r.lender, amount: r.amount, requested: r.requested,
      lowered: r.lowered, mode: r.mode, each: r.each_amount, repayment: r.repayment, apr: Number(r.apr), totalCost: r.total_cost,
      consentId: r.consent_id, status: r.status, at: r.at, decidedAt: r.decided_at, decidedBy: r.decided_by,
      approvedAmount: r.approved_amount, approvedEach: r.approved_each, rejectReason: r.reject_reason, docsRequested: r.docs_requested,
      snapshot: r.snapshot,
      history: (events || []).map(function (e) { return { at: e.at, title: e.title, text: e.text, by: e.by_user, byName: e.by_name, toMerchant: e.to_merchant }; })
    };
  }
  function appToDb(a) {
    return {
      id: a.id, merchant_id: a.merchantId, lender_id: a.lenderId, lender: a.lender, amount: a.amount, requested: a.requested,
      lowered: !!a.lowered, mode: a.mode, each_amount: a.each, repayment: a.repayment, apr: a.apr, total_cost: a.totalCost,
      consent_id: a.consentId, status: a.status, at: a.at, snapshot: a.snapshot
    };
  }
  var APP_FIELDS = { status: 'status', decidedAt: 'decided_at', decidedBy: 'decided_by', approvedAmount: 'approved_amount', approvedEach: 'approved_each', rejectReason: 'reject_reason', docsRequested: 'docs_requested' };
  function consentFromDb(c) { return { id: c.id, merchantId: c.merchant_id, data: c.data, purpose: c.purpose, language: c.language, at: c.given_at, validUntil: c.valid_until, withdrawnAt: c.withdrawn_at }; }
  function merchantFromDb(m, weeks, decl) {
    var mine = weeks.filter(function (w) { return w.merchant_id === m.id; }).sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
    var bank = mine.filter(function (w) { return w.source === 'bank'; }).map(function (w) { return { week: w.week_start, sales: w.sales, zeroDays: w.zero_days, payers: null, source: 'bank' }; });
    var d = decl.filter(function (x) { return x.merchant_id === m.id; })[0];
    return {
      id: m.id, owner: m.owner, shop: m.shop, segment: m.segment, area: m.area, paytmSince: m.paytm_since, years: m.years, need: m.need,
      purpose: m.purpose, language: m.language, existingLoan: m.existing_loan, registration: m.registration, bureau: m.bureau,
      weeks: mine.filter(function (w) { return w.source === 'paytm'; }).map(function (w) { return { week: w.week_start, sales: w.sales, zeroDays: w.zero_days, payers: w.payers }; }),
      bankWeeks: bank.length ? bank : null,
      womenLed: d ? d.women_led : undefined,
      status: m.status || 'verified', selfRegistered: !!m.self_registered, createdAt: m.created_at,
      reviewedAt: m.reviewed_at, reviewedBy: m.reviewed_by, reviewNote: m.review_note
    };
  }
  function lenderFromDb(l) {
    return { id: l.id, name: l.name, kind: l.kind, minBand: l.min_band, minAmount: l.min_amount, maxAmount: l.max_amount, ratePct: Number(l.rate_pct), feePct: Number(l.fee_pct), months: l.months, modes: l.modes, grievance: l.grievance };
  }

  // Read everything this person may see. RLS on the database does the filtering.
  function pull() {
    var get = function (table, order) { var q = client.from(table).select('*'); if (order) q = q.order(order, { ascending: true }); return q; };
    return Promise.all([
      get('applications', 'at'), get('application_events', 'at'), get('consents', 'given_at'), get('audit_log', 'at'),
      get('merchants'), get('weekly_sales'), get('merchant_declarations'), get('lenders')
    ]).then(function (res) {
      var bad = res.filter(function (r) { return r.error; })[0];
      if (bad) throw bad.error;
      var ev = res[1].data || [];
      cache = {
        applications: (res[0].data || []).map(function (r) { return appFromDb(r, ev.filter(function (e) { return e.application_id === r.id; })); }),
        consents: (res[2].data || []).map(consentFromDb),
        audit: (res[3].data || []).map(function (e) { return { at: e.at, actor: e.actor, event: e.event, detail: e.detail }; })
      };
      var merchants = (res[4].data || []).map(function (m) { return merchantFromDb(m, res[5].data || [], res[6].data || []); });
      var lenders = (res[7].data || []).map(lenderFromDb);
      // The credit engine runs on the data fetched from Supabase, not on the copy in js/data.js.
      if (window.MCC_DATA) {
        window.MCC_DATA.merchantsFromDb = merchants;
        if (lenders.length) window.MCC_DATA.lenders = lenders;
      }
      emit('change');
      return cache;
    });
  }

  var me = null; // the signed-in person's profile (supabase mode)
  function loadProfile() {
    return client.auth.getUser().then(function (u) {
      var user = u && u.data && u.data.user;
      if (!user) { me = null; return null; }
      return client.from('profiles').select('*').eq('user_id', user.id).maybeSingle().then(function (p) {
        if (p.error) throw p.error;
        // A new merchant who signed up but has not registered a shop yet has no profile.
        me = p.data || { role: 'unregistered', email: user.email };
        return me;
      });
    });
  }

  function db() { return mode === 'supabase' ? (cache || { applications: [], consents: [], audit: [] }) : loadLocal(); }
  function persistLocal() { if (mode === 'local') saveLocal(memory); } // memory is the object db() just returned

  window.MCCStore = {
    STATUS: STATUS,
    isOpen: function (status) { return OPEN.indexOf(status) >= 0; },
    mode: function () { return mode; },
    me: function () { return me; },
    on: function (kind, fn) { listeners[kind].push(fn); },

    // ----- sign-in (supabase mode only; local mode uses one-click demo buttons) -----
    signIn: function (email, password) {
      if (mode !== 'supabase') return Promise.reject(new Error('Supabase is not configured.'));
      return client.auth.signInWithPassword({ email: email, password: password }).then(function (r) {
        if (r.error) throw r.error;
        return loadProfile();
      }).then(function (p) { return pull().then(function () { return p; }); });
    },
    // New merchant: create a sign-in (Supabase Auth). "Confirm email" must be off in Supabase for this demo.
    signUp: function (email, password) {
      if (mode !== 'supabase') return Promise.reject(new Error('Supabase is not configured.'));
      return client.auth.signUp({ email: email, password: password }).then(function (r) {
        if (r.error) throw r.error;
        if (!r.data || !r.data.session) throw new Error('Account created, but email confirmation is switched on in Supabase. Switch off "Confirm email" (see supabase/SETUP.md) or confirm the email, then sign in.');
        return loadProfile();
      });
    },
    // Register the signed-in user's shop. The database checks everything and starts it as "pending".
    registerShop: function (shop) {
      return client.rpc('register_merchant', { p: shop }).then(function (r) {
        if (r.error) throw r.error;
        return loadProfile();
      }).then(function (p) { return pull().then(function () { return p; }); });
    },
    // Paytm admin: verify or reject a self-registered shop.
    reviewMerchant: function (merchantId, decision, note) {
      return client.rpc('review_merchant', { p_id: merchantId, p_decision: decision, p_note: note || '' }).then(function (r) {
        if (r.error) throw r.error;
        return pull();
      });
    },
    restore: function () {
      if (mode !== 'supabase') return Promise.resolve(null);
      return client.auth.getSession().then(function (s) {
        if (!s.data || !s.data.session) return null;
        return loadProfile().then(function (p) { return p ? pull().then(function () { return p; }) : null; });
      });
    },
    signOut: function () {
      me = null; cache = null;
      if (window.MCC_DATA) delete window.MCC_DATA.merchantsFromDb;
      return mode === 'supabase' ? client.auth.signOut() : Promise.resolve();
    },
    refresh: function () { return mode === 'supabase' && me ? pull() : Promise.resolve(db()); },
    whenSaved: function () { return queue; },

    // ----- reading -----
    all: function () { return db(); },

    // ----- writing -----
    add: function (tab, row) {
      var d = db(); d[tab].push(row); persistLocal();
      if (mode === 'supabase') {
        if (tab === 'applications') send('saving the application', function () { return client.from('applications').insert(appToDb(row)); });
        if (tab === 'consents') send('saving the consent', function () { return client.from('consents').insert({ id: row.id, merchant_id: row.merchantId, data: row.data, purpose: row.purpose, language: row.language, given_at: row.at, valid_until: row.validUntil }); });
        if (tab === 'audit') send('writing the audit log', function () { return client.from('audit_log').insert({ at: row.at, actor: row.actor, event: row.event, detail: row.detail }); });
      }
      return row;
    },
    update: function (tab, rowId, changes) {
      var d = db();
      d[tab].forEach(function (r) { if (r.id === rowId) Object.assign(r, changes); });
      persistLocal();
      if (mode === 'supabase' && tab === 'consents' && changes.withdrawnAt) {
        send('withdrawing the consent', function () { return client.from('consents').update({ withdrawn_at: changes.withdrawnAt }).eq('id', rowId); });
      }
    },
    // Change an application and add an entry to its own history (decision trail) together.
    act: function (appId, changes, entry) {
      var d = db(), row = null, full = null;
      d.applications.forEach(function (r) {
        if (r.id !== appId) return;
        row = r; Object.assign(r, changes || {}); r.history = r.history || [];
        if (entry) { full = Object.assign({ at: now() }, entry); r.history.push(full); }
      });
      persistLocal();
      if (row && mode === 'supabase') {
        var up = {};
        Object.keys(changes || {}).forEach(function (k) { if (APP_FIELDS[k]) up[APP_FIELDS[k]] = changes[k]; });
        if (Object.keys(up).length) send('updating the application', function () { return client.from('applications').update(up).eq('id', appId).select('id').then(function (r) { if (!r.error && (!r.data || !r.data.length)) r.error = new Error('The database did not accept this change (not allowed for your role).'); return r; }); });
        if (full) send('saving the history entry', function () { return client.from('application_events').insert({ application_id: appId, at: full.at, title: full.title, text: full.text || null, by_user: full.by || null, by_name: full.byName || null, to_merchant: !!full.toMerchant }); });
      }
      return row;
    },
    // Withdraw a consent; any application still under review that relies on it is withdrawn too.
    withdrawConsent: function (consentId, actor) {
      var self = this;
      this.update('consents', consentId, { withdrawnAt: now() });
      var hit = db().applications.filter(function (x) { return x.consentId === consentId && OPEN.indexOf(x.status) >= 0; });
      hit.forEach(function (x) { self.act(x.id, { status: STATUS.withdrawn }, { title: 'Withdrawn: consent ' + consentId + ' was withdrawn', text: '', by: actor, toMerchant: true }); });
      this.log(actor, 'Consent withdrawn (' + consentId + ')', hit.length ? hit.length + ' open application(s) withdrawn' : 'No open applications');
      return hit.map(function (x) { return x.id; });
    },
    log: function (actor, event, detail) { return this.add('audit', { at: now(), actor: actor, event: event, detail: detail || '' }); },
    // Local mode: start the demo data again. Supabase mode: re-run supabase/seed.sql instead.
    reset: function () { memory = null; try { localStorage.removeItem(KEY); } catch (e) {} },
    newId: id,
    now: now
  };
})();
