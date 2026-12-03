// ============================================================
// LedgerRequests.gs - Vendor ledger change requests (Dec 3 2026). doPost routes the lcr_ prefix here.
// A vendor opens cw-vendor-hub/ledger-request.html from the button on the monthly ledger letter
// (PandaDoc) and files one request holding one or more entries (missing invoice, wrong amount,
// question about a deduction and so on). TJ's rules for it:
//   * the notice goes out the moment the request lands, never in a rollup, so it is sent with
//     cwSend_ directly and never touches cwMail_ or the Digest tab
//   * it goes to the FSM the vendor picked, to Angel, to Robert and to TJ (Angel added Dec 3 2026, same day)
//   * it shows on the Ops Hub as an alert (type ledger, key lcr:<id>) assigned to that FSM
//   * a vendor who does not pick an FSM is assigned to Robert
// Storage (own book, own folder, never a tab on another subject's book):
//   Sheet  CW Ledger Change Requests (LCR_SHEET_ID)  tabs Requests, Entries, Config
//   Folder CW Ledger Change Requests (LCR_FOLDER_ID) holds the files vendors attach
// Config tab: live FALSE sends every notice to test_to only. extra_to adds people without a deploy.
// Kinds:
//   lcr_fsms   {}                      public  -> {ok, fsms:[{key,name,market}]}
//   lcr_submit {company, ...entries}   public  -> {ok, id}
//   lcr_list   {passcode, days}        team    -> {ok, requests:[...], statuses:[...]}
// Marking a request on the hub goes through alerts_set (Alerts.gs), which calls lcrAlertSet_ so
// the status also lands on the Requests tab.
// Vendor facing rule kept: every identifying input is free text. Nothing a vendor types is
// matched against, or answered from, another vendor's data.
// ============================================================
var LCR_NAME = 'CW Ledger Change Requests';
var LCR_EDITOR = 'tjroberts@gocitywide.com';
var LCR_TZ = 'America/Los_Angeles';
var LCR_DEFAULT_FSM = 'robert';
var LCR_ALWAYS = ['robert'];                       // roster keys always on the notice
var LCR_ALWAYS_EMAIL = ['tjroberts@gocitywide.com'];
var LCR_ANGEL = 'Angel.Nieves@gocitywide.com';     // same address as CW_VENDOR_ADMIN in Code.gs, which wins when it is defined
var LCR_TEST_TO = 'tjroberts@gocitywide.com';
var LCR_REVIEW_URL = 'https://citywidelv.github.io/cw-ops-desk/ledger-requests.html';
var LCR_MAX_ENTRIES = 15;
var LCR_MAX_FILE = 6 * 1024 * 1024;                // bytes per file after decoding
var LCR_MAX_FILES_TOTAL = 18 * 1024 * 1024;
var LCR_REQ_HEAD = ['id', 'submitted_at', 'market', 'company', 'contact_name', 'email', 'phone',
  'fsm_key', 'fsm_name', 'fsm_chosen', 'entries', 'summary', 'status', 'handled_by', 'handled_at',
  'files', 'emailed_to', 'client_id'];
var LCR_ENT_HEAD = ['request_id', 'line', 'submitted_at', 'market', 'company', 'type', 'account', 'months',
  'reference_no', 'date_1', 'date_2', 'amount_on_ledger', 'amount_expected', 'deduction_type', 'ask',
  'requested_by', 'details', 'file_name', 'file_url'];
// The same list ledger-request.html carries. key -> the words the team reads.
var LCR_TYPES = {
  missing_invoice: 'Invoice not on the ledger',
  wrong_amount:    'Wrong amount for an account',
  missing_account: 'Account missing from the ledger',
  not_my_account:  'Account on the ledger that is not theirs',
  partial_month:   'Started or stopped partway through the month',
  rate_change:     'Pay rate changed, ledger shows the old rate',
  extra_work:      'Extra work or work ticket not paid',
  deduction:       'Question about a deduction or charge',
  duplicate:       'Something shows twice',
  payment:         'Payment not received or does not match the ledger',
  other:           'Something else'
};
var LCR_STATUSES = ['Resolved', 'Sent to accounting', 'No change needed'];

function lcrDispatch(d) {
  var kind = String(d.kind || '');
  try {
    if (kind === 'lcr_fsms') return _json(lcrFsms_());
    if (kind === 'lcr_submit') return _json(lcrSubmit_(d));
    if (kind === 'lcr_list') {
      if (String(d.passcode || '') !== PASSCODE) return _json({ ok: false, error: 'Wrong passcode.' });
      return _json(lcrList_(d));
    }
  } catch (e) {
    return _json({ ok: false, error: String(e && e.message || e) });
  }
  return _json({ ok: false, error: 'Unknown ledger request kind ' + kind });
}

