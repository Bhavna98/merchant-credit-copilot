/*
 * Merchant app: opening screen -> language -> shop -> consent -> (bank data) -> sales -> score -> offers -> KFS -> applied.
 * Every number comes from js/engine.js run on the merchant's weekly sales in js/data.js.
 */
(function () {
  'use strict';
  var E = window.MCCEngine, D = window.MCC_DATA, S = window.MCCStore, I = window.MCCi18n;
  var root = document.getElementById('app');

  var LOGO = function (size, onBlue) {
    var bg = onBlue ? '#FFFFFF' : '#1F5FBF', fg = onBlue ? '#1F5FBF' : '#FFFFFF';
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 40 40" role="img" aria-label="Merchant Credit Copilot logo">' +
      '<rect width="40" height="40" rx="10" fill="' + bg + '"/><rect x="8" y="22" width="6" height="10" rx="1.5" fill="' + fg + '"/>' +
      '<rect x="17" y="17" width="6" height="15" rx="1.5" fill="' + fg + '"/><rect x="26" y="12" width="6" height="20" rx="1.5" fill="' + fg + '"/>' +
      '<path d="M8 16 L18 10 L25 13 L32 6" fill="none" stroke="#F2B233" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="32" cy="6" r="2.6" fill="#F2B233"/></svg>';
  };

  // ---------- helpers ----------
  function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  function pct(x, d) { return (x * 100).toFixed(d === undefined ? 0 : d) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // Supabase mode: the signed-in merchant's profile and sales come from the database (merchantsFromDb).
  // Local mode, and "Try your own shop": from js/data.js.
  function allMerchants() { return (D.merchantsFromDb || []).concat(D.merchants.filter(function (m) { return S.mode() !== 'supabase' || m.id === 'own'; })); }
  function merchant() { return allMerchants().filter(function (m) { return m.id === st.mid; })[0]; }
  var SB = S.mode() === 'supabase';
  function t(key, vars) { return I.t(st.lang, key, vars); }
  var LOC = { en: 'en-IN', hi: 'hi-IN', mr: 'mr-IN', bn: 'bn-IN' };
  function loc() { return LOC[st.lang] || 'en-IN'; }
  function monthYear(txt) { var d = new Date('1 ' + txt); return isNaN(d) ? txt : d.toLocaleDateString(loc(), { month: 'long', year: 'numeric' }); }
  function dayDate(txt) { var d = new Date(txt); return isNaN(d) ? txt : d.toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }); }
  function consentText(c) {
    var n = (String(c.data).match(/(\d+) weeks/) || [])[1];
    return t(n ? 'recWeeks' : 'recSales', { n: n }) + (/bank/i.test(c.data) ? t('recBank') : '');
  }
  // Titles written by the system are translated; free text written by a lender is shown as written.
  function histTitle(x) {
    var m;
    if ((m = /^Approved a lower amount: (.*)$/.exec(x))) return t('hApprovedLower', { amount: m[1] });
    if ((m = /^Approved (?:₹|Rs )(.*)$/.exec(x))) return t('hApproved', { amount: '₹' + m[1] });
    if ((m = /^Withdrawn: consent (\S+) was withdrawn$/.exec(x))) return t('hConsentWithdrawn', { id: m[1] });
    var map = { 'Rejected': 'hRejected', 'Documents requested': 'hDocsReq', 'Documents sent': 'hDocsSent', 'Cancelled by you in cooling-off': 'hCancelled', 'Withdrawn by you': 'hWithdrawn' };
    return map[x] ? t(map[x]) : x;
  }
  function histText(x) { return x === 'No fee or penalty' ? t('hNoFee') : x === 'Simulated upload' ? t('hSimUpload') : x; }
  // "Try your own shop" never writes to the shared database: the figures stay on this device.
  function ownShared() { return SB && st.mid === 'own'; }
  function log() { if (!ownShared()) S.log.apply(S, arguments); }
  function seg(x) { return t('seg_' + x); }
  function segC(x) { return t('segC_' + x); }
  function stLabel(x) { return t('st_' + x); }
  function per(amount, mode) { return t(mode === 'weekly' ? 'aWeek' : 'aDay', { amount: amount }); }
  function remember() { try { localStorage.setItem('mcc_app_state', JSON.stringify({ mid: st.mid, lang: st.lang })); } catch (e) {} }

  // ---------- state ----------
  var st = { screen: 'splash', history: [], lang: 'en', mid: 'sunita', loanOverride: null, regOverride: null, bankAdded: false, mode: 'daily', need: null, stabLevel: null, showWhy: false, offer: null, appId: null, understood: false };
  try { var saved = JSON.parse(localStorage.getItem('mcc_app_state') || '{}'); if (saved.mid) st.mid = saved.mid; } catch (e) {} // every visit starts in English; the merchant picks a language each time

  function resetJourney() { st.loanOverride = null; /* st.own is kept */ st.regOverride = null; st.bankAdded = false; st.mode = 'daily'; st.need = null; st.stabLevel = null; st.showWhy = false; st.offer = null; st.appId = null; st.understood = false; }
  function go(screen) { st.history.push(st.screen); st.screen = screen; render(); window.scrollTo(0, 0); }
  function back() { st.screen = st.history.pop() || 'lang'; render(); window.scrollTo(0, 0); }

  function existingMonthly() {
    var m = merchant();
    var has = st.loanOverride === null ? !!m.existingLoan : st.loanOverride;
    return has && m.existingLoan ? m.existingLoan.monthly : 0;
  }
  function scored() {
    var m = merchant();
    return E.scoreMerchant({ segment: m.segment, weeks: m.weeks, bankWeeks: st.bankAdded ? m.bankWeeks : null }, D.cuts);
  }
  function isThin() { var m = merchant(); return m.weeks.length < E.RULES.minWeeksPaytm; }
  function offers() {
    var m = merchant();
    return E.buildOffers(scored(), D.lenders, { need: st.need || m.need, existingMonthly: existingMonthly(), mode: st.mode });
  }

  // ---------- frame ----------
  var STEP = { shop: 1, consent: 2, bank: 2, sales: 3, score: 4, offers: 5, kfs: 5 };
  function frame(inner, opts) {
    opts = opts || {};
    var n = STEP[st.screen];
    var steps = '';
    if (n) { for (var i = 1; i <= 5; i++) steps += '<span class="' + (i <= n ? 'on' : '') + '"></span>'; }
    return '<div class="banner">' + t('banner') + ' · <b>' + t(S.mode() === 'supabase' ? 'modeShared' : 'modeOffline') + '</b></div>' +
      '<div class="top"><div class="toprow">' +
      (opts.noBack ? '<span></span>' : '<button class="back" data-act="back">' + t('back') + '</button>') +
      '<button class="lang-tag" data-act="changeLang" aria-label="' + t('chooseLang') + '">' + t('shownIn', { lang: I.native(st.lang) }) + ' ▾</button></div>' +
      (n ? '<div class="steps" aria-hidden="true">' + steps + '</div><div class="stepnote">' + t('step', { n: n }) + '</div>' : '') +
      '</div><main class="body">' + inner + '</main>';
  }

  // ---------- screens ----------
  var screens = {};

  screens.splash = function () {
    return '<button class="splash" data-act="go" data-to="lang" aria-label="Open Merchant Credit Copilot">' +
      '<div class="logo-wrap">' + LOGO(104, true) + '</div>' +
      '<div class="name">Merchant Credit Copilot</div><div class="tag">PayTM for Business</div>' +
      '<div class="dots" aria-hidden="true"><span></span><span></span><span></span></div>' +
      '<div class="tag" style="font-size:13px">' + t('tap') + '</div>' +
      '<div class="tag" style="font-size:11px;opacity:.8;margin-top:24px;text-align:center;max-width:300px">' + t('splashNote') + '</div></button>';
  };

  screens.lang = function () {
    var list = I.langs.map(function (l) {
      return '<button class="langbtn" data-act="lang" data-lang="' + l[0] + '">' + l[1] + ' <span>' + l[2] + '</span></button>';
    }).join('');
    return frame('<div style="display:flex;flex-direction:column;gap:12px;padding-top:12px">' + LOGO(56) +
      '<h1 style="font-size:28px">Merchant Credit <span style="color:var(--blue)">Copilot</span></h1>' +
      '<p class="muted">' + t('tagline') + '</p></div>' +
      '<h2>' + t('chooseLang') + '</h2><div style="display:flex;flex-direction:column;gap:10px">' + list + '</div>', { noBack: true });
  };

  screens.shop = function () {
    var m = merchant();
    var hasLoan = st.loanOverride === null ? !!m.existingLoan : st.loanOverride;
    var reg = st.regOverride || (m.registration.indexOf('GST') === 0 ? 'GST' : m.registration.indexOf('Udyam') === 0 ? 'Udyam' : 'Not yet');
    var chip = function (on, act, val, label) { return '<button class="chip' + (on ? ' on' : '') + '" data-act="' + act + '" data-val="' + val + '">' + label + '</button>'; };
    var regNote = reg === 'Not yet' ? t('regNoteNone') : t('regNoteHas', { reg: reg });
    return frame(
      accountBar(m) + shopStatus(m) +
      '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('shopTitle') + '</h1><p class="muted">' + t(m.selfRegistered ? 'shopSubSelf' : 'shopSub') + '</p></div>' +
      '<div class="card tint"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><b style="font-size:17px">' + esc(m.shop) + '</b><br><span class="muted" style="font-size:13.5px">' + esc(m.owner) + ' · ' + segC(m.segment) + ', ' + esc(m.area) + '</span></div><span class="pill' + (m.selfRegistered ? ' amber' : '') + '">' + t(m.selfRegistered ? 'pillSelf' : 'fromPaytm') + '</span></div>' +
      (m.id === 'own' ? '<div style="font-size:13.5px">' + t('ownDataLine', { n: m.weeks.length }) + (m.estimated ? t('estimated') : '') + '</div></div>' : '<div style="font-size:13.5px">' + (m.selfRegistered ? t('selfDeclaredLine', { since: esc(monthYear(m.paytmSince)), n: m.weeks.length }) : t('onPaytmSince', { since: esc(monthYear(m.paytmSince)), n: m.weeks.length })) + '</div></div>') +
      '<label class="field">' + t('qYears') + '<input class="input" id="years" inputmode="numeric" value="' + m.years + '"><span class="small" style="font-weight:400">' + t('hYears') + '</span></label>' +
      '<label class="field">' + t('qNeed') + '<input class="input" id="need" inputmode="numeric" value="' + (st.need || m.need) + '"></label>' +
      '<label class="field">' + t('qPurpose') + '<input class="input" id="purpose" value="' + esc(m.purpose || '') + '" placeholder="' + t('ownPurpose') + '"></label>' +
      '<div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2)">' + t('qLoans') + '<div class="chips">' + chip(!hasLoan, 'loan', 'no', t('no')) + chip(hasLoan, 'loan', 'yes', t('yes')) + '</div>' +
      (hasLoan ? (m.existingLoan ? '<div class="note blue"><b>' + (m.existingLoan.amount ? t('loanOf', { what: esc(m.existingLoan.what), amount: inr(m.existingLoan.amount) }) : esc(m.existingLoan.what)) + '</b><br>' + t('loanRepaying', { amount: inr(m.existingLoan.monthly) }) + '</div>' : '<div class="note blue">' + t('loanNone') + '</div>') : '') +
      '<span class="small" style="font-weight:400">' + t('loanNote') + '</span></div>' +
      '<div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2)">' + t('qReg') + ' <span style="font-weight:400;color:var(--ink-4)">' + t('optional') + '</span><div class="chips">' + chip(reg === 'GST', 'reg', 'GST', 'GST') + chip(reg === 'Udyam', 'reg', 'Udyam', 'Udyam') + chip(reg === 'Not yet', 'reg', 'Not yet', t('notYet')) + '</div><span class="small" style="font-weight:400">' + regNote + '</span></div>' +
      '<button class="btn" data-act="toConsent">' + t('yesContinue') + '</button>' +
      '<p class="small">' + t('profileNote') + '</p>'
    );
  };

  // Self-registered shops: where Paytm's verification stands.
  function shopStatus(m) {
    if (!m.selfRegistered) return '';
    if (m.status === 'pending') return '<div class="note blue"><b>' + t('stPendingTitle') + '</b><br>' + t('pendingNote') + '</div>';
    if (m.status === 'rejected') return '<div class="note amber"><b>' + t('stRejectedTitle') + '</b><br>' + t('rejectedNote', { reason: esc(m.reviewNote || '') }) + '</div>';
    return '<div class="note green"><b>' + t('stVerifiedTitle') + '</b><br>' + t('verifiedNote') + '</div>';
  }
  function canApply(m) { return !m.selfRegistered || m.status === 'verified'; }
  function accountBar(m) {
    var mine = S.all().applications.filter(function (a) { return a.merchantId === m.id; });
    var news = mine.filter(function (a) { return a.status === S.STATUS.docs || a.status === S.STATUS.approved || a.status === S.STATUS.approvedLower || a.status === S.STATUS.rejected; }).length;
    return '<div class="row2" style="align-items:center;justify-content:space-between;font-size:13px;flex-wrap:wrap"><span class="muted" style="font-size:13px">' + t(m.selfRegistered ? 'signedInReal' : 'signedIn', { name: esc(m.owner) }) + '</span>' +
      '<span style="display:flex;gap:12px"><a href="#" data-act="go" data-to="myapps">' + t('myApps') + (mine.length ? ' (' + mine.length + ')' : '') + (news ? ' <span class="pill amber" style="font-size:11px">' + t(news > 1 ? 'updateN' : 'update1', { n: news }) + '</span>' : '') + '</a>' +
      '<a href="#" data-act="signout">' + t('switchAcct') + '</a></span></div>';
  }

  screens.login = function () {
    if (SB) {
      var accts = D.accounts.filter(function (x) { return x.role === 'merchant'; }).map(function (x) {
        var on = st.pickEmail === x.email;
        return '<div class="who' + (on ? ' on' : '') + '" style="cursor:pointer" data-act="pick" data-val="' + esc(x.email) + '"><b>' + esc(x.name) + '</b><span>' + esc(x.email) + '</span>' +
          (on ? '<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px"><input class="input" id="pw" type="password" autocomplete="current-password" placeholder="' + t('password') + '" aria-label="' + t('password') + ' · ' + esc(x.name) + '">' +
            '<button class="btn" data-act="sbLogin" data-val="' + esc(x.email) + '"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? t('signingIn') : t('signIn')) + '</button></div>' : '') + '</div>';
      }).join('');
      return frame('<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('loginTitle') + '</h1>' +
        '<p class="muted">' + t('loginSubSB') + '</p></div>' +
        (st.loginError ? '<div class="note amber">' + esc(st.loginError) + '</div>' : '') +
        '<div style="display:flex;flex-direction:column;gap:10px">' + accts + '</div>' +
        '<div class="card tint"><b>' + t('regAsk') + '</b><span class="small">' + t('regAskSub') + '</span><button class="btn" data-act="regStart">' + t('regBtn') + '</button></div>' +
        '<button class="btn secondary" data-act="go" data-to="own">' + t('tryOwnSB') + '</button>');
    }
    var acct = D.merchants.map(function (x) {
      var monthly = E.features((x.bankWeeks || []).concat(x.weeks)).monthly;
      var sub = x.id === 'own' ? t('acctOwn') : (x.weeks.length < E.RULES.minWeeksPaytm ? t('acctThin', { n: x.weeks.length }) : t('acctLine', { years: x.years, monthly: inr(monthly) }) + (x.existingLoan ? t('acctLoan') : ''));
      return '<button class="who' + (x.id === st.mid ? ' on' : '') + '" data-act="login" data-val="' + x.id + '"><b>' + esc(x.owner) + ' · ' + esc(x.shop) + '</b><span>' + segC(x.segment) + ', ' + esc(x.area) + ' · ' + sub + '</span></button>';
    }).join('');
    return frame('<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('loginTitle') + '</h1>' +
      '<p class="muted">' + t('loginSubLocal') + '</p></div>' +
      '<div style="display:flex;flex-direction:column;gap:10px">' + acct + '</div>' +
      '<button class="btn secondary" data-act="go" data-to="own">' + t('tryOwn') + '</button>');
  };

  // Status shown to the merchant, with what it means for them.
  function statusPill(stt) {
    var c = stt === S.STATUS.approved || stt === S.STATUS.approvedLower ? 'green' : stt === S.STATUS.rejected ? 'red' : stt === S.STATUS.docs ? 'amber' : S.isOpen(stt) ? '' : 'grey';
    return '<span class="pill ' + c + '">' + esc(stLabel(stt)) + '</span>';
  }

  screens.myapps = function () {
    var m = merchant(), db = S.all();
    var apps = db.applications.filter(function (a) { return a.merchantId === m.id; }).slice().reverse();
    var cards = apps.map(function (a) {
      var shown = (a.history || []).filter(function (h) { return h.toMerchant; });
      var hist = shown.map(function (h) { return '<li><b>' + esc(histTitle(h.title)) + '</b>' + (h.text ? ': ' + esc(histText(h.text)) : '') + ' <span class="small">(' + new Date(h.at).toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ')</span></li>'; }).join('');
      var approvedAmt = a.approvedAmount && a.approvedAmount !== a.amount ? '<div class="kv"><span>' + t('approvedAmount') + '</span><b>' + inr(a.approvedAmount) + ' (' + per(inr(a.approvedEach), a.mode) + ')</b></div>' : '';
      var actions = '';
      if (a.status === S.STATUS.docs) actions += '<button class="btn" data-act="docsSent" data-id="' + a.id + '">' + t('sendDocs') + '</button>';
      if (S.isOpen(a.status) || a.status === S.STATUS.approved || a.status === S.STATUS.approvedLower) actions += '<button class="btn secondary" data-act="cancelApp" data-id="' + a.id + '">' + (S.isOpen(a.status) ? t('withdrawApp') : t('cancelBtn')) + '</button>';
      return '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><b style="font-size:16px">' + esc(a.lender) + ' · ' + inr(a.amount) + '</b><br><span class="small">' + t('appMeta', { id: a.id, cid: esc(a.consentId) }) + '</span></div>' + statusPill(a.status) + '</div>' +
        '<div class="table"><div class="kv"><span>' + t('repayApplied') + '</span><b>' + per(inr(a.each), a.mode) + ' · APR ' + a.apr + '%</b></div>' + approvedAmt + '</div>' +
        (hist ? '<div style="font-size:13.5px"><b>' + t('fromLender', { lender: esc(a.lender) }) + '</b><ul style="margin:6px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:4px">' + hist + '</ul><div class="small" style="margin-top:4px">' + (st.lang === 'en' ? '' : t('lenderMsgNote')) + '</div></div>' : '<div class="small">' + t('noDecision', { lender: esc(a.lender) }) + '</div>') +
        actions + '</div>';
    }).join('');
    var consents = db.consents.filter(function (c) { return c.merchantId === m.id; }).slice().reverse().map(function (c) {
      return '<div class="kv" style="align-items:center"><span>' + esc(c.id) + ' · ' + esc(consentText(c)) + (c.withdrawnAt ? ' · <b>' + t('withdrawn') + '</b>' : ' · ' + t('validUntil', { date: esc(dayDate(c.validUntil)) })) + '</span>' +
        (c.withdrawnAt ? '' : '<button class="mini no" data-act="withdraw" data-id="' + c.id + '">' + t('withdraw') + '</button>') + '</div>';
    }).join('');
    return frame(accountBar(m) + '<h1>' + t('myAppsTitle') + '</h1>' +
      (cards || '<div class="note blue">' + t('noApps') + '</div>') +
      '<div class="card"><b>' + t('myConsents') + '</b>' + (consents || '<div class="small">' + t('noneGiven') + '</div>') +
      '<div class="small">' + t('withdrawNote') + '</div></div>' +
      '<button class="btn secondary" data-act="restart">' + t('backToShop') + '</button>');
  };

  screens.consent = function () {
    var m = merchant();
    var row = function (k, v) { return '<div class="kv" style="flex-direction:column;gap:2px"><span style="font-size:12.5px">' + t(k) + '</span><b style="text-align:left;font-weight:500">' + t(v) + '</b></div>'; };
    return frame(
      '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('consentTitle') + '</h1><p class="muted">' + esc(m.shop) + ', ' + esc(m.area) + ' · ' + t('consentSub') + '</p></div>' +
      '<div class="card">' + row('cData', 'cDataV') + row('cPurpose', 'cPurposeV') + row('cWith', 'cWithV') + row('cValid', 'cValidV') + '</div>' +
      '<p class="small">' + t('consentLsp') + '</p>' +
      (st.declined ? '<div class="note amber">' + t('declined') + ' <a href="#" data-act="restart">' + t('backToStart') + '</a></div>' :
        '<div class="row2"><button class="btn secondary" data-act="decline">' + t('decline') + '</button><button class="btn" data-act="agree">' + t('agree') + '</button></div>')
    );
  };

  screens.bank = function () {
    var m = merchant();
    return frame(
      '<div style="display:flex;flex-direction:column;gap:6px"><div class="small">' + esc(m.owner) + ' · ' + segC(m.segment) + ', ' + esc(m.area) + '</div><h1>' + t('thinTitle') + '</h1>' +
      '<p class="muted">' + t('bankSub', { n: m.weeks.length, need: E.RULES.minWeeksPaytm }) + '</p></div>' +
      (st.bankLater ? '<div class="note amber">' + t('bankLater') + ' <a href="#" data-act="restart">' + t('backToStart') + '</a></div>' :
        '<div class="card tint"><b>' + t('bankConsentTitle') + '</b>' +
        '<div class="kv"><span>' + t('kData') + '</span><b>' + t('bankData', { n: m.bankWeeks.length }) + '</b></div>' +
        '<div class="kv"><span>' + t('kThrough') + '</span><b>' + t('bankThrough') + '</b></div>' +
        '<div class="kv"><span>' + t('kPurpose') + '</span><b>' + t('bankPurpose') + '</b></div><div class="kv"><span>' + t('kValid') + '</span><b>' + t('days90') + '</b></div></div>' +
        '<div class="row2"><button class="btn secondary" data-act="bankNo">' + t('notNow') + '</button><button class="btn" data-act="bankYes">' + t('addBank') + '</button></div>')
    );
  };

  screens.sales = function () {
    var m = merchant(), s = scored(), f = s.features;
    var weeks = (st.bankAdded ? m.bankWeeks : []).concat(m.weeks);
    var max = Math.max.apply(null, weeks.map(function (w) { return w.sales; }));
    var W = 340, H = 150, bw = W / weeks.length;
    var bars = weeks.map(function (w, i) {
      var h = Math.max(2, w.sales / max * (H - 10));
      var col = w.source === 'bank' ? '#9AA3AF' : '#1F5FBF';
      return '<rect x="' + (i * bw + 0.5).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(1, bw - 1.5).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1" fill="' + col + '"><title>' + w.week + ': ' + inr(w.sales) + '</title></rect>';
    }).join('');
    var weak = s.uneven ? '<line x1="0" x2="' + W + '" y1="' + (H - f.weakWeek / max * (H - 10)).toFixed(1) + '" y2="' + (H - f.weakWeek / max * (H - 10)).toFixed(1) + '" stroke="#C98A00" stroke-dasharray="4 3"/>' : '';
    var swings = t(f.cv < 0.10 ? 'stab3' : f.cv < 0.14 ? 'stab2' : f.cv < 0.20 ? 'stab1' : 'stab0');
    return frame(
      '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('salesTitle') + '</h1><p class="muted">' + t('weeklyTotals', { from: weeks[0].week, to: weeks[weeks.length - 1].week }) + '</p></div>' +
      '<div class="card"><svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + t('chartLabel', { n: weeks.length }) + '">' + bars + weak + '</svg>' +
      '<div class="legend"><span><i style="background:#1F5FBF"></i>' + t('legPaytm') + '</span>' + (st.bankAdded ? '<span><i style="background:#9AA3AF"></i>' + t('legBank') + '</span>' : '') + (s.uneven ? '<span><i style="background:#C98A00"></i>' + t('legWeak', { amount: inr(f.weakWeek) }) + '</span>' : '') + '</div></div>' +
      '<div class="table"><div class="kv"><span>' + t('kMonthly') + '</span><b>' + inr(f.monthly) + '</b></div><div class="kv"><span>' + t('kGrowth') + '</span><b>' + (f.growth >= 0 ? '+' : '') + pct(f.growth) + '</b></div>' +
      '<div class="kv"><span>' + t('kZero') + '</span><b>' + pct(f.zeroShare, 1) + '</b></div><div class="kv"><span>' + t('kSwings') + '</span><b>' + swings + '</b></div>' +
      '<div class="kv"><span>' + t('kCustomers') + '</span><b>' + (f.payers === null ? t('notProvided') : Math.round(f.payers)) + '</b></div></div>' +
      '<button class="btn" data-act="go" data-to="score">' + t('seeScore') + '</button>'
    );
  };

  var STAB_PTS = [3, 10, 18, 25];
  function stabWord(i) { return t('stab' + i); }
  function reasons(s) {
    var f = s.features, out = { helped: [], held: [] };
    s.parts.forEach(function (p) {
      var txt = {
        level: t('rLevel', { amount: inr(f.monthly) }),
        growth: t(f.growth >= 0 ? 'rGrew' : 'rFell', { pct: pct(Math.abs(f.growth)) }),
        stability: t('rStab', { word: stabWord(STAB_PTS.indexOf(p.pts)) }),
        gaps: t('rGaps', { pct: pct(1 - f.zeroShare, 1) }),
        diversity: p.assumed ? t('rDivAssumed') : t(p.pts === 15 ? 'rDiv15' : p.pts === 10 ? 'rDiv10' : 'rDiv5')
      }[p.key];
      if (p.pts / p.max >= 0.8) out.helped.push('+ ' + txt + ' ' + t('pointsOf', { pts: p.pts, max: p.max }));
      else out.held.push({ lost: p.max - p.pts, text: '− ' + txt + ' ' + t('pointsLost', { n: p.max - p.pts }) });
    });
    out.held.sort(function (a, b) { return b.lost - a.lost; });
    out.held = out.held.map(function (h) { return h.text; });
    return out;
  }

  // The three things a loan decision rests on, kept apart on purpose.
  function layers(s) {
    var m = merchant(), rm = E.room(s, existingMonthly());
    var row = function (n, title, body, who) { return '<div style="display:flex;gap:10px"><span class="pill" style="height:fit-content">' + n + '</span><div style="display:flex;flex-direction:column;gap:2px"><b style="font-size:14px">' + title + '</b><span style="font-size:13px;color:var(--ink-2)">' + body + '</span><span class="small">' + who + '</span></div></div>'; };
    return '<div class="card"><b>' + t('three') + '</b>' +
      row(1, t('l1', { score: s.score }), t('l1b'), t('byCopilot')) +
      row(2, t('l2', { amount: inr(rm.daily) }), t('l2b', { pct: Math.round(rm.share * 100) + '%', seg: seg(s.segment) }) + (existingMonthly() ? t('l2loan') : '') + (s.uneven ? t('l2weak') : '') + '. <span class="pill amber" style="font-size:11px">' + t('assumption') + '</span>', t('byCopilot')) +
      row(3, t('l3'), t('l3b'), t('byLender')) +
      '</div>';
  }

  screens.score = function () {
    var s = scored();
    var real = STAB_PTS.indexOf(s.parts[2].pts);
    var lvl = st.stabLevel === null ? real : st.stabLevel;
    var whatIf = s.score - s.parts[2].pts + STAB_PTS[lvl];
    var r = reasons(s);
    var word = t('band' + s.band);
    var parts = s.parts.map(function (p) {
      return '<div style="display:flex;flex-direction:column;gap:4px"><div class="kv"><span>' + t('part_' + p.key) + '</span><b>' + p.pts + ' / ' + p.max + '</b></div><div class="bar"><i style="width:' + Math.round(p.pts / p.max * 100) + '%"></i></div></div>';
    }).join('');
    return frame(
      '<div class="scorebox"><div class="muted">' + t('scoreTitle') + '</div><div><span class="big">' + s.score + '</span> <span class="muted">/ 100</span></div>' +
      '<span class="pill">' + t('band', { b: s.band }) + ' · ' + word + (s.usedBankData ? t('inclBank') : '') + '</span>' +
      '<div style="font-size:14px">' + (s.limit > 0 ? t('borrowUpTo', { amount: inr(s.limit) }) : t('notEligible')) + '</div></div>' +
      layers(s) +
      '<div style="display:flex;flex-direction:column;gap:12px"><h2>' + t('howBuilt') + '</h2>' + parts + '</div>' +
      '<button class="btn secondary" data-act="why">' + (st.showWhy ? t('hideWhy') : t('whyBtn')) + '</button>' +
      (st.showWhy ? '<div class="card"><b style="color:var(--green);font-size:13px">' + t('helped') + '</b>' + (r.helped.map(function (x) { return '<div style="font-size:13.5px">' + x + '</div>'; }).join('') || '<div class="small">' + t('nothingAbove') + '</div>') +
        '<b style="color:var(--red);font-size:13px">' + t('heldBack') + '</b>' + r.held.map(function (x) { return '<div style="font-size:13.5px">' + x + '</div>'; }).join('') + '</div>' : '') +
      '<div class="card grey"><label for="whatif" style="font-size:14px;font-weight:600">' + t('whatIfQ') + '</label>' +
      '<input id="whatif" type="range" min="0" max="3" step="1" value="' + lvl + '" data-act="whatif">' +
      '<div class="kv"><span>' + stabWord(lvl) + (lvl === real ? t('today') : '') + '</span><span>' + t('scoreWould', { score: whatIf, band: E.band(whatIf) }) + '</span></div></div>' +
      (s.limit > 0 ? '<button class="btn" data-act="go" data-to="offers">' + t('seeOffers') + '</button>' : '<button class="btn secondary" data-act="restart">' + t('backToStart') + '</button>')
    );
  };

  screens.offers = function () {
    var m = merchant(), s = scored(), o = offers();
    var ex = existingMonthly();
    var pctTxt = Math.round(o.room.share * 100) + '%';
    var anyLower = o.offers.some(function (q) { return q.lowered; });
    var banner = '';
    if (o.reducedBy === 'limit') banner = t('bLimit', { asked: inr(o.asked), limit: inr(s.limit) });
    if (anyLower) {
      var why = ex ? t('whyLoan', { amount: inr(ex), day: inr(o.room.existingDaily) }) : (o.room.binding === 'weak-week' ? t('whyWeak') : t('whyCap', { pct: pctTxt }));
      banner = (banner ? banner + ' ' : '') + t('youAskedFor', { amount: inr(Math.min(o.asked, s.limit)) }) + why + t('bLower', { amount: inr(o.safeAmount) });
    }
    var assumption = '<span class="pill amber" style="font-size:11px">' + t('assumption') + '</span>';
    var avgLine = t('avgLine', { pct: pctTxt, seg: seg(m.segment), amount: inr(o.room.dailyCap) }) + (ex ? t('avgLineLoan', { amount: inr(o.room.existingDaily) }) : '');
    var roomText = s.uneven
      ? t('roomUneven', { avg: avgLine, wk: inr(o.room.avgDaily * 7), weak: inr(s.features.weakWeek), weakwk: inr(o.room.weakWeekly), room: inr(o.room.weekly), day: inr(o.room.daily) }) + ' ' + assumption
      : t('roomEven', { avg: avgLine, day: inr(o.room.daily) }) + ' ' + assumption;
    var toggle = s.uneven ? '<div class="chips" role="group" aria-label="' + t('daily') + ' / ' + t('weekly') + '"><button class="chip' + (st.mode === 'daily' ? ' on' : '') + '" data-act="mode" data-val="daily">' + t('daily') + '</button><button class="chip' + (st.mode === 'weekly' ? ' on' : '') + '" data-act="mode" data-val="weekly">' + t('weekly') + '</button></div><p class="small">' + t('weeklyNote') + '</p>' : '';
    var cards = o.offers.map(function (q, i) {
      return '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><b style="font-size:16px">' + q.name + ' · ' + inr(q.amount) + '</b><br><span class="small">' + t('fictional', { kind: t('kind_' + q.kind) }) + '</span></div>' + '<div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">' + (i === 0 ? '<span class="pill green">' + t('lowestApr') + '</span>' : '') + (q.lowered ? '<span class="pill amber">' + t('lowerOffer') + '</span>' : '') + '</div></div>' +
        (q.lowered ? '<div class="small">' + (q.requested < Math.min(o.asked, s.limit) ? t('lendsUpTo', { lender: q.name, amount: inr(q.requested) }) : t('youAskedFor', { amount: inr(q.requested) })) + t('ownTerms', { lender: q.name, amount: inr(q.amount) }) + '</div>' : '') +
        '<div class="grid3"><div>' + t('apr') + '<b>' + q.apr.toFixed(1) + '%</b></div><div>' + t(q.mode === 'weekly' ? 'weeklyRep' : 'dailyRep') + '<b>' + inr(q.each) + '</b></div><div>' + t('totalCost') + '<b>' + inr(q.totalCost) + '</b></div></div>' +
        '<div class="small">' + t('terms', { rate: q.ratePct, fee: q.feePct, months: q.months, count: q.count }) + '</div>' +
        (q.feePct >= 3 ? '<div class="note amber" style="font-size:12.5px">' + t('feeWarn', { fee: q.feePct, months: q.months, apr: q.apr.toFixed(1) }) + '</div>' : '') +
        '<button class="btn secondary" data-act="kfs" data-i="' + i + '">' + t('kfsApply') + '</button></div>';
    }).join('');
    var reasonText = function (x) {
      if (x.code === 'band') return t('exBand', { band: x.band });
      if (x.code === 'mode') return t('exMode', { modes: x.modes.map(function (md) { return t('mode_' + md); }).join(t('or')) });
      if (x.code === 'min') return t('exMin', { amount: inr(x.min) });
      if (x.code === 'room') return t('exRoom', { amount: inr(x.min), room: per(inr(x.room), x.mode) });
      return esc(String(x.reason).replace(/Rs /g, '₹'));
    };
    var excl = o.excluded.map(function (x) { return '<li><b>' + x.name + '</b>: ' + reasonText(x) + '</li>'; }).join('');
    return frame(
      '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('offersTitle') + '</h1><p class="muted">' + t('offersSub') + '</p></div>' +
      '<label class="field">' + t('amountNeed') + '<input class="input" id="amt" inputmode="numeric" value="' + (st.need || m.need) + '"></label>' +
      '<div class="small" style="line-height:1.6">' + t('yourLimit', { amount: inr(s.limit) }) + ' · ' + roomText + '</div>' + toggle +
      (banner ? '<div class="note amber">' + banner + '</div>' : '') +
      (cards || '<div class="note amber">' + t('noFit') + '</div>') +
      (excl ? '<div class="small"><b>' + t('notShown') + '</b><ul style="margin:6px 0 0;padding-left:18px">' + excl + '</ul></div>' : '') +
      '<p class="small">' + t('costNote') + '</p>'
    );
  };

  screens.thinOwn = function () {
    var m = merchant();
    return frame('<h1>' + t('thinTitle') + '</h1><p class="muted">' + t('thinOwnSub', { n: m.weeks.length, need: E.RULES.minWeeksPaytm }) + '</p>' +
      '<button class="btn" data-act="go" data-to="own">' + t('editFigures') + '</button>');
  };

  screens.signup = function () { return ownForm(true); };
  // Registration only: shops with under 6 months on Paytm add bank deposits for the months before they joined
  // (Account Aggregator, simulated). Stored as bank data, like Mousumi's.
  function bankSection(o, monthNames) {
    o.bank = o.bank || ['', '', '', '', '', '', '', '', '', '', '', ''];
    var open = o.bankOpen || o.bank.some(function (v) { return String(v).trim() !== ''; });
    if (!open) return '<button class="btn secondary" data-act="bankOpen">' + t('bankRegBtn') + '</button>';
    return '<div class="card tint" style="gap:8px"><b>' + t('bankRegTitle') + '</b><span class="small">' + t('bankRegHint') + '</span>' +
      '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">' + o.bank.map(function (v, i) {
        return '<label class="field" style="font-weight:500">' + monthNames[i] + '<input class="input own-bank" data-i="' + i + '" inputmode="numeric" placeholder="₹" value="' + esc(v) + '"></label>';
      }).join('') + '</div></div>';
  }
  screens.own = function () { return ownForm(false); };
  function ownForm(reg) {
    // "Try your own shop" and "Register my shop" keep separate figures: test numbers typed on this
    // device must never carry over into a registration sent to Paytm, or the other way round.
    if (st.own && !!st.own.reg !== reg) { var other = st.ownOther || null; st.ownOther = st.own; st.own = other; }
    var o = st.own || (st.own = { reg: reg, name: '', segment: 'kirana', years: '', need: '', existing: '', method: 'monthly', months: ['', '', '', '', '', '', '', '', '', '', '', ''], bank: ['', '', '', '', '', '', '', '', '', '', '', ''], closed: '', csv: null, csvName: '', error: '' });
    var segChip = function (v) { return '<button class="chip' + (o.segment === v ? ' on' : '') + '" data-act="ownSeg" data-val="' + v + '">' + segC(v) + '</button>'; };
    var mChip = function (v, l) { return '<button class="chip' + (o.method === v ? ' on' : '') + '" data-act="ownMethod" data-val="' + v + '">' + l + '</button>'; };
    var monthNames = ['Dec 2025', 'Jan 2026', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov 2026'];
    var monthInputs = o.months.map(function (v, i) {
      return '<label class="field" style="font-weight:500">' + monthNames[i] + '<input class="input own-month" data-i="' + i + '" inputmode="numeric" placeholder="₹" value="' + esc(v) + '"></label>';
    }).join('');
    return frame(
      (reg
        ? '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('regTitle') + '</h1><p class="muted">' + t(st.regFinish ? 'regFinishSub' : 'regSub') + '</p></div>' +
          '<div class="note blue">' + t('regNote') + '</div>' +
          (st.regFinish ? '' :
            '<label class="field">' + t('email') + '<input class="input own-f" data-k="email" type="email" autocomplete="email" value="' + esc(o.email || '') + '"></label>' +
            '<label class="field">' + t('pwNew') + '<input class="input own-f" data-k="password" type="password" autocomplete="new-password" value="' + esc(o.password || '') + '"></label>') +
          '<label class="field">' + t('ownerName') + '<input class="input own-f" data-k="owner" autocomplete="name" value="' + esc(o.owner || '') + '"></label>' +
          '<label class="field">' + t('areaLabel') + '<input class="input own-f" data-k="area" value="' + esc(o.area || '') + '" placeholder="' + t('areaEg') + '"></label>' +
          '<label class="field">' + t('qPurpose') + '<input class="input own-f" data-k="purpose" value="' + esc(o.purpose || '') + '"></label>'
        : '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('ownTitle') + '</h1><p class="muted">' + t('ownSub') + '</p></div>') +
      '<label class="field">' + t('shopName') + '<input class="input own-f" data-k="name" value="' + esc(o.name) + '" placeholder="' + t('shopNameEg') + '"></label>' +
      '<div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2)">' + t('shopType') + '<div class="chips">' + segChip('kirana') + segChip('pharmacy') + segChip('wholesale') + '</div></div>' +
      '<div class="row2"><label class="field" style="flex:1">' + t('yearsRunning') + '<input class="input own-f" data-k="years" inputmode="numeric" value="' + esc(o.years) + '"></label>' +
      '<label class="field" style="flex:1">' + t('amountNeeded') + '<input class="input own-f" data-k="need" inputmode="numeric" value="' + esc(o.need) + '"></label></div>' +
      '<label class="field">' + t('existingRep') + '<input class="input own-f" data-k="existing" inputmode="numeric" value="' + esc(o.existing) + '"></label>' +
      '<div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2)">' + t('yourSales') + '<div class="chips">' + mChip('monthly', t('type12')) + mChip('csv', t('uploadCsv')) + '</div></div>' +
      (o.method === 'monthly'
        ? '<div class="small">' + t('monthlyHint') + '</div><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">' + monthInputs + '</div>' +
          (reg ? bankSection(o, monthNames) : '') +
          '<label class="field">' + t('daysClosed') + '<input class="input own-f" data-k="closed" inputmode="numeric" value="' + esc(o.closed) + '" placeholder="' + t('daysClosedEg') + '"></label>' +
          '<p class="small">' + t('monthlyEstimate') + '</p>'
        : '<div class="small">' + t('csvHint') + '</div>' +
          '<input type="file" id="ownCsv" accept=".csv,text/csv" class="input" style="padding:10px">' +
          (o.csvName ? '<div class="note blue">' + t('loaded', { file: esc(o.csvName) }) + '</div>' : '') +
          '<pre class="small" style="background:var(--bg);padding:10px;border-radius:8px;overflow-x:auto;margin:0">week,sales,days_closed,customers\n2025-12-01,18500,0,62\n2025-12-08,17200,1,58</pre>') +
      (o.error ? '<div class="note amber" role="alert">' + esc(o.error) + '</div>' : '') +
      (reg
        ? '<button class="btn" data-act="regSave"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? t('regBusy') : t('regSubmit')) + '</button>' +
          '<p class="small">' + t('regSmall') + '</p>'
        : '<button class="btn" data-act="ownSave">' + t('scoreMyShop') + '</button>' +
          '<p class="small">' + t('calibrated') + '</p>')
    );
  }

  function num(v) { var n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return isNaN(n) ? null : n; }
  function readOwnInputs() {
    var o = st.own; if (!o) return;
    Array.prototype.forEach.call(root.querySelectorAll('.own-f'), function (el) { o[el.getAttribute('data-k')] = el.value; });
    Array.prototype.forEach.call(root.querySelectorAll('.own-month'), function (el) { o.months[Number(el.getAttribute('data-i'))] = el.value; });
    Array.prototype.forEach.call(root.querySelectorAll('.own-bank'), function (el) { o.bank[Number(el.getAttribute('data-i'))] = el.value; });
  }
  function buildOwn(withBank) {
    var o = st.own, weeks = [], bankWeeks = [];
    var start = new Date(Date.UTC(2025, 11, 1));
    var wk = function (i) { return new Date(start.getTime() + i * 7 * 86400000).toISOString().slice(0, 10); };
    if (o.method === 'monthly') {
      var vals = o.months.map(num);
      var first = vals.findIndex(function (v) { return v !== null && v > 0; });
      if (first < 0) throw new Error(t('errNoMonth'));
      if (vals.slice(first).some(function (v) { return v === null; })) throw new Error(t('errFill'));
      var closed = Math.min(30, num(o.closed) || 0);
      for (var i = Math.ceil(first * 52 / 12); i < 52; i++) {
        var mth = Math.min(11, Math.floor(i * 12 / 52));
        var z = Math.round(closed * 12 / 52 * (i + 1)) - Math.round(closed * 12 / 52 * i);
        weeks.push({ week: wk(i), sales: Math.round(vals[mth] * 12 / 52), zeroDays: Math.min(7, z), payers: null });
      }
      // bank deposits for the months before the first Paytm month (registration only)
      if (withBank && o.bank) {
        var bv = o.bank.slice(0, first).map(num);
        var bf = bv.findIndex(function (v) { return v !== null && v > 0; });
        if (bf >= 0) {
          if (bv.slice(bf).some(function (v) { return v === null; })) throw new Error(t('errBankFill'));
          for (var j = Math.ceil(bf * 52 / 12); j < Math.ceil(first * 52 / 12); j++) {
            bankWeeks.push({ week: wk(j), sales: Math.round(bv[Math.min(11, Math.floor(j * 12 / 52))] * 12 / 52), zeroDays: 0, payers: null, source: 'bank' });
          }
        }
      }
    } else {
      if (!o.csv) throw new Error(t('errNoCsv'));
      o.csv.split(/\r?\n/).forEach(function (line) {
        var c = line.split(',').map(function (x) { return x.trim(); });
        var sales = num(c[1]);
        if (c.length < 2 || sales === null || !/\d/.test(c[1])) return; // skips the header and blank lines
        weeks.push({ week: c[0], sales: sales, zeroDays: Math.min(7, num(c[2]) || 0), payers: c[3] !== undefined && c[3] !== '' ? num(c[3]) : null });
      });
      if (!weeks.length) throw new Error(t('errNoRows'));
      if (weeks.length > 104) weeks = weeks.slice(-104);
    }
    var existing = num(o.existing) || 0;
    var m = {
      id: 'own', owner: t('ownYou'), shop: o.name || t('ownMyShop'), segment: o.segment, area: t('ownArea'), paytmSince: t('ownSince'),
      years: num(o.years) || 0, need: num(o.need) || 50000, purpose: (o.purpose || '').trim(), language: I.name(st.lang),
      existingLoan: existing ? { what: t('ownLoan'), amount: 0, monthly: existing } : null,
      registration: 'Not yet', bureau: t('ownBureau'), weeks: weeks, estimated: o.method === 'monthly', bankWeeks: bankWeeks.length ? bankWeeks : null
    };
    D.merchants = D.merchants.filter(function (x) { return x.id !== 'own'; }).concat([m]);
    return m;
  }

  function lenderOf(q) { return D.lenders.filter(function (l) { return l.id === q.lenderId; })[0]; }

  screens.kfs = function () {
    var q = st.offer, l = lenderOf(q), m = merchant(), ex = existingMonthly();
    var rows = [
      [t('kLender'), q.name], [t('kLsp'), t('lspValue')],
      [t('kAmount'), inr(q.amount)], [t('kFee'), inr(q.fee) + ' (' + q.feePct + '%)'], [t('kPaid'), inr(q.amount - q.fee)],
      [t('kRate'), t('rateValue', { rate: q.ratePct })], [t('kApr'), q.apr.toFixed(1) + '%', 1],
      [t('kRepay'), t(q.mode === 'weekly' ? 'repayWeekly' : 'repayDaily', { count: q.count, amount: inr(q.each), months: q.months })],
      [t('kInterest'), inr(q.interest)], [t('kTotal'), inr(q.amount + q.interest), 1]
    ];
    if (ex) rows.push([t('kExisting'), t('existingValue', { amount: inr(ex), pct: Math.round(offers().room.share * 100) + '%' })]);
    if (scored().uneven) rows.push([t('kWeak'), t('weakValue', { amount: inr(q.mode === 'weekly' ? q.each : q.each * 7), limit: inr(offers().room.weekly) })]);
    rows.push([t('kPenal'), t('penalValue')], [t('kCooling'), t('coolingValue')],
      [t('kRecovery'), t(q.mode === 'weekly' ? 'recoveryWeekly' : 'recoveryDaily')], [t('kGrievance'), l.grievance]);
    var table = rows.map(function (r) { return '<div class="kv' + (r[2] ? ' strong' : '') + '"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('');
    return frame(
      '<div style="display:flex;flex-direction:column;gap:6px"><h1>' + t('kfsTitle') + '</h1><p class="muted">' + t('kfsMeta', { lender: q.name, amount: inr(q.amount), lang: I.native(st.lang) }) + '</p></div>' +
      '<div class="note amber" style="font-size:13px">' + t('illustrativeNote', { lender: q.name }) + '</div>' +
      '<div class="table">' + table + '</div>' +
      '<label class="check"><input type="checkbox" data-act="understood"' + (st.understood ? ' checked' : '') + '> ' + t('understood') + '</label>' +
      (SB && m.id === 'own' ? '<div class="note amber">' + t('ownNoApply') + '</div>' :
      !canApply(m) ? '<div class="note amber">' + t(m.status === 'rejected' ? 'rejectedApply' : 'pendingApply') + '</div>' :
      '<button class="btn" data-act="apply"' + (st.understood ? '' : ' disabled') + '>' + t('apply') + ' · ' + q.name + '</button>') +
      '<p class="small">' + t('applyNote', { lender: q.name }) + '</p>'
    );
  };

  screens.applied = function () {
    var db = S.all(), a = db.applications.filter(function (x) { return x.id === st.appId; })[0], q = st.offer;
    var cancelled = a && a.status.indexOf('Cancelled') === 0;
    return frame(
      (cancelled
        ? '<div class="note green" style="font-size:15px">' + t('cancelledNote', { lender: q.name }) + '</div>'
        : '<div style="display:flex;flex-direction:column;gap:6px"><span class="pill green" style="align-self:flex-start">' + t('submittedPill', { id: a.id }) + '</span><h1>' + t('appliedTitle') + '</h1><p style="font-weight:600">' + q.name + '</p>' +
          '<p class="muted">' + t('appliedSub', { lender: q.name, amount: inr(q.amount - q.fee) }) + '</p></div>') +
      '<div class="table"><div class="kv"><span>' + t('kAmountPlain') + '</span><b>' + t('amountApr', { amount: inr(q.amount), apr: q.apr.toFixed(1) }) + '</b></div><div class="kv"><span>' + t(q.mode === 'weekly' ? 'weeklyRep' : 'dailyRep') + '</span><b>' + t('repayFor', { amount: inr(q.each), months: q.months }) + '</b></div><div class="kv"><span>' + t('kConsent') + '</span><b>' + a.consentId + '</b></div></div>' +
      (cancelled ? '' : '<button class="btn secondary" data-act="cancel">' + t('cancelBtn') + '</button><p class="small">' + t('cancelNote') + '</p>') +
      '<button class="btn" data-act="go" data-to="myapps">' + t('trackIt') + '</button>' +
      '<button class="btn secondary" data-act="restart">' + t('backToShop') + '</button>' +
      '<a class="small" href="backoffice.html" style="text-align:center">' + t('openBo') + '</a>'
    );
  };

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------- events ----------
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act'), val = el.getAttribute('data-val');
    if (act === 'whatif' || act === 'understood') return; // handled on change
    if (el.tagName === 'A') e.preventDefault();
    var m = merchant();
    switch (act) {
      case 'back': back(); break;
      case 'go': go(el.getAttribute('data-to')); if (SB && el.getAttribute('data-to') === 'myapps') S.refresh().then(render); break;
      case 'changeLang': st.langReturn = st.screen; go('lang'); break;
      case 'lang':
        st.lang = el.getAttribute('data-lang'); remember();
        // changed from the label on a later screen: go back to where the merchant was
        if (st.langReturn) { st.screen = st.langReturn; st.langReturn = null; st.history.pop(); render(); window.scrollTo(0, 0); break; }
        // Already signed in (shared database): go straight to the shop, or to finishing registration.
        var who = SB && S.me();
        if (who && who.role === 'unregistered') st.regFinish = true;
        go(who && who.role === 'merchant' ? 'shop' : who && who.role === 'unregistered' ? 'signup' : 'login'); break;
      case 'merchant': st.mid = val; resetJourney(); remember(); render(); break;
      case 'loan': st.loanOverride = val === 'yes'; readShop(); render(); break;
      case 'reg': st.regOverride = val; readShop(); render(); break;
      case 'toConsent': readShop(); st.declined = false; go('consent'); break;
      case 'decline': st.declined = true; log(m.id, 'Consent declined', 'Shown in ' + I.name(st.lang)); render(); break;
      case 'agree':
        st.consentId = S.newId('CNS');
        var until = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
        if (!ownShared()) S.add('consents', { id: st.consentId, merchantId: m.id, data: 'Business profile; Paytm sales totals', purpose: 'Loan assessment', language: I.name(st.lang), at: S.now(), validUntil: until });
        log(m.id, 'Consent given (' + st.consentId + ')', 'Shown in ' + I.name(st.lang));
        go(isThin() ? (m.bankWeeks ? 'bank' : 'thinOwn') : 'sales'); break;
      case 'bankYes': st.bankAdded = true; log(m.id, 'Bank data consent given', 'Account Aggregator, simulated'); go('sales'); break;
      case 'bankNo': st.bankLater = true; render(); break;
      case 'why': st.showWhy = !st.showWhy; render(); break;
      case 'ownSeg': readOwnInputs(); st.own.segment = val; render(); break;
      case 'ownMethod': readOwnInputs(); st.own.method = val; st.own.error = ''; render(); break;
      case 'ownSave':
        readOwnInputs();
        try { buildOwn(); st.own.error = ''; st.mid = 'own'; var keepOwn = st.own; resetJourney(); st.own = keepOwn; st.history = []; st.screen = 'shop'; render(); }
        catch (err) { st.own.error = err.message; render(); }
        break;
      case 'mode': st.mode = val; render(); break;
      case 'kfs': st.offer = offers().offers[Number(el.getAttribute('data-i'))]; st.understood = false; go('kfs'); break;
      case 'apply':
        var q = st.offer;
        var sc = scored(), oo = offers();
        var a = S.add('applications', { id: S.newId('APP'), merchantId: m.id, lenderId: q.lenderId, lender: q.name, amount: q.amount, requested: q.requested, lowered: q.lowered,
          mode: q.mode, each: Math.round(q.each), repayment: inr(q.each).replace('₹', 'Rs ') + (q.mode === 'weekly' ? ' a week' : ' a day'), apr: Math.round(q.apr * 10) / 10, totalCost: Math.round(q.totalCost),
          consentId: st.consentId || '-', status: S.STATUS.submitted, at: S.now(), history: [],
          snapshot: E.makeSnapshot(m, sc, oo, existingMonthly()) });
        log(m.id, 'Applied to ' + q.name, inr(q.amount).replace('₹', 'Rs ') + ' at ' + q.apr.toFixed(1) + '% APR' + (existingMonthly() ? ', existing loan counted' : ''));
        st.appId = a.id; go('applied'); break;
      case 'cancel':
        S.act(st.appId, { status: S.STATUS.cancelled }, { title: 'Cancelled by you in cooling-off', text: 'No fee or penalty', by: m.id, toMerchant: true });
        log(m.id, 'Cancelled in cooling-off', 'No fee or penalty'); render(); break;
      case 'bankOpen': readOwnInputs(); st.own.bankOpen = true; render(); break;
      case 'regStart': st.regFinish = false; if (st.own && st.own.reg) st.own.error = ''; go('signup'); break;
      case 'regSave':
        readOwnInputs();
        var o2 = st.own, shopM;
        try {
          if (!st.regFinish) {
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o2.email || '')) throw new Error(t('errEmail'));
            if (String(o2.password || '').length < 8) throw new Error(t('errPwShort'));
          }
          if (!String(o2.owner || '').trim()) throw new Error(t('errOwner'));
          if (!String(o2.name || '').trim()) throw new Error(t('errShopName'));
          shopM = buildOwn(true);
          if (shopM.weeks.length + (shopM.bankWeeks || []).length < E.RULES.minWeeksPaytm) throw new Error(t('regNeedMonths'));
        } catch (err) { o2.error = err.message; render(); break; }
        o2.error = ''; st.busy = true; render();
        var payload = { owner: o2.owner.trim(), shop: o2.name.trim(), segment: o2.segment, area: (o2.area || '').trim(), years: shopM.years, need: shopM.need,
          purpose: (o2.purpose || '').trim(), existing_monthly: num(o2.existing) || 0, language: I.name(st.lang),
          weeks: shopM.weeks.map(function (w) { return { week: w.week, sales: Math.round(w.sales), zeroDays: w.zeroDays || 0, payers: w.payers === null || w.payers === undefined ? '' : Math.round(w.payers) }; }),
          bank_weeks: (shopM.bankWeeks || []).map(function (w) { return { week: w.week, sales: Math.round(w.sales), zeroDays: 0 }; }) };
        (st.regFinish ? Promise.resolve() : S.signUp(o2.email.trim(), o2.password).then(function () { st.regFinish = true; }))
          .then(function () { return S.registerShop(payload); })
          .then(function (p) {
            st.busy = false; o2.password = ''; st.mid = p.merchant_id; resetJourney(); remember(); st.history = []; st.screen = 'shop'; render(); window.scrollTo(0, 0);
          }).catch(function (err) { st.busy = false; o2.error = t('errSignIn', { msg: (err && err.message) || err }); render(); });
        break;
      case 'login': st.mid = val; resetJourney(); remember(); log(val, 'Signed in (demo)', 'Merchant app'); st.history = []; st.screen = 'shop'; render(); break;
      case 'signout': st.history = []; resetJourney(); st.pickEmail = null; st.loginError = ''; st.screen = 'login'; S.signOut().then(render); render(); break;
      case 'pick': if (st.pickEmail !== val) { st.pickEmail = val; st.loginError = ''; render(); var pw = document.getElementById('pw'); if (pw) pw.focus(); } break;
      case 'sbLogin':
        var pwv = (document.getElementById('pw') || {}).value || '';
        if (!pwv) { st.loginError = t('errPw'); render(); break; }
        st.busy = true; st.loginError = ''; render();
        S.signIn(val, pwv).then(function (p) {
          st.busy = false;
          if (p && p.role === 'unregistered') { st.regFinish = true; st.history = []; st.screen = 'signup'; render(); return; }
          if (!p || p.role !== 'merchant') { st.loginError = t('errStaff'); S.signOut(); render(); return; }
          st.mid = p.merchant_id; resetJourney(); remember(); log(p.merchant_id, 'Signed in', 'Merchant app'); st.history = []; st.screen = 'shop'; render();
        }).catch(function (err) { st.busy = false; st.loginError = t('errSignIn', { msg: (err && err.message) || err }); render(); });
        break;
      case 'docsSent':
        S.act(el.getAttribute('data-id'), { status: S.STATUS.docsSent }, { title: 'Documents sent', text: 'Simulated upload', by: m.id, toMerchant: true });
        log(m.id, 'Documents sent for ' + el.getAttribute('data-id'), 'Simulated upload'); render(); break;
      case 'cancelApp':
        var ap = S.all().applications.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
        var nst = S.isOpen(ap.status) ? S.STATUS.withdrawn : S.STATUS.cancelled;
        S.act(ap.id, { status: nst }, { title: nst === S.STATUS.withdrawn ? 'Withdrawn by you' : 'Cancelled by you in cooling-off', text: 'No fee or penalty', by: m.id, toMerchant: true });
        log(m.id, nst + ' (' + ap.id + ')', 'No fee or penalty'); render(); break;
      case 'withdraw': S.withdrawConsent(el.getAttribute('data-id'), m.id); render(); break;
      case 'restart': st.history = []; resetJourney(); st.declined = false; st.bankLater = false; st.screen = 'shop'; render(); break;
    }
  });
  root.addEventListener('change', function (e) {
    var el = e.target, act = el.getAttribute('data-act');
    if (el.id === 'ownCsv' && el.files && el.files[0]) {
      readOwnInputs();
      var file = el.files[0], reader = new FileReader();
      reader.onload = function () { st.own.csv = String(reader.result); st.own.csvName = file.name; st.own.error = ''; render(); };
      reader.readAsText(file);
      return;
    }
    if (act === 'understood') { st.understood = el.checked; render(); }
    if (el.id === 'amt') { var v = parseInt(el.value.replace(/[^0-9]/g, ''), 10); if (v > 0) { st.need = v; render(); } }
  });
  root.addEventListener('input', function (e) {
    if (e.target.getAttribute('data-act') === 'whatif') { st.stabLevel = Number(e.target.value); render(); var r = document.getElementById('whatif'); if (r) r.focus(); }
  });
  function readShop() {
    var n = document.getElementById('need');
    if (n) { var v = parseInt(n.value.replace(/[^0-9]/g, ''), 10); if (v > 0) st.need = v; }
  }

  // Phone frame toggle (laptop only)
  var tog = document.getElementById('frameToggle');
  if (tog) tog.addEventListener('click', function () { document.body.classList.toggle('framed'); render(); });

  function render() {
    root.innerHTML = screens[st.screen]() + (st.saveError ? '<div class="note amber" role="alert" style="margin:0 24px 24px">' + t('saveError', { label: esc(st.saveError.label), msg: esc(st.saveError.message) }) + '</div>' : '');
    document.documentElement.lang = st.lang;
    if (tog) tog.textContent = t(document.body.classList.contains('framed') ? 'frameExit' : 'frameShow');
  }
  S.on('error', function (e) { st.saveError = e; render(); });
  render();
  if (SB) S.restore().then(function (p) {
    if (p && p.role === 'merchant') { st.mid = p.merchant_id; remember(); }
    if (p && p.role === 'unregistered') st.regFinish = true;
  }).catch(function () {});
})();
