/*
 * Back office: one sign-in page; lender queue (one per lender, same screen); Paytm monitoring, compliance and revenue (read-only).
 * Reads the applications, consents and audit events the merchant app saved (js/store.js).
 */
(function () {
  'use strict';
  var E = window.MCCEngine, D = window.MCC_DATA, S = window.MCCStore;
  var root = document.getElementById('bo');
  var LOGO = '<svg width="28" height="28" viewBox="0 0 40 40" role="img" aria-label="Merchant Credit Copilot logo"><rect width="40" height="40" rx="10" fill="#1F5FBF"/><rect x="8" y="22" width="6" height="10" rx="1.5" fill="#fff"/><rect x="17" y="17" width="6" height="15" rx="1.5" fill="#fff"/><rect x="26" y="12" width="6" height="20" rx="1.5" fill="#fff"/><path d="M8 16 L18 10 L25 13 L32 6" fill="none" stroke="#F2B233" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="6" r="2.6" fill="#F2B233"/></svg>';
  var USERS = {
    rahul: { name: 'Rahul Mehta', role: 'Credit manager, Arvesh Finance (NBFC)', home: 'queue', views: ['queue'], lenderId: 'arvesh' },
    anjali: { name: 'Anjali Rao', role: 'Branch credit officer, Tarani Bank', home: 'queue', views: ['queue'], lenderId: 'tarani' },
    suresh: { name: 'Suresh Pillai', role: 'MSME credit officer, Navyug Small Finance Bank', home: 'queue', views: ['queue'], lenderId: 'navyug' },
    farah: { name: 'Farah Khan', role: 'Credit analyst, Tejora Finance (NBFC)', home: 'queue', views: ['queue'], lenderId: 'tejora' },
    vikram: { name: 'Vikram Joshi', role: 'Credit manager, Mitavya Finance (NBFC)', home: 'queue', views: ['queue'], lenderId: 'mitavya' },
    meera: { name: 'Meera Iyer', role: 'Credit product and compliance lead, Paytm (lending service provider)', home: 'monitor', views: ['monitor', 'shops', 'compliance', 'revenue'] }
  };
  var REJECT_REASONS = ['Repayment capacity too low for our policy', 'Business stability below our policy', 'Credit bureau findings', 'Documents incomplete or could not be verified', 'Outside our lending policy (sector, area or amount)', 'Other (explain below)'];
  var DOCS = ['Bank statements, last 6 months', 'Udyam or GST certificate', 'Shop and establishment licence', 'Drug licence (pharmacies)', 'Owner KYC (PAN and Aadhaar)'];
  var SB = S.mode() === 'supabase';
  // Sign-in emails for the demo accounts (Supabase mode); the people themselves are in USERS.
  var EMAIL = {}; (D.accounts || []).forEach(function (a) { EMAIL[a.email] = a; });
  function keyForEmail(email) { var k = null; Object.keys(USERS).forEach(function (u) { if (USERS[u].email === email) k = u; }); return k; }
  ['rahul', 'anjali', 'suresh', 'farah', 'vikram', 'meera'].forEach(function (k) {
    var a = (D.accounts || []).filter(function (x) { return x.name === USERS[k].name; })[0];
    if (a) USERS[k].email = a.email;
  });
  // Shops that registered themselves count only once Paytm has verified them.
  function merchantsForMetrics() { return SB ? (D.merchantsFromDb || []).filter(function (m) { return !m.selfRegistered || m.status === 'verified'; }) : D.merchants; }
  function selfShops() { return SB ? (D.merchantsFromDb || []).filter(function (m) { return m.selfRegistered; }) : []; }
  function pendingBadge() { var n = selfShops().filter(function (m) { return m.status === 'pending'; }).length; return n ? ' (' + n + ')' : ''; }
  var ui = { action: null, err: [], preview: null, picked: null, rev: { merchants: 10000, takeup: 8, avg: 70000, fee: 2, coll: 0.5 } };

  function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function when(iso) { var d = new Date(iso); return isNaN(d) ? esc(iso) : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function user() { try { return sessionStorage.getItem('mcc_bo_user'); } catch (e) { return ui.user; } }
  function setUser(u) { ui.user = u; try { if (u) sessionStorage.setItem('mcc_bo_user', u); else sessionStorage.removeItem('mcc_bo_user'); } catch (e) {} }
  function view() { var h = (location.hash || '').replace('#', ''); return ['signin', 'queue', 'monitor', 'shops', 'compliance', 'revenue'].indexOf(h) >= 0 ? h : 'signin'; }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  // Score details for an application: saved with it, or worked out again for a demo merchant.
  function detail(a) {
    if (a.snapshot) return a.snapshot;
    var m = merchantsForMetrics().filter(function (x) { return x.id === a.merchantId; })[0];
    if (!m) return null;
    var s = E.scoreMerchant(m, D.cuts);
    return { who: m.owner, shop: m.shop, segment: m.segment, area: m.area, score: s.score, band: s.band, parts: s.parts.map(function (p) { return [p.name, p.pts, p.max]; }), monthly: s.features.monthly, weeks: s.features.weeks, zeroShare: s.features.zeroShare, years: m.years, registration: m.registration, loans: m.existingLoan ? 'Rs ' + m.existingLoan.monthly.toLocaleString('en-IN') + ' a month (' + m.existingLoan.what.toLowerCase() + ')' : 'None declared', bureau: m.bureau, usedBankData: s.usedBankData };
  }

  function shell(inner) {
    var u = USERS[user()], v = view();
    var nav = [['queue', 'Lender queue'], ['monitor', 'Monitoring'], ['shops', 'New merchants' + pendingBadge()], ['compliance', 'Compliance'], ['revenue', 'Paytm revenue']].filter(function (n) { return u.views.indexOf(n[0]) >= 0; }).map(function (n) {
      return n[0] === v ? '<span class="nav on">' + n[1] + '</span>' : '<a class="nav" href="#' + n[0] + '">' + n[1] + '</a>';
    }).join('');
    return '<div class="banner">Academic prototype · FT26 Group A04, SBM-NMIMS · synthetic data · not affiliated with or endorsed by Paytm · not a credit decision · fictional lenders' + (window.MCCStore && window.MCCStore.mode() === 'supabase' ? ' · <b>shared database</b>' : ' · <b>offline demo: data stays in this browser</b>') + '</div>' +
      '<header class="bo-top"><div class="bo-brand">' + LOGO + '<b>Merchant Credit Copilot · Back office</b></div>' +
      '<nav class="bo-nav">' + nav + '<a class="nav" href="index.html">Merchant app</a><button class="nav" data-act="signout">Sign out</button></nav></header>' +
      '<main class="bo-main"><p class="muted">Signed in as <b>' + esc(u.name) + '</b>, ' + esc(u.role) + '.</p>' + inner + '</main>';
  }

  var views = {};
  views.signin = function () {
    var person = function (k, primary) {
      var u = USERS[k];
      if (!SB) return '<button class="btn ' + (primary ? '' : 'secondary') + '" data-act="signin" data-u="' + k + '">' + esc(u.name) + '<br><span style="font-weight:400;font-size:13px">' + esc(u.role) + '</span></button>';
      var on = ui.pickUser === k;
      return '<div class="card" style="gap:8px;padding:12px 14px;cursor:pointer;' + (on ? 'border:2px solid var(--blue)' : '') + '" data-act="pickUser" data-u="' + k + '"><b>' + esc(u.name) + '</b><span class="small">' + esc(u.role) + ' · ' + esc(u.email || '') + '</span>' +
        (on ? '<input class="input" id="pw" type="password" autocomplete="current-password" placeholder="Password" aria-label="Password for ' + esc(u.name) + '"><button class="btn" data-act="sbSignin" data-u="' + k + '"' + (ui.busy ? ' disabled' : '') + '>' + (ui.busy ? 'Signing in…' : 'Sign in') + '</button>' : '') + '</div>';
    };
    return '<div class="banner">Academic prototype · FT26 Group A04, SBM-NMIMS · synthetic data · not affiliated with or endorsed by Paytm · not a credit decision · fictional lenders' + (window.MCCStore && window.MCCStore.mode() === 'supabase' ? ' · <b>shared database</b>' : ' · <b>offline demo: data stays in this browser</b>') + '</div>' +
      '<main class="signin"><div class="card signin-card"><div class="bo-brand">' + LOGO + '<b>Merchant Credit Copilot</b></div>' +
      '<h1>Back-office sign-in</h1><p class="muted">' + (SB ? 'Demo accounts stored in Supabase; the demo password is in the README. A real system would use each lender\'s and Paytm\'s own single sign-on.' : 'Offline demo: one click, no password. A real system would use each lender\'s and Paytm\'s own single sign-on.') + '</p>' +
      (ui.loginError ? '<div class="note amber">' + esc(ui.loginError) + '</div>' : '') +
      '<div class="small" style="font-weight:600;text-transform:uppercase;letter-spacing:.4px">Lenders: each sees only its own applications</div>' +
      ['rahul', 'anjali', 'suresh', 'farah', 'vikram'].map(function (k) { return person(k, false); }).join('') +
      '<div class="small" style="font-weight:600;text-transform:uppercase;letter-spacing:.4px;margin-top:6px">Paytm: monitoring only, cannot change lender decisions</div>' +
      person('meera', true) +
      '<a class="small" href="index.html" style="text-align:center">← Back to the merchant app</a></div></main>';
  };

  function lenderById(id) { return D.lenders.filter(function (l) { return l.id === id; })[0]; }
  function snapOf(a) { return a.snapshot || detail(a); }
  function check(a, amount) {
    var sn = snapOf(a);
    return E.checkApprovalAmount(E.scoredFromSnapshot(sn), lenderById(a.lenderId), amount, { mode: a.mode || 'daily', applied: a.amount, existingMonthly: sn.existingMonthly || 0 });
  }
  function statusPill(st) { return '<span class="pill ' + (st === S.STATUS.approved || st === S.STATUS.approvedLower ? 'green' : st === S.STATUS.rejected ? 'red' : st === S.STATUS.docs ? 'amber' : S.isOpen(st) ? '' : 'grey') + '">' + esc(st) + '</span>'; }

  views.queue = function () {
    var u = USERS[user()], db = S.all();
    var mine = db.applications.slice().reverse().filter(function (a) { return a.lenderId === u.lenderId; });
    var others = db.applications.length - mine.length;
    var L = lenderById(u.lenderId);
    if (!ui.picked || !mine.some(function (a) { return a.id === ui.picked; })) ui.picked = mine[0] && mine[0].id;
    var rows = mine.map(function (a) {
      var d = snapOf(a) || {};
      return '<tr class="' + (a.id === ui.picked ? 'sel' : '') + '"><td><button class="linkbtn" data-act="pick" data-id="' + a.id + '">' + esc(d.who || a.merchantId) + '</button><div class="small">' + esc(d.shop || '') + (d.ownData ? ' · own data' : '') + '</div></td>' +
        '<td style="white-space:nowrap"><b>' + (d.score !== undefined ? d.score : '–') + '</b> · Band ' + esc(d.band || '–') + '</td><td>' + inr(a.amount) + (a.approvedAmount && a.approvedAmount !== a.amount ? '<div class="small">approved ' + inr(a.approvedAmount) + '</div>' : '') + '</td><td>' + esc(String(a.repayment).replace('Rs ', '₹')) + '</td><td>' + when(a.at) + '</td><td>' + statusPill(a.status) + '</td></tr>';
    }).join('');
    var a = mine.filter(function (x) { return x.id === ui.picked; })[0];
    var side = a ? panel(a, L) : '';
    return shell('<h1>' + esc(L.name) + ' · application queue</h1><p class="muted">Paytm, as lending service provider, sourced and scored these applications. <b>The credit decision is ' + esc(L.name) + '\'s.</b> Paytm cannot change it.</p>' +
      '<div class="bo-grid"><div class="card" style="padding:0;overflow-x:auto"><table class="bo-table"><thead><tr><th>Applicant</th><th>Score</th><th>Amount</th><th>Repayment</th><th>Received</th><th>Status</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="small">No applications yet.</td></tr>') + '</tbody></table>' +
      (others ? '<p class="small" style="padding:10px 14px">' + others + (others > 1 ? ' applications to other lenders go' : ' application to another lender goes') + ' to that lender\'s own queue.</p>' : '') + '</div>' + side + '</div>');
  };

  function panel(a, L) {
    var d = snapOf(a), rm = d.room || {};
    var open = S.isOpen(a.status);
    var sec = function (t) { return '<div class="small" style="font-weight:600;text-transform:uppercase;letter-spacing:.4px;border-top:1px solid var(--line-2);padding-top:10px">' + t + '</div>'; };
    var kv = function (k, v, tag) { return '<div class="kv" style="font-size:13px"><span>' + k + '</span><span style="text-align:right"><b>' + v + '</b>' + (tag ? ' <span class="pill amber" style="font-size:11px">' + tag + '</span>' : '') + '</span></div>'; };
    var html = '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><b style="font-size:16px">' + esc(d.who) + '</b><br><span class="small">' + esc(d.shop) + ' · ' + esc(cap(d.segment)) + ', ' + esc(d.area) + ' · ' + a.id + ' · consent ' + esc(a.consentId) + '</span></div>' + statusPill(a.status) + '</div>' +
      (d.selfDeclared ? '<div class="note amber" style="font-size:13px"><b>Self-registered shop.</b> Paytm verified the shop (KYC), but its sales were typed in by the merchant, not taken from Paytm records. Consider asking for bank statements.</div>' : '') +
      kv('Applied for', inr(a.amount) + (a.lowered ? ' (lower offer; asked ' + inr(a.requested) + ')' : '') + ' · ' + esc(String(a.repayment).replace('Rs ', '₹')) + ' · APR ' + a.apr + '%') +
      sec('1 · Business stability (copilot score)') +
      '<div style="font-size:14px;font-weight:600">' + d.score + ' / 100 · band ' + d.band + '</div>' +
      d.parts.map(function (p) { return '<div style="display:flex;flex-direction:column;gap:3px"><div class="kv" style="font-size:13px"><span>' + esc(p[0]) + '</span><b>' + p[1] + ' / ' + p[2] + '</b></div><div class="bar"><i style="width:' + Math.round(p[1] / p[2] * 100) + '%"></i></div></div>'; }).join('') +
      '<div class="small">About ' + inr(d.monthly) + ' a month · ' + d.weeks + ' weeks of data' + (d.usedBankData ? ' (includes bank data)' : '') + ' · ' + (d.zeroShare * 100).toFixed(1) + '% zero-sales days</div>' +
      sec('2 · Repayment capacity') +
      kv('Existing repayments', esc(String(d.loans).replace(/Rs /g, '₹')), 'Self-declared') +
      kv('Room for new repayments', inr(rm.daily) + ' a day · ' + inr(rm.weekly) + ' a week') +
      kv('Rule applied', Math.round((rm.share || 0) * 100) + '% of average sales for a ' + esc(d.segment) + (d.uneven ? '; weak-week check (15% of ' + inr(d.weakWeek) + ')' : '') + ' · ' + (rm.binding === 'weak-week' ? 'weak-week rule is stricter' : 'average rule applies'), 'Illustrative') +
      sec('3 · Credit history (your check)') +
      kv('Credit bureau', esc(d.bureau)) + '<div class="small">Synthetic. In practice ' + esc(L.name) + ' runs this check; it is not in the copilot score.</div>' +
      kv('Years in business', esc(d.years), 'Self-declared') + kv('Registration', esc(d.registration)) +
      sec('Your offer conditions') +
      kv('Terms', L.ratePct + '% interest · ' + L.feePct + '% fee · ' + L.months + ' months · ' + L.modes.join(' or ')) +
      kv('Loan size', inr(L.minAmount) + ' to ' + inr(L.maxAmount) + ' · band ' + L.minBand + ' and above');
    if (a.approvedAmount) html += kv('Approved', inr(a.approvedAmount) + ' · ' + inr(a.approvedEach) + (a.mode === 'weekly' ? ' a week' : ' a day'));

    // ---- decision area ----
    html += sec('Decision');
    if (!open) html += '<div class="small">Closed: ' + esc(a.status) + '. Decisions cannot be changed here.</div>';
    else {
      var btn = function (act, label, cls) { return '<button class="mini ' + (cls || '') + '" data-act="mode" data-v="' + act + '"' + (ui.action === act ? ' style="outline:2px solid var(--blue)"' : '') + '>' + label + '</button>'; };
      html += '<div class="chips" style="gap:6px">' + btn('full', 'Approve ' + inr(a.amount), 'ok') + btn('lower', 'Approve lower amount', 'ok') + btn('reject', 'Reject', 'no') + btn('docs', 'Request documents') + btn('remark', 'Add remark') + '</div>';
      if (ui.action === 'full') html += '<div class="note blue" style="font-size:13px">Approve ' + inr(a.amount) + ' at ' + esc(String(a.repayment).replace('Rs ', '₹')) + '? The engine re-checks affordability first.</div><button class="btn" data-act="doFull">Confirm approval</button>';
      if (ui.action === 'lower') html += '<label class="field">Amount to approve (₹)<input class="input" id="lowAmt" inputmode="numeric" value="' + (ui.lowAmt || '') + '" placeholder="Less than ' + a.amount + '"></label><button class="btn secondary" data-act="checkLower">Check amount</button>' +
        (ui.preview ? '<div class="note ' + (ui.preview.ok ? 'green' : 'amber') + '" style="font-size:13px">' + (ui.preview.ok ? 'Fits: ' + inr(ui.preview.quote.each) + (a.mode === 'weekly' ? ' a week' : ' a day') + ', APR ' + ui.preview.quote.apr.toFixed(1) + '%, total cost ' + inr(ui.preview.quote.totalCost) + '.' : ui.preview.problems.map(esc).join('<br>')) + '</div>' : '') +
        (ui.preview && ui.preview.ok ? '<button class="btn" data-act="doLower">Approve ' + inr(ui.preview.quote.amount) + '</button>' : '');
      if (ui.action === 'reject') html += '<label class="field">Reason (required, shown to the merchant)<select class="input" id="rejReason"><option value="">Choose a reason</option>' + REJECT_REASONS.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field">Note to the merchant<input class="input" id="rejNote" placeholder="Optional; required for Other"></label><button class="btn" data-act="doReject" style="background:var(--red);border-color:var(--red)">Confirm rejection</button>';
      if (ui.action === 'docs') html += '<div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600">Documents to request' + DOCS.map(function (x, i) { return '<label style="font-weight:400;display:flex;gap:8px;align-items:center"><input type="checkbox" class="docck" value="' + i + '"> ' + esc(x) + '</label>'; }).join('') + '</div>' +
        '<label class="field">Note to the merchant<input class="input" id="docNote" placeholder="Optional"></label><button class="btn" data-act="doDocs">Send request</button>';
      if (ui.action === 'remark') html += '<label class="field">Internal remark (not shown to the merchant)<textarea class="input" id="remark" style="height:80px;padding:10px"></textarea></label><button class="btn" data-act="doRemark">Save remark</button>';
      if (ui.err.length) html += '<div class="note amber" style="font-size:13px">' + ui.err.map(esc).join('<br>') + '</div>';
    }
    // ---- history ----
    var hist = (a.history || []).slice().reverse();
    html += sec('Decision history') + (hist.length ? hist.map(function (h) { return '<div style="font-size:13px"><b>' + esc(h.title) + '</b>' + (h.text ? ': ' + esc(h.text) : '') + '<div class="small">' + when(h.at) + ' · ' + esc(h.byName || h.by || '') + (h.toMerchant ? ' · shown to merchant' : ' · internal') + '</div></div>'; }).join('') : '<div class="small">Nothing yet.</div>');
    return html + '</div>';
  }

  // Paytm: verify or reject shops that registered themselves (simulated KYC). Lenders never see unverified shops.
  views.shops = function () {
    if (!SB) return shell('<h1>New merchants</h1><div class="note blue">Shops can register themselves only when the site uses the shared database (Supabase). The offline demo has the six demo merchants only.</div>');
    var list = selfShops().slice().sort(function (a, b) {
      var o = { pending: 0, verified: 1, rejected: 2 };
      return (o[a.status] - o[b.status]) || ((b.createdAt || '') < (a.createdAt || '') ? -1 : 1);
    });
    var pill = function (st) { return '<span class="pill ' + (st === 'verified' ? 'green' : st === 'rejected' ? 'red' : 'amber') + '">' + (st === 'pending' ? 'Awaiting verification' : st === 'verified' ? 'Verified' : 'Rejected') + '</span>'; };
    var cards = list.map(function (m) {
      var bw = m.bankWeeks || [];
      var thin = m.weeks.length < E.RULES.minWeeksPaytm && !bw.length;
      var sc = thin ? null : E.scoreMerchant({ segment: m.segment, weeks: m.weeks, bankWeeks: bw.length ? bw : null }, D.cuts);
      var f = E.features(m.weeks);
      var open = ui.reviewing === m.id;
      return '<div class="card" style="gap:10px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><b style="font-size:16px">' + esc(m.owner) + ' · ' + esc(m.shop) + '</b><br><span class="small">' + esc(cap(m.segment)) + (m.area ? ', ' + esc(m.area) : '') + ' · ' + esc(m.id) + (m.createdAt ? ' · registered ' + when(m.createdAt) : '') + '</span></div>' + pill(m.status) + '</div>' +
        '<div class="kv" style="font-size:13px"><span>Sales (self-declared)</span><b>' + m.weeks.length + ' weeks · about ' + inr(f.monthly) + ' a month</b></div>' +
        (bw.length ? '<div class="kv" style="font-size:13px"><span>Bank deposits before Paytm (self-declared, Account Aggregator simulated)</span><b>' + bw.length + ' weeks · about ' + inr(E.features(bw).monthly) + ' a month</b></div>' : '') +
        '<div class="kv" style="font-size:13px"><span>Copilot score (if verified)' + (bw.length ? ', with bank data' : '') + '</span><b>' + (sc ? sc.score + ' / 100 · band ' + sc.band : 'Not enough history') + '</b></div>' +
        '<div class="kv" style="font-size:13px"><span>Years running · need</span><b>' + esc(m.years) + ' years · ' + inr(m.need || 0) + '</b></div>' +
        '<div class="kv" style="font-size:13px"><span>Existing repayments</span><b>' + (m.existingLoan ? inr(m.existingLoan.monthly) + ' a month' : 'None declared') + '</b></div>' +
        (m.status !== 'pending' ? '<div class="small">' + (m.status === 'verified' ? 'Verified' : 'Rejected') + (m.reviewedBy ? ' by ' + esc(m.reviewedBy) : '') + (m.reviewedAt ? ', ' + when(m.reviewedAt) : '') + (m.reviewNote ? ': ' + esc(m.reviewNote) : '') + '</div>' :
          (open
            ? '<div class="small" style="font-weight:600">KYC checks (simulated): PAN, Aadhaar, bank account in the owner\'s name, shop photo. Sales would be matched with Paytm settlement records.</div>' +
              '<label class="field" style="font-size:13px">Note (required to reject)<input class="input" id="revNote" value="' + esc(ui.revNote || '') + '" placeholder="e.g. PAN name does not match the shop owner"></label>' +
              (ui.revErr ? '<div class="note amber">' + esc(ui.revErr) + '</div>' : '') +
              '<div class="row2"><button class="btn" data-act="verifyShop" data-id="' + esc(m.id) + '"' + (ui.busy ? ' disabled' : '') + '>Verify shop</button><button class="btn secondary" data-act="rejectShop" data-id="' + esc(m.id) + '"' + (ui.busy ? ' disabled' : '') + '>Reject</button></div>'
            : '<button class="btn secondary" data-act="review" data-id="' + esc(m.id) + '">Review this shop</button>')) +
        '</div>';
    }).join('');
    return shell('<h1>New merchants</h1><p class="muted">Shops that registered themselves. Paytm verifies each one (KYC) before it can apply; lenders never see a shop that is not verified. Every decision goes into the audit log.</p>' +
      (cards || '<div class="note blue">No shops have registered yet. New merchants register from the merchant app\'s sign-in screen.</div>') +
      '<div class="small">Paytm cannot change a lender\'s decision. Verifying a shop only lets it apply.</div>');
  };

  views.monitor = function () {
    var M = window.MCCMetrics.summary(S.all(), D.lenders, merchantsForMetrics());
    var hrs = function (h) { return h === null ? '–' : h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? h.toFixed(1) + ' h' : (h / 24).toFixed(1) + ' days'; };
    var lakh = function (n) { return n >= 1e5 ? '₹' + (n / 1e5).toFixed(2) + ' lakh' : inr(n); };
    var tile = function (l, v, sub) { return '<div class="card" style="flex:1 1 150px;gap:4px"><span class="small">' + l + '</span><b style="font-size:24px">' + v + '</b><span class="small">' + (sub || '') + '</span></div>'; };
    var lrows = M.lenders.map(function (l) {
      return '<tr><td><b>' + esc(l.name) + '</b></td><td>' + l.applications + '</td><td>' + l.underReview + (l.docsRequested ? ' <span class="small">(' + l.docsRequested + ' awaiting documents)</span>' : '') + '</td><td>' + l.approved + '</td><td>' + l.rejected + '</td><td>' + (l.approvalRatePct === null ? '–' : l.approvalRatePct + '%') + '</td><td>' + hrs(l.avgResponseHours) + '</td></tr>';
    }).join('');
    var orows = function (list) { return list.map(function (g) { return '<tr><td>' + esc(cap(g.group)) + '</td><td>' + g.applications + '</td><td>' + g.decided + '</td><td>' + g.approved + '</td><td>' + (g.approvalRatePct === null ? '–' : g.approvalRatePct + '%') + '</td></tr>'; }).join(''); };
    var otable = function (title, list) { return '<div class="card" style="padding:0;overflow-x:auto"><div style="padding:14px 16px;font-weight:600">' + title + '</div><table class="bo-table" style="min-width:420px"><thead><tr><th>Group</th><th>Applications</th><th>Decided</th><th>Approved</th><th>Approval rate</th></tr></thead><tbody>' + orows(list) + '</tbody></table></div>'; };
    return shell('<h1>Monitoring: applications across all lenders</h1><p class="muted">Read-only. Paytm sources and scores; <b>each lender makes its own decision, and Paytm cannot override it.</b> Figures update from stored applications.</p>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px">' +
      tile('Total applications', M.total) + tile('Under review', M.underReview, M.docsRequested + ' awaiting documents') +
      tile('Approved', M.approved, M.approvedLower + ' at a lower amount') + tile('Rejected', M.rejected) +
      tile('Withdrawn or cancelled', M.withdrawnOrCancelled) + '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px">' +
      tile('Amount applied for', lakh(M.requestedAmount), 'all applications') + tile('Amount approved', lakh(M.approvedAmount), 'approved applications') +
      tile('Average lender response', hrs(M.avgResponseHours), 'from application to decision') +
      tile('Consent records', M.consents.total, M.consents.withdrawn + ' withdrawn · <a href="#compliance">consent log and audit trail</a>') + '</div>' +
      '<div class="card" style="padding:0;overflow-x:auto"><div style="padding:14px 16px;font-weight:600">By lender</div><table class="bo-table"><thead><tr><th>Lender</th><th>Applications</th><th>Under review</th><th>Approved</th><th>Rejected</th><th>Approval rate</th><th>Avg response</th></tr></thead><tbody>' + lrows + '</tbody></table></div>' +
      '<div class="bo-grid2">' + otable('Outcomes by shop type', M.outcomes.segment) + otable('Outcomes by women-led status (self-declared, optional)', M.outcomes.womenLed) + '</div>' +
      '<div class="note blue" style="font-size:12.5px">Women-led status is optional and self-declared. It is used only here, in totals, to spot uneven outcomes. It is never an input to the score or to any offer. With so few demo applications, these rates are illustrations, not evidence.</div>');
  };

  views.compliance = function () {
    var db = S.all(), P = D.population;
    var consents = db.consents.slice().reverse().map(function (c) { return '<tr><td>' + esc(c.id) + '</td><td>' + esc(c.merchantId) + '</td><td>' + esc(c.data) + '</td><td>' + esc(c.language) + '</td><td>' + when(c.at) + '</td><td>' + esc(c.validUntil) + '</td></tr>'; }).join('');
    var audit = db.audit.slice().reverse().slice(0, 40).map(function (e) { return '<tr><td>' + when(e.at) + '</td><td>' + esc(e.actor) + '</td><td>' + esc(e.event) + '</td><td>' + esc(e.detail) + '</td></tr>'; }).join('');
    var fair = function (title, f) {
      return '<div style="display:flex;flex-direction:column;gap:8px"><div class="kv"><b>' + title + '</b><span class="pill ' + (f.flagged ? 'amber' : 'green') + '">' + (f.flagged ? 'Flagged: ' + f.gapPts + '-point gap' : 'Within 10 points') + '</span></div>' +
        f.rows.map(function (r) { return '<div style="display:flex;flex-direction:column;gap:3px"><div class="kv" style="font-size:13px"><span>' + esc(cap(r.group)) + ' (' + r.n + ')</span><b>' + r.eligiblePct + '%</b></div><div class="bar"><i style="width:' + r.eligiblePct + '%"></i></div></div>'; }).join('') + '</div>';
    };
    return shell('<h1>Compliance: consent, audit trail and fairness</h1>' +
      '<div class="bo-grid"><div style="display:flex;flex-direction:column;gap:16px;min-width:0">' +
      '<div class="card" style="padding:0;overflow-x:auto"><div style="padding:14px 16px;font-weight:600">Consent log</div><table class="bo-table"><thead><tr><th>ID</th><th>Merchant</th><th>Data</th><th>Language</th><th>Given</th><th>Valid until</th></tr></thead><tbody>' + consents + '</tbody></table></div>' +
      '<div class="card" style="padding:0;overflow-x:auto"><div style="padding:14px 16px;font-weight:600">Audit trail (newest first)</div><table class="bo-table"><thead><tr><th>When</th><th>Who</th><th>Event</th><th>Detail</th></tr></thead><tbody>' + audit + '</tbody></table></div></div>' +
      '<div class="card"><b style="font-size:15px">Fairness check</b><span class="small">Share of the ' + P.scored + ' synthetic merchants with enough history (of ' + P.merchants + ') eligible for an offer. A gap of 10 points or more is flagged. Overall: ' + P.eligiblePct + '%. Score AUC: ' + P.auc + '.</span>' +
      fair('Business type', P.fairness.segment) + fair('Women-led (self-declared, optional)', P.fairness.womenLed) + fair('Time on Paytm', P.fairness.history) +
      '<div class="small">' + esc(P.fairness.history.note) + '</div>' +
      '<div class="note blue" style="font-size:12.5px"><b>Scoring inputs:</b> ' + esc(P.scoringInputs) + '</div>' +
      '<div class="note amber" style="font-size:12.5px">The business-type gap is driven by the sales-level factor: bigger shops score higher. Review before any real use.</div>' +
      (SB ? '<div class="small">Shared database: to restart the demo data, run supabase/seed.sql again in Supabase.</div>' : '<button class="btn secondary" data-act="reset">Reset demo data (this browser)</button>') + '</div></div>');
  };

  views.revenue = function () {
    var s = ui.rev;
    var lakh = function (n) { return n >= 1e7 ? '₹' + (n / 1e7).toFixed(2) + ' crore' : '₹' + (n / 1e5).toFixed(1) + ' lakh'; };
    var loans = Math.round(s.merchants * s.takeup / 100), disbursed = loans * s.avg, repaid = disbursed * 1.06;
    var sourcing = disbursed * s.fee / 100, collection = repaid * s.coll / 100, total = sourcing + collection;
    var knob = function (k, label, min, max, step, shown, note) {
      return '<div style="display:flex;flex-direction:column;gap:6px"><div class="kv"><span>' + label + '</span><b>' + shown + '</b></div><input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + s[k] + '" data-knob="' + k + '" aria-label="' + label + '"><span class="small">' + note + '</span></div>';
    };
    var tile = function (l, v, sub, col) { return '<div class="card" style="flex:1 1 150px;gap:4px"><span class="small">' + l + '</span><b style="font-size:24px;color:' + col + '">' + v + '</b><span class="small">' + sub + '</span></div>'; };
    var stream = function (n, v, p, col, how) { return '<div style="display:flex;flex-direction:column;gap:4px"><div class="kv"><span>' + n + '</span><b>' + lakh(v) + '</b></div><div class="bar" style="height:10px"><i style="width:' + p + '%;background:' + col + '"></i></div><span class="small">' + how + '</span></div>'; };
    var mine = S.all().applications.filter(function (a) { return a.status === S.STATUS.approved || a.status === S.STATUS.approvedLower; });
    var realFee = mine.reduce(function (x, a) { return x + (a.approvedAmount || a.amount) * s.fee / 100; }, 0);
    return shell('<h1>How Paytm earns from the copilot</h1><p class="muted">Move the assumptions to see revenue from a synthetic Mumbai pilot. All rates are assumed, not Paytm\'s actual figures.</p>' +
      '<div class="bo-grid rev"><div class="card" style="gap:16px"><b>Assumptions</b>' +
      knob('merchants', 'Eligible merchants in the pilot', 2000, 50000, 1000, s.merchants.toLocaleString('en-IN'), D.population.eligiblePct + '% of synthetic merchants were eligible') +
      knob('takeup', 'Share who take a loan', 2, 25, 1, s.takeup + '%', 'Assumed take-up') +
      knob('avg', 'Average loan size', 25000, 200000, 5000, inr(s.avg), 'Assumed') +
      knob('fee', 'Sourcing fee paid by lender', 0.5, 4, 0.5, s.fee + '% of loan', 'Assumed, same for every lender') +
      knob('coll', 'Collection fee on repayments', 0, 1.5, 0.25, s.coll + '%', 'Assumed, for collecting from Paytm settlements') + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:16px;min-width:0"><div style="display:flex;flex-wrap:wrap;gap:12px">' +
      tile('Loans sourced', loans.toLocaleString('en-IN'), 'per pilot cycle', 'var(--ink)') + tile('Money lent by lenders', lakh(disbursed), 'stays on lender books', 'var(--ink)') +
      tile('Paytm revenue', lakh(total), 'sourcing + collection', 'var(--green)') + tile('Per loan', inr(loans ? total / loans : 0), 'average', 'var(--blue)') + '</div>' +
      '<div class="card"><b>Revenue streams</b>' + stream('Sourcing fee from lenders', sourcing, total ? Math.round(sourcing / total * 100) : 0, 'var(--blue)', 'Paid by the lender for each loan the copilot sources and scores') +
      stream('Collection fee on repayments', collection, total ? Math.round(collection / total * 100) : 0, 'var(--amber)', 'For deducting repayments from Paytm settlements') +
      '<div class="small" style="border-top:1px solid var(--line-2);padding-top:8px">From this demo\'s queue: ' + mine.length + ' approved loan' + (mine.length === 1 ? '' : 's') + ', about ' + inr(realFee) + ' in sourcing fees at ' + s.fee + '%.</div></div>' +
      '<div class="bo-grid2"><div class="card"><b>Gains not counted above</b><span class="small" style="font-size:13px;color:var(--ink-2)">• Merchants join and stay on Paytm, because their payment record is what gets them credit.<br>• Repayments taken from Paytm settlements keep payment volume on Paytm.<br>• Each borrower is a lead for other Paytm products, such as a payment device or shop insurance.</span></div>' +
      '<div class="card"><b>Guardrails that protect this revenue</b><span class="small" style="font-size:13px;color:var(--ink-2)">• The lender pays the sourcing fee; the merchant pays Paytm nothing.<br>• The same fee rate for every lender, so offers are ranked by APR only, with no steering.<br>• Fees are disclosed in each Key Fact Statement, so trust and repeat borrowing hold up.</span></div></div></div></div>');
  };

  function render() {
    var v = view();
    if (v !== 'signin' && !user()) { location.hash = 'signin'; return; }
    if (v === 'signin' && user()) { location.hash = USERS[user()].home; return; }
    if (v !== 'signin' && USERS[user()].views.indexOf(v) < 0) { location.hash = USERS[user()].home; return; } // each role sees only its own pages
    root.innerHTML = views[v]();
  }

  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    var act = el.getAttribute('data-act');
    if (act === 'signin') { var u = el.getAttribute('data-u'); setUser(u); S.log(u, 'Signed in to back office', USERS[u].role); location.hash = USERS[u].home; }
    if (act === 'signout') { setUser(null); ui.pickUser = null; ui.loginError = ''; S.signOut(); location.hash = 'signin'; render(); }
    if (act === 'pickUser' && ui.pickUser !== el.getAttribute('data-u')) { ui.pickUser = el.getAttribute('data-u'); ui.loginError = ''; render(); var pw = document.getElementById('pw'); if (pw) pw.focus(); }
    if (act === 'sbSignin') {
      var k = el.getAttribute('data-u'), pwv = (document.getElementById('pw') || {}).value || '';
      if (!pwv) { ui.loginError = 'Enter the password.'; render(); return; }
      ui.busy = true; ui.loginError = ''; render();
      S.signIn(USERS[k].email, pwv).then(function (p) {
        ui.busy = false;
        var key = p && keyForEmail(p.email);
        if (!key || p.role === 'merchant') { ui.loginError = 'This account cannot use the back office.'; S.signOut(); render(); return; }
        setUser(key); S.log(key, 'Signed in to back office', USERS[key].role); location.hash = USERS[key].home; render();
      }).catch(function (err) { ui.busy = false; ui.loginError = 'Sign-in failed: ' + ((err && err.message) || err); render(); });
    }
    if (act === 'pick') { ui.picked = el.getAttribute('data-id'); ui.action = null; ui.err = []; ui.preview = null; ui.lowAmt = ''; render(); }
    if (act === 'mode') { ui.action = ui.action === el.getAttribute('data-v') ? null : el.getAttribute('data-v'); ui.err = []; ui.preview = null; render(); }
    var app = function () { return S.all().applications.filter(function (x) { return x.id === ui.picked; })[0]; };
    var me = function () { return { by: user(), byName: USERS[user()].name + ', ' + lenderById(USERS[user()].lenderId).name }; };
    var done = function (a, status, changes, entry, logText) {
      S.act(a.id, Object.assign({ status: status, decidedBy: USERS[user()].name, decidedAt: S.now() }, changes || {}), Object.assign(me(), entry));
      S.log(user(), entry.title + ' ' + a.id + ' (' + a.merchantId + ')', logText || entry.text || '');
      ui.action = null; ui.err = []; ui.preview = null; ui.lowAmt = ''; render();
    };
    if (act === 'doFull') {
      var a1 = app(), c1 = check(a1, a1.amount);
      if (!c1.ok) { ui.err = c1.problems; render(); return; }
      done(a1, S.STATUS.approved, { approvedAmount: a1.amount, approvedEach: Math.round(c1.quote.each) }, { title: 'Approved ' + inr(a1.amount), text: inr(c1.quote.each) + (a1.mode === 'weekly' ? ' a week' : ' a day') + '; ' + lenderById(a1.lenderId).name + ' will pay into your bank account', toMerchant: true });
    }
    if (act === 'checkLower') {
      ui.lowAmt = (document.getElementById('lowAmt') || {}).value || '';
      var a2 = app(), v = parseInt(String(ui.lowAmt).replace(/[^0-9]/g, ''), 10);
      ui.preview = check(a2, v);
      if (ui.preview.ok && v >= a2.amount) ui.preview = { ok: false, problems: ['For the full amount, use "Approve ' + inr(a2.amount) + '". A lower approval must be below it.'] };
      render();
    }
    if (act === 'doLower') {
      var a3 = app(), q3 = ui.preview.quote;
      done(a3, S.STATUS.approvedLower, { approvedAmount: q3.amount, approvedEach: Math.round(q3.each) }, { title: 'Approved a lower amount: ' + inr(q3.amount), text: 'You applied for ' + inr(a3.amount) + '. Repayment ' + inr(q3.each) + (a3.mode === 'weekly' ? ' a week' : ' a day') + ', APR ' + q3.apr.toFixed(1) + '%. You can cancel free within the cooling-off period.', toMerchant: true });
    }
    if (act === 'doReject') {
      var reason = (document.getElementById('rejReason') || {}).value, note = ((document.getElementById('rejNote') || {}).value || '').trim();
      if (!reason) { ui.err = ['Choose a reason. A rejection must have one.']; render(); return; }
      if (/^Other/.test(reason) && !note) { ui.err = ['Explain the reason in the note when you choose Other.']; render(); return; }
      done(app(), S.STATUS.rejected, { rejectReason: reason }, { title: 'Rejected', text: reason + (note ? '. ' + note : ''), toMerchant: true });
    }
    if (act === 'doDocs') {
      var picked = Array.prototype.map.call(root.querySelectorAll('.docck:checked'), function (c) { return DOCS[Number(c.value)]; });
      var dn = ((document.getElementById('docNote') || {}).value || '').trim();
      if (!picked.length) { ui.err = ['Tick at least one document.']; render(); return; }
      var a5 = app();
      S.act(a5.id, { status: S.STATUS.docs, docsRequested: picked }, Object.assign(me(), { title: 'Documents requested', text: picked.join('; ') + (dn ? '. ' + dn : ''), toMerchant: true }));
      S.log(user(), 'Documents requested ' + a5.id + ' (' + a5.merchantId + ')', picked.join('; '));
      ui.action = null; ui.err = []; render();
    }
    if (act === 'doRemark') {
      var txt = ((document.getElementById('remark') || {}).value || '').trim();
      if (!txt) { ui.err = ['Write the remark first.']; render(); return; }
      var a6 = app();
      S.act(a6.id, {}, Object.assign(me(), { title: 'Remark', text: txt, toMerchant: false }));
      ui.action = null; ui.err = []; render();
    }
    if (act === 'reset') { S.reset(); render(); }
    if (act === 'review') { ui.reviewing = el.getAttribute('data-id'); ui.revNote = ''; ui.revErr = ''; render(); }
    if (act === 'verifyShop' || act === 'rejectShop') {
      var sid = el.getAttribute('data-id'), note = ((document.getElementById('revNote') || {}).value || '').trim();
      ui.revNote = note;
      if (act === 'rejectShop' && !note) { ui.revErr = 'A rejection needs a reason, so the merchant knows what to fix.'; render(); return; }
      ui.busy = true; ui.revErr = ''; render();
      S.reviewMerchant(sid, act === 'verifyShop' ? 'verified' : 'rejected', note).then(function () {
        ui.busy = false; ui.reviewing = null; ui.revNote = ''; render();
      }).catch(function (err) { ui.busy = false; ui.revErr = (err && err.message) || String(err); render(); });
    }
  });
  root.addEventListener('input', function (e) {
    var k = e.target.getAttribute('data-knob'); if (!k) return;
    ui.rev[k] = Number(e.target.value); render();
    var again = root.querySelector('[data-knob="' + k + '"]'); if (again) again.focus();
  });
  window.addEventListener('hashchange', render);
  S.on('error', function (e) { ui.err = ['Not saved to the shared database (' + e.label + '): ' + e.message]; render(); });
  if (SB) {
    // Pick up an existing sign-in, then keep the screen up to date with other people's changes.
    setUser(null);
    S.restore().then(function (p) { var key = p && keyForEmail(p.email); if (key && p.role !== 'merchant') setUser(key); render(); }).catch(function () { render(); });
    setInterval(function () { if (user() && !ui.action) S.refresh().then(render).catch(function () {}); }, 15000);
    window.addEventListener('focus', function () { if (user()) S.refresh().then(render).catch(function () {}); });
  }
  render();
})();