// ------------------------------------------------------------ plumbing -----
function lcrStr_(v, max) {
  var s = (v === null || v === undefined) ? '' : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  return max ? s.slice(0, max) : s;
}
// Text a vendor typed is stored as plain text. The leading apostrophe tells Sheets not to read it as a
// formula, a date or a number, and is not part of the value that comes back on a read.
function lcrCell_(v, max) {
  var s = lcrStr_(v, max);
  return s ? "'" + s : '';
}
function lcrMoney_(v) {
  var s = lcrStr_(v, 20).replace(/[^0-9.\-]/g, '');
  if (!s || isNaN(Number(s))) return '';
  return Math.round(Number(s) * 100) / 100;
}
function lcrDollar_(n) {
  if (n === '' || n === null || n === undefined) return '';
  var x = Number(n);
  if (isNaN(x)) return '';
  var neg = x < 0; x = Math.abs(x);
  var p = x.toFixed(2).split('.');
  return (neg ? '-$' : '$') + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + p[1];
}
function lcrEsc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function lcrMonthNice_(ym) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return String(ym || '') === 'earlier' ? 'Earlier month' : '';
  var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var i = Number(m[2]) - 1;
  return (i >= 0 && i < 12) ? names[i] + ' ' + m[1] : '';
}
function lcrDateNice_(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return names[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1];
}
function lcrProps_() { return PropertiesService.getScriptProperties(); }

function lcrFolder_() {
  var props = lcrProps_(), id = props.getProperty('LCR_FOLDER_ID') || '';
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var folder = DriveApp.createFolder(LCR_NAME);
  props.setProperty('LCR_FOLDER_ID', folder.getId());
  try { folder.addEditor(LCR_EDITOR); } catch (e2) {}
  try {
    var tp = DriveApp.getFoldersByName('Team Portal');
    if (tp.hasNext()) {
      var sub = tp.next().getFoldersByName('Vendors');
      if (sub.hasNext()) folder.moveTo(sub.next());
    }
  } catch (e3) {}
  return folder;
}
function lcrHeadRow_(sh, head) {
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#2D2A26').setFontColor('#FFFFFF');
  sh.setFrozenRows(1);
}
function lcrBook_() {
  var props = lcrProps_(), id = props.getProperty('LCR_SHEET_ID') || '';
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  var ss = SpreadsheetApp.create(LCR_NAME);
  props.setProperty('LCR_SHEET_ID', ss.getId());
  var req = ss.getSheets()[0];
  req.setName('Requests');
  lcrHeadRow_(req, LCR_REQ_HEAD);
  var ent = ss.insertSheet('Entries');
  lcrHeadRow_(ent, LCR_ENT_HEAD);
  var cfg = ss.insertSheet('Config');
  cfg.getRange(1, 1, 4, 3).setValues([
    ['key', 'value', 'what it does'],
    ['live', false, 'FALSE sends every notice to test_to only. TRUE sends to the FSM, Angel, Robert and TJ.'],
    ['test_to', LCR_TEST_TO, 'Where notices go while live is FALSE.'],
    ['extra_to', '', 'Extra people on every notice, separated by commas. Leave blank for none.']
  ]);
  cfg.getRange(1, 1, 1, 3).setFontWeight('bold');
  cfg.setFrozenRows(1);
  cfg.setColumnWidth(3, 560);
  try { DriveApp.getFileById(ss.getId()).addEditor(LCR_EDITOR); } catch (e2) {}
  try { DriveApp.getFileById(ss.getId()).moveTo(lcrFolder_()); } catch (e3) {}
  return ss;
}
function lcrTab_(ss, name, head) {
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); lcrHeadRow_(sh, head); }
  return sh;
}
function lcrCfg_() {
  var out = { live: false, test_to: LCR_TEST_TO, extra_to: '' };
  try {
    var sh = lcrBook_().getSheetByName('Config');
    if (!sh) return out;
    var v = sh.getDataRange().getValues();
    for (var i = 1; i < v.length; i++) {
      var k = lcrStr_(v[i][0]).toLowerCase();
      if (k === 'live') out.live = (v[i][1] === true || String(v[i][1]).toUpperCase() === 'TRUE');
      if (k === 'test_to' && lcrStr_(v[i][1])) out.test_to = lcrStr_(v[i][1]);
      if (k === 'extra_to') out.extra_to = lcrStr_(v[i][1]);
    }
  } catch (e) {}
  return out;
}
function lcrRows_(sh, head) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(1, 1, last, Math.max(sh.getLastColumn(), head.length)).getValues();
  var h = vals[0].map(function (x) { return lcrStr_(x); });
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var o = { _row: i + 1 }, any = false;
    for (var c = 0; c < h.length; c++) {
      if (!h[c]) continue;
      var v = vals[i][c];
      if (v !== '' && v !== null && v !== undefined) any = true;
      o[h[c]] = v;
    }
    if (any) out.push(o);
  }
  return out;
}

// ------------------------------------------------------------ FSMs -----
// The people a vendor can pick. Read from FSM_ROSTER so the form follows the roster.
function lcrFsmList_() {
  var out = [];
  Object.keys(FSM_ROSTER).forEach(function (k) {
    var f = FSM_ROSTER[k];
    if (typeof AL_FSM_GONE !== 'undefined' && AL_FSM_GONE[k]) return;
    var isFsm = /facility solutions manager/i.test(String(f.title || ''));
    if (!isFsm && k !== 'robert' && k !== 'jeremy') return;
    var market = /northern/i.test(String(f.region || '')) && !/las vegas/i.test(String(f.region || '')) ? 'nnv' : 'lv';
    out.push({ key: k, name: String(f.name || ''), market: market });
  });
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return out;
}
function lcrFsms_() { return { ok: true, fsms: lcrFsmList_() }; }
function lcrFsmEmail_(key) {
  try { if (typeof supplyFsmEmail_ === 'function') return String(supplyFsmEmail_(key) || '').trim(); } catch (e) {}
  return '';
}
// Who the notice goes to. Test mode: one address. Live: picked FSM, Robert, Angel, TJ, extra_to.
function lcrRecipients_(fsmKey) {
  var cfg = lcrCfg_();
  if (!cfg.live) return { live: false, to: [cfg.test_to || LCR_TEST_TO], missing: [] };
  var seen = {}, to = [], missing = [];
  function add(a) { a = lcrStr_(a); var k = a.toLowerCase(); if (!a || a.indexOf('@') < 1 || seen[k]) return; seen[k] = 1; to.push(a); }
  [fsmKey].concat(LCR_ALWAYS).forEach(function (k) {
    if (!k) return;
    var em = lcrFsmEmail_(k);
    if (em) add(em); else missing.push(k);
  });
  add((typeof CW_VENDOR_ADMIN !== 'undefined' && CW_VENDOR_ADMIN) ? CW_VENDOR_ADMIN : LCR_ANGEL);
  LCR_ALWAYS_EMAIL.forEach(add);
  String(cfg.extra_to || '').split(/[,;]+/).forEach(add);
  return { live: true, to: to, missing: missing };
}

// ------------------------------------------------------------ submit -----
function lcrCleanEntry_(e, n) {
  e = e || {};
  var type = lcrStr_(e.type, 40);
  if (!LCR_TYPES[type]) return { error: 'Item ' + n + ': choose what the item is about.' };
  var months = (Array.isArray(e.months) ? e.months : []).map(function (m) { return lcrStr_(m, 10); })
    .filter(function (m) { return /^\d{4}-\d{2}$/.test(m) || m === 'earlier'; }).slice(0, 14);
  var out = {
    type: type,
    account: lcrStr_(e.account, 140),
    months: months,
    reference_no: lcrStr_(e.reference_no, 60),
    date_1: /^\d{4}-\d{2}-\d{2}$/.test(lcrStr_(e.date_1)) ? lcrStr_(e.date_1) : '',
    date_2: /^\d{4}-\d{2}-\d{2}$/.test(lcrStr_(e.date_2)) ? lcrStr_(e.date_2) : '',
    amount_on_ledger: lcrMoney_(e.amount_on_ledger),
    amount_expected: lcrMoney_(e.amount_expected),
    deduction_type: lcrStr_(e.deduction_type, 80),
    ask: lcrStr_(e.ask, 80),
    requested_by: lcrStr_(e.requested_by, 80),
    details: lcrStr_(e.details, 1500)
  };
  if (!months.length) return { error: 'Item ' + n + ': choose the month it affects.' };
  var needsAccount = { missing_invoice: 1, wrong_amount: 1, missing_account: 1, not_my_account: 1, partial_month: 1, rate_change: 1, extra_work: 1 };
  if (needsAccount[type] && !out.account) return { error: 'Item ' + n + ': type the account or building name.' };
  if (type === 'other' && !out.details) return { error: 'Item ' + n + ': tell us what needs to change.' };
  return { entry: out };
}
// One line a person can read on the alert, the Sheet and the email subject area.
function lcrLine_(e) {
  var bits = [LCR_TYPES[e.type] || e.type];
  if (e.account) bits.push(e.account);
  var m = (e.months || []).map(lcrMonthNice_).filter(String).join(', ');
  if (m) bits.push(m);
  if (e.type === 'deduction' && e.deduction_type) bits.push(e.deduction_type);
  if (e.amount_on_ledger !== '' && e.amount_expected !== '') bits.push('ledger ' + lcrDollar_(e.amount_on_ledger) + ', expected ' + lcrDollar_(e.amount_expected));
  else if (e.amount_expected !== '') bits.push(lcrDollar_(e.amount_expected));
  else if (e.amount_on_ledger !== '') bits.push(lcrDollar_(e.amount_on_ledger));
  return bits.join(', ');
}
function lcrFile_(f, id, n, folder) {
  if (!f || !f.data) return null;
  var name = lcrStr_(f.name, 120).replace(/[^\w.\- ()]+/g, '_') || ('attachment-' + n);
  var mime = lcrStr_(f.type, 80).toLowerCase();
  if (!/^(image\/(jpeg|png|heic|heif|webp)|application\/pdf)$/.test(mime)) return { error: 'Only photos and PDF files can be attached.' };
  var bytes;
  try { bytes = Utilities.base64Decode(String(f.data).replace(/^data:[^,]*,/, '')); } catch (e) { return { error: 'An attached file could not be read. Remove it and try again.' }; }
  if (bytes.length > LCR_MAX_FILE) return { error: 'An attached file is too large. Keep each file under 6 MB.' };
  var blob = Utilities.newBlob(bytes, mime, id + ' item ' + n + ' ' + name);
  var file = folder.createFile(blob);
  return { name: name, url: file.getUrl(), blob: blob, bytes: bytes.length };
}
function lcrSubmit_(d) {
  // A bot that fills the hidden field gets a normal looking answer and nothing is stored.
  if (lcrStr_(d.website)) return { ok: true, id: 'LCR-000000-000' };
  var company = lcrStr_(d.company, 140), contact = lcrStr_(d.contact_name, 100);
  var email = lcrStr_(d.email, 160), phone = lcrStr_(d.phone, 40);
  var market = lcrStr_(d.market).toLowerCase() === 'nnv' ? 'Northern Nevada' : 'Las Vegas';
  if (!company) return { ok: false, error: 'Type your company name.' };
  if (!contact) return { ok: false, error: 'Type your name.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Type an email address we can reply to.' };
  var raw = Array.isArray(d.entries) ? d.entries : [];
  if (!raw.length) return { ok: false, error: 'Add at least one item.' };
  if (raw.length > LCR_MAX_ENTRIES) return { ok: false, error: 'One request holds up to ' + LCR_MAX_ENTRIES + ' items. Send the rest in a second request.' };
  var entries = [];
  for (var i = 0; i < raw.length; i++) {
    var c = lcrCleanEntry_(raw[i], i + 1);
    if (c.error) return { ok: false, error: c.error };
    c.entry._file = raw[i] && raw[i].file ? raw[i].file : null;
    entries.push(c.entry);
  }
  var cache = CacheService.getScriptCache();
  // A retry of the same submission returns the id it already got.
  var clientId = lcrStr_(d.client_id, 60).replace(/[^\w\-]/g, '');
  if (clientId) { var prior = cache.get('lcr_c_' + clientId); if (prior) return { ok: true, id: prior, repeat: true }; }
  // Light flood guard on a public form that sends email.
  var eKey = 'lcr_e_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, email.toLowerCase())).slice(0, 20);
  var eCount = Number(cache.get(eKey) || 0), gCount = Number(cache.get('lcr_all') || 0);
  if (eCount >= 8 || gCount >= 80) return { ok: false, error: 'Too many requests in the last hour. Please try again later or call your City Wide manager.' };
  cache.put(eKey, String(eCount + 1), 3600);
  cache.put('lcr_all', String(gCount + 1), 3600);

  var roster = lcrFsmList_();
  var picked = lcrStr_(d.fsm, 30).toLowerCase();
  var chosen = roster.filter(function (f) { return f.key === picked; })[0] || null;
  var fsmKey = chosen ? chosen.key : LCR_DEFAULT_FSM;
  var fsmName = (FSM_ROSTER[fsmKey] || {}).name || fsmKey;

  var now = new Date();
  var id = 'LCR-' + (market === 'Northern Nevada' ? 'NNV' : 'LV') + '-' + Utilities.formatDate(now, LCR_TZ, 'yyMMdd') + '-' +
    Math.random().toString(36).slice(2, 5).toUpperCase();
  var ss = lcrBook_();
  var folder = null, blobs = [], fileNames = [], total = 0;
  for (var j = 0; j < entries.length; j++) {
    var e = entries[j];
    e.file_name = ''; e.file_url = '';
    if (!e._file) continue;
    if (!folder) folder = lcrFolder_();
    var saved = lcrFile_(e._file, id, j + 1, folder);
    if (saved && saved.error) return { ok: false, error: 'Item ' + (j + 1) + ': ' + saved.error };
    if (saved) {
      total += saved.bytes;
      if (total > LCR_MAX_FILES_TOTAL) return { ok: false, error: 'The attached files are too large together. Remove one and try again.' };
      e.file_name = saved.name; e.file_url = saved.url; blobs.push(saved.blob); fileNames.push(saved.name);
    }
  }
  var lines = entries.map(lcrLine_);
  var summary = lines.join(' | ').slice(0, 900);
  var rcpt = lcrRecipients_(fsmKey);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var req = lcrTab_(ss, 'Requests', LCR_REQ_HEAD), ent = lcrTab_(ss, 'Entries', LCR_ENT_HEAD);
    req.getRange(req.getLastRow() + 1, 1, 1, LCR_REQ_HEAD.length).setValues([[
      id, now, market, lcrCell_(company), lcrCell_(contact), lcrCell_(email), lcrCell_(phone),
      fsmKey, fsmName, !!chosen, entries.length, lcrCell_(summary), '', '', '',
      lcrCell_(fileNames.join(', ')), rcpt.to.join(', ') + (rcpt.live ? '' : ' (test mode)'), lcrCell_(clientId)
    ]]);
    var rows = entries.map(function (e, n) {
      return [id, n + 1, now, market, lcrCell_(company), LCR_TYPES[e.type], lcrCell_(e.account),
        lcrCell_(e.months.map(lcrMonthNice_).join(', ')), lcrCell_(e.reference_no), lcrCell_(e.date_1), lcrCell_(e.date_2),
        e.amount_on_ledger, e.amount_expected, lcrCell_(e.deduction_type), lcrCell_(e.ask),
        lcrCell_(e.requested_by), lcrCell_(e.details), lcrCell_(e.file_name), e.file_url];
    });
    ent.getRange(ent.getLastRow() + 1, 1, rows.length, LCR_ENT_HEAD.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
  if (clientId) cache.put('lcr_c_' + clientId, id, 21600);

  // The row is on the Sheet before any mail is tried, so a mail failure never loses a request.
  try {
    var head = { id: id, when: now, market: market, company: company, contact: contact, email: email, phone: phone,
      fsmName: fsmName, chosen: !!chosen, live: rcpt.live, missing: rcpt.missing };
    var opts = {
      to: rcpt.to.join(','),
      name: 'Vendor Ledger Change Request',
      replyTo: email,
      subject: (rcpt.live ? '' : 'TEST ') + 'Ledger change request from ' + company + ', ' + entries.length + (entries.length === 1 ? ' item' : ' items') + ' [' + id + ']',
      htmlBody: lcrEmailHtml_(head, entries),
      body: 'Ledger change request ' + id + ' from ' + company + ' (' + contact + ', ' + email + (phone ? ', ' + phone : '') + ').\n' +
        'Assigned to ' + fsmName + '.\n\n' + lines.map(function (l, n) { return (n + 1) + '. ' + l; }).join('\n') + '\n\nOpen it on the Ops Hub ' + LCR_REVIEW_URL + '?id=' + id
    };
    if (blobs.length) opts.attachments = blobs;
    if (rcpt.to.length) cwSend_(opts);
  } catch (mailErr) {
    try { lcrNote_(id, 'MAIL FAILED ' + String(mailErr && mailErr.message || mailErr).slice(0, 200)); } catch (e2) {}
  }
  return { ok: true, id: id, fsm: fsmName };
}
function lcrNote_(id, text) {
  var sh = lcrTab_(lcrBook_(), 'Requests', LCR_REQ_HEAD);
  var rows = lcrRows_(sh, LCR_REQ_HEAD);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === id) { sh.getRange(rows[i]._row, LCR_REQ_HEAD.indexOf('emailed_to') + 1).setValue(text); return; }
  }
}

// ------------------------------------------------------------ email -----
function lcrEntryFacts_(e) {
  var t = e.type, f = [];
  if (e.account) f.push(['Account', e.account]);
  f.push(['Month affected', (e.months || []).map(lcrMonthNice_).filter(String).join(', ')]);
  if (t === 'deduction') { f.push(['Deduction or charge', e.deduction_type]); f.push(['Their request', e.ask]); }
  if (e.reference_no) f.push([t === 'extra_work' ? 'Work ticket or invoice number' : 'Invoice number', e.reference_no]);
  var d1 = { partial_month: 'First day they cleaned it', missing_account: 'First day they cleaned it', extra_work: 'Date the work was done',
    not_my_account: 'Last day they cleaned it', rate_change: 'Date the new pay started', missing_invoice: 'Invoice date' };
  if (e.date_1) f.push([d1[t] || 'Date', lcrDateNice_(e.date_1)]);
  if (e.date_2) f.push(['Last day they cleaned it', lcrDateNice_(e.date_2)]);
  if (e.amount_on_ledger !== '') f.push([t === 'payment' ? 'Total on the ledger' : t === 'deduction' ? 'Amount of the deduction' : t === 'duplicate' ? 'Amount that shows twice' : 'Amount on the ledger', lcrDollar_(e.amount_on_ledger)]);
  if (e.amount_expected !== '') f.push([t === 'payment' ? 'Amount they received' : t === 'missing_invoice' ? 'Invoice amount' : t === 'missing_account' ? 'Monthly pay they expected' : 'Amount they expected', lcrDollar_(e.amount_expected)]);
  if (e.amount_on_ledger !== '' && e.amount_expected !== '') f.push(['Difference', lcrDollar_(Math.round((Number(e.amount_expected) - Number(e.amount_on_ledger)) * 100) / 100)]);
  if (e.requested_by) f.push(['Who at City Wide asked for it', e.requested_by]);
  if (e.details) f.push(['In their words', e.details]);
  if (e.file_name) f.push(['Attached', e.file_name]);
  return f.filter(function (p) { return p[1] !== '' && p[1] !== null && p[1] !== undefined; });
}
function lcrEmailHtml_(h, entries) {
  var F = "font-family:Verdana,Geneva,Tahoma,sans-serif;";
  function facts(pairs) {
    return '<table border="0" cellpadding="0" cellspacing="0" width="100%">' + pairs.map(function (p) {
      return '<tr><td width="34%" style="' + F + 'font-size:12px;color:#636466;padding:6px 12px 6px 0;border-bottom:1px solid #eeeeee;vertical-align:top;">' + lcrEsc_(p[0]) +
        '</td><td style="' + F + 'font-size:13px;color:#2d2a26;padding:6px 0;border-bottom:1px solid #eeeeee;vertical-align:top;">' + lcrEsc_(p[1]).replace(/\n/g, '<br>') + '</td></tr>';
    }).join('') + '</table>';
  }
  var inner = '';
  if (!h.live) inner += '<p style="' + F + 'font-size:12px;font-weight:bold;color:#D22730;margin:0 0 14px;">Test mode. This notice went to the test address only.</p>';
  inner += '<p style="' + F + 'font-size:14px;line-height:1.6;color:#2d2a26;margin:0 0 14px;"><b>' + lcrEsc_(h.company) + '</b> asked for ' +
    (entries.length === 1 ? 'a change' : entries.length + ' changes') + ' to their ledger. Assigned to <b>' + lcrEsc_(h.fsmName) + '</b>' +
    (h.chosen ? '.' : ' because the vendor did not pick an FSM.') + ' Reply to this email to answer the vendor.</p>';
  inner += facts([
    ['Company', h.company], ['Contact', h.contact], ['Email', h.email], ['Phone', h.phone], ['Market', h.market],
    ['Sent', Utilities.formatDate(h.when, LCR_TZ, 'EEE, MMM d h:mm a')], ['Request', h.id]
  ].filter(function (p) { return p[1]; }));
  entries.forEach(function (e, n) {
    inner += '<div style="margin-top:18px;border:1px solid #E5E5E5;border-radius:6px;padding:14px 16px;">' +
      '<div style="' + F + 'font-size:14px;font-weight:bold;color:#2d2a26;margin:0 0 8px;">' + (n + 1) + '. ' + lcrEsc_(LCR_TYPES[e.type] || e.type) + '</div>' +
      facts(lcrEntryFacts_(e)) + '</div>';
  });
  var url = LCR_REVIEW_URL + '?id=' + encodeURIComponent(h.id);
  inner += (typeof cwButton_ === 'function') ? cwButton_('Open on the Ops Hub', url)
    : '<p style="' + F + 'font-size:13px;margin:16px 0 0;"><a href="' + url + '" style="color:#D22730;font-weight:bold;">Open on the Ops Hub</a></p>';
  if (h.missing && h.missing.length) inner += '<p style="' + F + 'font-size:11px;color:#636466;margin:14px 0 0;">No email on the Team Directory for ' + lcrEsc_(h.missing.join(', ')) + ', so they were not copied.</p>';
  var stamp = Utilities.formatDate(h.when, LCR_TZ, 'EEE, MMM d h:mm a');
  if (typeof cwShell_ === 'function') return cwShell_('Ledger Change Request', stamp, inner);
  return '<div style="max-width:680px;margin:0 auto;padding:24px;">' + inner + '</div>';
}

// ------------------------------------------------------------ Ops Hub -----
// Alerts.gs alList_ adds these. Check-offs live on the Alert Status tab like every other alert.
function lcrAlertItems_() {
  var items = [];
  var id = lcrProps_().getProperty('LCR_SHEET_ID') || '';
  if (!id) return items;                               // nothing filed yet: do not create the book from a list build
  var sh = SpreadsheetApp.openById(id).getSheetByName('Requests');
  if (!sh) return items;
  var days = (typeof AL_DAYS !== 'undefined') ? AL_DAYS : 45;
  lcrRows_(sh, LCR_REQ_HEAD).forEach(function (r) {
    var rid = lcrStr_(r.id);
    if (!rid) return;
    var when = (r.submitted_at instanceof Date) ? r.submitted_at : null;
    if (when && (Date.now() - when.getTime()) > days * 86400000) return;
    var n = Number(r.entries || 0);
    items.push({
      key: 'lcr:' + rid, type: 'ledger',
      fsm: (FSM_ROSTER[lcrStr_(r.fsm_key)] ? lcrStr_(r.fsm_key) : LCR_DEFAULT_FSM),
      region: lcrStr_(r.market),
      when: when ? Utilities.formatDate(when, LCR_TZ, "yyyy-MM-dd'T'HH:mm:ss") : '',
      when_nice: when ? Utilities.formatDate(when, LCR_TZ, 'MMM d, h:mm a') : '',
      from: lcrStr_(r.company) + (lcrStr_(r.contact_name) ? ' (' + lcrStr_(r.contact_name) + ')' : ''),
      about: 'Ledger change request, ' + n + (n === 1 ? ' item' : ' items'),
      summary: lcrStr_(r.summary, 400) + (r.fsm_chosen === true || String(r.fsm_chosen).toUpperCase() === 'TRUE' ? '' : ' - Vendor did not pick an FSM'),
      email: lcrStr_(r.email), phone: lcrStr_(r.phone),
      link: 'ledger-requests.html?id=' + encodeURIComponent(rid), ref: rid
    });
  });
  return items;
}
// Called by alSet_ after the Alert Status row is written. status '' reopens.
function lcrAlertSet_(key, status, by) {
  var rid = String(key || '').replace(/^lcr:/, '');
  if (!rid) return;
  var sh = lcrTab_(lcrBook_(), 'Requests', LCR_REQ_HEAD);
  var rows = lcrRows_(sh, LCR_REQ_HEAD);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) !== rid) continue;
    sh.getRange(rows[i]._row, LCR_REQ_HEAD.indexOf('status') + 1, 1, 3).setValues([[status || '', status ? by : '', status ? new Date() : '']]);
    return;
  }
}
function lcrList_(d) {
  var days = Math.min(Math.max(Number(d.days) || 90, 1), 400);
  var id = lcrProps_().getProperty('LCR_SHEET_ID') || '';
  if (!id) return { ok: true, requests: [], statuses: LCR_STATUSES, roster: [], live: false };
  var ss = SpreadsheetApp.openById(id);
  var byReq = {};
  lcrRows_(lcrTab_(ss, 'Entries', LCR_ENT_HEAD), LCR_ENT_HEAD).forEach(function (e) {
    var rid = lcrStr_(e.request_id);
    if (!rid) return;
    (byReq[rid] = byReq[rid] || []).push({
      line: Number(e.line || 0), type: lcrStr_(e.type), account: lcrStr_(e.account),
      months: (e.months instanceof Date) ? Utilities.formatDate(e.months, LCR_TZ, 'MMM yyyy') : lcrStr_(e.months),
      reference_no: lcrStr_(e.reference_no),
      date_1: (e.date_1 instanceof Date) ? Utilities.formatDate(e.date_1, LCR_TZ, 'yyyy-MM-dd') : lcrStr_(e.date_1),
      date_2: (e.date_2 instanceof Date) ? Utilities.formatDate(e.date_2, LCR_TZ, 'yyyy-MM-dd') : lcrStr_(e.date_2),
      amount_on_ledger: e.amount_on_ledger === '' || e.amount_on_ledger === undefined ? '' : Number(e.amount_on_ledger),
      amount_expected: e.amount_expected === '' || e.amount_expected === undefined ? '' : Number(e.amount_expected),
      deduction_type: lcrStr_(e.deduction_type), ask: lcrStr_(e.ask), requested_by: lcrStr_(e.requested_by),
      details: lcrStr_(e.details), file_name: lcrStr_(e.file_name), file_url: lcrStr_(e.file_url)
    });
  });
  var out = [];
  lcrRows_(lcrTab_(ss, 'Requests', LCR_REQ_HEAD), LCR_REQ_HEAD).forEach(function (r) {
    var rid = lcrStr_(r.id);
    if (!rid) return;
    var when = (r.submitted_at instanceof Date) ? r.submitted_at : null;
    if (when && (Date.now() - when.getTime()) > days * 86400000) return;
    var at = (r.handled_at instanceof Date) ? r.handled_at : null;
    out.push({
      id: rid, when: when ? Utilities.formatDate(when, LCR_TZ, "yyyy-MM-dd'T'HH:mm:ss") : '',
      when_nice: when ? Utilities.formatDate(when, LCR_TZ, 'MMM d, h:mm a') : '',
      market: lcrStr_(r.market), company: lcrStr_(r.company), contact_name: lcrStr_(r.contact_name),
      email: lcrStr_(r.email), phone: lcrStr_(r.phone), fsm_key: lcrStr_(r.fsm_key), fsm_name: lcrStr_(r.fsm_name),
      fsm_chosen: (r.fsm_chosen === true || String(r.fsm_chosen).toUpperCase() === 'TRUE'),
      status: lcrStr_(r.status), handled_by: lcrStr_(r.handled_by),
      handled_nice: at ? Utilities.formatDate(at, LCR_TZ, 'MMM d, h:mm a') : '',
      entries: (byReq[rid] || []).sort(function (a, b) { return a.line - b.line; })
    });
  });
  out.sort(function (a, b) { return (b.when || '').localeCompare(a.when || ''); });
  var roster = [];
  Object.keys(FSM_ROSTER).forEach(function (k) {
    if (typeof AL_FSM_GONE !== 'undefined' && AL_FSM_GONE[k]) return;
    roster.push({ key: k, name: String(FSM_ROSTER[k].name || k) });
  });
  return { ok: true, requests: out, statuses: LCR_STATUSES, roster: roster, live: lcrCfg_().live };
}

// ------------------------------------------------------------ editor helpers -----
// Run from the editor (Runner.gs cwRunNow). Creates the book and folder and logs who would be emailed. Sends nothing.
function lcrSetupRun() {
  var ss = lcrBook_(), folder = lcrFolder_(), cfg = lcrCfg_();
  Logger.log('Book ' + ss.getUrl());
  Logger.log('Folder ' + folder.getUrl());
  Logger.log('live ' + cfg.live + ', test_to ' + cfg.test_to + ', extra_to ' + (cfg.extra_to || '(none)'));
  lcrFsmList_().forEach(function (f) {
    Logger.log(f.key + ' / ' + f.name + ' / ' + f.market + ' / email ' + (lcrFsmEmail_(f.key) || 'NOT ON THE TEAM DIRECTORY'));
  });
}
// Flip the live switch from the editor. lcrGoLive(true) sends to the FSM, Angel, Robert and TJ.
function lcrGoLive(on) {
  var sh = lcrBook_().getSheetByName('Config');
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (lcrStr_(v[i][0]).toLowerCase() === 'live') { sh.getRange(i + 1, 2).setValue(!!on); Logger.log('live is now ' + !!on); return; }
}
