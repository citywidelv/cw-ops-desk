/* VendorRates.gs - CW Team Portal Backend. Build 2026-12-15.
   Vendor rate form (cw-vendor-hub/rates.html) and the Rates card on the Admin Hub
   Vendor Profile (cw-admin-hub/vendor-profile.html) plus the all-vendor list
   (cw-admin-hub/vendor-rates.html).

   Router: doPost must route the vrate_ prefix here, BEFORE doPostBase:
     if (d && String(d.kind||'').indexOf('vrate_') === 0) return vrateDispatch(d);   // Vendor rates (VendorRates.gs), Dec 15 2026
   Without that line a vrate_ call falls through to handlePosting and makes a junk posting.

   STORAGE (TJ's rule: a new page gets its own book and its own folder).
     Book "CW Vendor Rates" (script property VRATE_SHEET_ID) and folder "CW Vendor Rates"
     (VRATE_FOLDER_ID). Both self-provision on first use, TJ added as editor. Move the folder
     under My Drive > Team Portal > Vendors after the first run.
     Tabs: Submissions (one row per send, full answers as JSON), Floor Rates (one row per
     service priced), Handyman Rates (one row per send). Rows are never deleted. The newest
     submission for a vendor is the one the hub uses.

   WHO A SUBMISSION BELONGS TO. Matched on the server, never shown to the vendor:
     1. A profile token (?t= from My Vendor Profile) -> that vendor.
     2. Otherwise the typed email against the directory email and Vendor Contacts
        (vsTargetsForEmail_). One hit -> that vendor. Several -> the one whose company name
        matches best. None -> saved unmatched; the admin list shows it under "Not in the
        directory" with the typed company name, and it can be linked by hand later.
   The vendor sees the same thank you either way, so the page cannot be used to test which
   companies are vendors.

   Kinds, vendor side (no passcode):
     vrate_submit {data, token?}            -> {ok}
     vrate_get    {token}                    -> {ok, vendor:{dba_name, region}}
   Kinds, admin side (team passcode):
     vrate_vendor {vendor_id}                -> {ok, latest, history}
     vrate_list   {market?}                  -> {ok, vendors:[latest per vendor], services}
     vrate_link   {submission_id, vendor_id} -> {ok}   attach an unmatched submission to a vendor
*/

var VRATE_SHEET_PROP = 'VRATE_SHEET_ID';
var VRATE_FOLDER_PROP = 'VRATE_FOLDER_ID';
var VRATE_EDITOR = 'tjroberts@gocitywide.com';
var VRATE_TABS = { SUB: 'Submissions', FLOOR: 'Floor Rates', HANDY: 'Handyman Rates' };
var VRATE_SUB_HEADERS = ['submission_id', 'when', 'vendor_id', 'vendor', 'matched_by', 'market', 'trades',
  'company_typed', 'name', 'email', 'phone', 'floor_count', 'handy_rate', 'notes', 'json', 'linked_by', 'linked_at'];
var VRATE_FLOOR_HEADERS = ['submission_id', 'when', 'vendor_id', 'vendor', 'market', 'service_id', 'service', 'unit',
  'low', 'mid', 'high', 'our_low', 'our_high'];
var VRATE_HANDY_HEADERS = ['submission_id', 'when', 'vendor_id', 'vendor', 'market', 'rate', 'helper', 'after_hours',
  'materials', 'markup_pct', 'skills', 'areas', 'license', 'insured', 'agrees'];
var VRATE_MAX_SERVICES = 60;
var VRATE_RATE_EMAIL = 6;    // sends per email per hour
var VRATE_RATE_ALL = 120;    // sends platform-wide per hour

function vrateOut_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function vrateStr_(v, max) { var s = String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim(); return max ? s.slice(0, max) : s; }
function vrateNum_(v) {
  var s = vrateStr_(v, 20).replace(/[$,%\s]/g, '');
  if (s === '') return '';
  var n = Number(s);
  return isNaN(n) || n < 0 || n > 100000 ? '' : Math.round(n * 100) / 100;
}
function vrateMarket_(v) { return /^n/i.test(String(v || '')) || /north|reno/i.test(String(v || '')) ? 'nnv' : 'lv'; }
function vrateMarketName_(k) { return k === 'nnv' ? 'Northern Nevada' : 'Las Vegas'; }

function vrateDispatch(d) {
  var kind = String(d.kind || '');
  try {
    if (kind === 'vrate_submit') return vrateOut_(vrateSubmit_(d));
    if (kind === 'vrate_get') return vrateOut_(vrateGet_(d));
    if (String(d.passcode || '') === '' || String(d.passcode || '') !== vdPass_()) return vrateOut_({ ok: false, error: 'Wrong passcode.' });
    if (kind === 'vrate_vendor') return vrateOut_(vrateVendor_(d));
    if (kind === 'vrate_list') return vrateOut_(vrateList_(d));
    if (kind === 'vrate_link') return vrateOut_(vrateLink_(d));
  } catch (e) {
    return vrateOut_({ ok: false, error: String(e && e.message || e), where: kind });
  }
  return vrateOut_({ ok: false, error: 'Unknown vrate kind ' + kind });
}

// ------------------------------------------------------------ storage -----

function vrateFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(VRATE_FOLDER_PROP) || '', f = null;
  if (id) { try { f = DriveApp.getFolderById(id); } catch (e) { f = null; } }
  if (!f) {
    f = DriveApp.createFolder('CW Vendor Rates');
    props.setProperty(VRATE_FOLDER_PROP, f.getId());
    try { f.addEditor(VRATE_EDITOR); } catch (e2) {}
  }
  return f;
}
function vrateSS_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(VRATE_SHEET_PROP) || '', ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('CW Vendor Rates');
    props.setProperty(VRATE_SHEET_PROP, ss.getId());
    try { DriveApp.getFileById(ss.getId()).addEditor(VRATE_EDITOR); } catch (e2) {}
    try { DriveApp.getFileById(ss.getId()).moveTo(vrateFolder_()); } catch (e3) {}
  }
  return ss;
}
function vrateTab_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    var first = ss.getSheets()[0];
    if (ss.getSheets().length === 1 && first.getLastRow() === 0 && /^Sheet1$/.test(first.getName())) { sh = first; sh.setName(name); }
    else sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#D22730').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    return sh;
  }
  var lastC = Math.max(sh.getLastColumn(), 1);
  var have = sh.getRange(1, 1, 1, lastC).getValues()[0].map(function (x) { return String(x); });
  var missing = headers.filter(function (h) { return have.indexOf(h) < 0; });
  if (missing.length) sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
  return sh;
}
function vrateAppend_(sh, rows) {
  if (!rows.length) return;
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  var vals = rows.map(function (o) { return head.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; }); });
  var lock = null;
  try { lock = LockService.getScriptLock(); lock.waitLock(15000); } catch (e) { lock = null; }
  try {
    var start = sh.getLastRow() + 1;
    sh.getRange(start, 1, vals.length, head.length).setValues(vals);
    SpreadsheetApp.flush();
  } finally { try { if (lock) lock.releaseLock(); } catch (e2) {} }
}
function vrateRows_(sh) {
  var last = sh.getLastRow(), lastC = Math.max(sh.getLastColumn(), 1);
  if (last < 2) return [];
  var head = sh.getRange(1, 1, 1, lastC).getValues()[0].map(String);
  return sh.getRange(2, 1, last - 1, lastC).getValues().map(function (r, i) {
    var o = { _row: i + 2 };
    head.forEach(function (h, c) { var v = r[c]; o[h] = v instanceof Date ? Utilities.formatDate(v, 'America/Los_Angeles', 'yyyy-MM-dd HH:mm') : v; });
    return o;
  }).filter(function (o) { return o.submission_id; });
}

// ------------------------------------------------------------ vendor side --

function vrateRateOk_(email) {
  try {
    var c = CacheService.getScriptCache(), k1 = 'vrate_rl:' + email, k2 = 'vrate_rl_all';
    var n1 = Number(c.get(k1) || 0), n2 = Number(c.get(k2) || 0);
    if (n1 >= VRATE_RATE_EMAIL || n2 >= VRATE_RATE_ALL) return false;
    c.put(k1, String(n1 + 1), 3600); c.put(k2, String(n2 + 1), 3600);
  } catch (e) {}
  return true;
}
function vrateNorm_(s) { return String(s || '').toLowerCase().replace(/\b(llc|inc|co|corp|company|the|services?)\b/g, '').replace(/[^a-z0-9]/g, ''); }

// Who is this? Token first, then email. Returns {v, by} or {v:null, by:'unmatched'}.
function vrateWho_(d, email, company) {
  if (vrateStr_(d.token)) {
    var a = vsAuth_(d, false);
    if (!a.error) return { v: a.v, by: 'profile link', actor: a.actor, actor_email: a.actor_email };
  }
  if (!email) return { v: null, by: 'unmatched' };
  var ss = vdSS_(), hits = vsTargetsForEmail_(ss, email);
  if (hits.length === 1) return { v: hits[0].v, by: 'email' };
  if (hits.length > 1) {
    var want = vrateNorm_(company), best = null;
    hits.forEach(function (h) { var n = vrateNorm_(h.v.dba_name); if (want && n && (n.indexOf(want) >= 0 || want.indexOf(n) >= 0)) best = best || h; });
    return best ? { v: best.v, by: 'email and company' } : { v: hits[0].v, by: 'email (shared by ' + hits.length + ' vendors, check)' };
  }
  return { v: null, by: 'unmatched' };
}

function vrateGet_(d) {
  var a = vsAuth_(d, false);
  if (a.error) return { ok: false, error: a.error, expired: !!a.expired };
  return { ok: true, vendor: { dba_name: a.v.dba_name, region: vsMarketKey_(a.v) } };
}

function vrateSubmit_(d) {
  var THANKS = { ok: true };
  if (vrateStr_(d.company_fax) || vrateStr_(d.website_hp)) return THANKS;   // honeypot
  var x = d.data || {};
  var email = vrateStr_(x.email, 160).toLowerCase();
  if (!vrateStr_(d.token) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Type a good email address.' };
  if (!vrateRateOk_(email || vrateStr_(d.token, 40))) return { ok: false, error: 'Too many sends from this email. Try again in an hour.' };

  var market = vrateMarket_(x.region);
  var trades = (Array.isArray(x.trades) ? x.trades : []).map(function (t) { return vrateStr_(t, 10); }).filter(function (t) { return t === 'floor' || t === 'handy'; });
  if (!trades.length) return { ok: false, error: 'Pick the work you do.' };
  if (trades.indexOf('handy') >= 0 && market !== 'nnv') trades = trades.filter(function (t) { return t !== 'handy'; });

  var floor = [];
  if (trades.indexOf('floor') >= 0) {
    (Array.isArray(x.floor) ? x.floor : []).slice(0, VRATE_MAX_SERVICES).forEach(function (f) {
      var row = { service_id: vrateStr_(f.id, 30).replace(/[^a-z0-9_]/gi, ''), service: vrateStr_(f.name, 80), unit: vrateStr_(f.unit, 12) || 'sq ft',
        low: vrateNum_(f.low), mid: vrateNum_(f.mid), high: vrateNum_(f.high), our_low: vrateNum_(f.our_low), our_high: vrateNum_(f.our_high) };
      if (row.service_id && (row.low !== '' || row.mid !== '' || row.high !== '')) floor.push(row);
    });
  }
  var hx = x.handy || null, handy = null;
  if (trades.indexOf('handy') >= 0 && hx) {
    handy = { rate: vrateNum_(hx.rate), helper: vrateNum_(hx.helper), after_hours: vrateNum_(hx.after_hours),
      materials: vrateStr_(hx.materials, 40), markup_pct: vrateNum_(hx.markup_pct),
      skills: (Array.isArray(hx.skills) ? hx.skills : []).slice(0, 40).map(function (s) { return vrateStr_(s, 60); }).join(', '),
      areas: (Array.isArray(hx.areas) ? hx.areas : []).slice(0, 20).map(function (s) { return vrateStr_(s, 40); }).join(', '),
      license: vrateStr_(hx.license, 40), insured: vrateStr_(hx.insured, 5), agrees: hx.agrees === true ? 'Yes' : 'No' };
    if (handy.rate === '') return { ok: false, error: 'Type your handyman rate per hour.' };
    if (handy.agrees !== 'Yes') return { ok: false, error: 'Check the box to agree to the 2 hour minimum and no trip fee.' };
  }
  if (!floor.length && !handy) return { ok: false, error: 'Give at least one price.' };

  var company = vrateStr_(x.company, 120), who = vrateWho_(d, email, company);
  var v = who.v, vid = v ? v.vendor_id : '', vname = v ? v.dba_name : '';
  var now = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm');
  var sid = 'VR-' + Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyMMdd') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  var ex = x.floor_extras || {};
  var extras = trades.indexOf('floor') >= 0 ? {
    furn_heavy: vrateNum_(ex.furn_heavy), furn_none: vrateNum_(ex.furn_none), big10_pct: vrateNum_(ex.big10_pct), big25_pct: vrateNum_(ex.big25_pct),
    min_charge: vrateNum_(ex.min_charge), nights: vrateStr_(ex.nights, 20), nights_pct: vrateNum_(ex.nights_pct), capacity_sf: vrateNum_(ex.capacity_sf),
    equipment: (Array.isArray(ex.equipment) ? ex.equipment : []).slice(0, 20).map(function (s) { return vrateStr_(s, 60); })
  } : null;
  var json = JSON.stringify({ floor: floor, floor_extras: extras, handy: handy, groups: x.groups || [] });

  var ss = vrateSS_();
  vrateAppend_(vrateTab_(ss, VRATE_TABS.SUB, VRATE_SUB_HEADERS), [{
    submission_id: sid, when: now, vendor_id: vid, vendor: vname, matched_by: who.by, market: vrateMarketName_(market), trades: trades.join(','),
    company_typed: company || (v ? v.dba_name : ''), name: vrateStr_(x.name, 80) || who.actor || '', email: email || who.actor_email || '', phone: vrateStr_(x.phone, 40),
    floor_count: floor.length, handy_rate: handy ? handy.rate : '', notes: vrateStr_(x.notes, 2000), json: json.slice(0, 45000)
  }]);
  vrateAppend_(vrateTab_(ss, VRATE_TABS.FLOOR, VRATE_FLOOR_HEADERS), floor.map(function (f) {
    return { submission_id: sid, when: now, vendor_id: vid, vendor: vname, market: vrateMarketName_(market), service_id: f.service_id, service: f.service, unit: f.unit,
      low: f.low, mid: f.mid, high: f.high, our_low: f.our_low, our_high: f.our_high };
  }));
  if (handy) {
    var hrow = { submission_id: sid, when: now, vendor_id: vid, vendor: vname, market: vrateMarketName_(market) };
    Object.keys(handy).forEach(function (k) { hrow[k] = handy[k]; });
    vrateAppend_(vrateTab_(ss, VRATE_TABS.HANDY, VRATE_HANDY_HEADERS), [hrow]);
  }

  // Vendor Activity feed (Admin Hub > Vendor Activity) so the office sees it came in.
  try {
    vsAct_(vdSS_(), { vendor_id: vid, vendor: vname || company, market: vrateMarketName_(market), type: 'rates',
      summary: 'Sent rates: ' + [floor.length ? floor.length + ' floor and carpet service' + (floor.length === 1 ? '' : 's') : '', handy ? 'handyman $' + handy.rate + '/hr' : ''].filter(String).join(', ') + (vid ? '' : ' (not matched to a vendor)'),
      detail: [['Submission', '', sid], ['Matched by', '', who.by]], actor: vrateStr_(x.name, 80) || who.actor || '', actor_email: email || who.actor_email || '', ref: sid });
  } catch (e) {}
  return THANKS;
}

// ------------------------------------------------------------ admin side ---

function vrateParse_(s) {
  var o = { _row: s._row, submission_id: s.submission_id, when: s.when, vendor_id: s.vendor_id, vendor: s.vendor, matched_by: s.matched_by,
    market: s.market, trades: s.trades, company_typed: s.company_typed, name: s.name, email: s.email, phone: s.phone, notes: s.notes };
  try { var j = JSON.parse(s.json || '{}'); o.floor = j.floor || []; o.floor_extras = j.floor_extras || null; o.handy = j.handy || null; } catch (e) { o.floor = []; }
  return o;
}
function vrateVendor_(d) {
  var vid = vrateStr_(d.vendor_id, 20);
  if (!vid) return { ok: false, error: 'No vendor.' };
  var ss = vrateSS_(), subs = vrateRows_(vrateTab_(ss, VRATE_TABS.SUB, VRATE_SUB_HEADERS)).filter(function (s) { return String(s.vendor_id) === vid; });
  subs.sort(function (a, b) { return String(a.when) < String(b.when) ? 1 : -1; });
  return { ok: true, latest: subs.length ? vrateParse_(subs[0]) : null,
    history: subs.slice(0, 20).map(function (s) { return { submission_id: s.submission_id, when: s.when, name: s.name, trades: s.trades, floor_count: s.floor_count, handy_rate: s.handy_rate }; }) };
}
function vrateList_(d) {
  var want = d.market ? vrateMarketName_(vrateMarket_(d.market)) : '';
  var ss = vrateSS_(), subs = vrateRows_(vrateTab_(ss, VRATE_TABS.SUB, VRATE_SUB_HEADERS));
  subs.sort(function (a, b) { return String(a.when) < String(b.when) ? 1 : -1; });
  var seen = {}, out = [];
  subs.forEach(function (s) {
    if (want && s.market !== want) return;
    var key = s.vendor_id ? 'v:' + s.vendor_id : 'u:' + String(s.email).toLowerCase() + '|' + vrateNorm_(s.company_typed);
    if (seen[key]) { seen[key].sends++; return; }
    var p = vrateParse_(s); p.sends = 1; seen[key] = p; out.push(p);
  });
  // Directory status for matched vendors, so the list can show active / in process / prospect.
  try {
    var dir = {}; vdAllRows_(vdSS_()).forEach(function (v) { if (v.vendor_id) dir[v.vendor_id] = v; });
    out.forEach(function (o) { var v = dir[o.vendor_id]; if (v) { o.status = v.status || ''; o.vendor = v.dba_name || o.vendor; } });
  } catch (e) {}
  return { ok: true, vendors: out, count: out.length };
}
function vrateLink_(d) {
  var sid = vrateStr_(d.submission_id, 30), vid = vrateStr_(d.vendor_id, 20);
  if (!sid || !vid) return { ok: false, error: 'Pick a submission and a vendor.' };
  var v = vpFindVendor_(vdSS_(), vid);
  if (!v) return { ok: false, error: 'No vendor ' + vid + ' in the directory.' };
  var ss = vrateSS_(), who = vrateStr_(d.who || d.by, 80) || 'admin', now = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm'), n = 0;
  [[VRATE_TABS.SUB, VRATE_SUB_HEADERS], [VRATE_TABS.FLOOR, VRATE_FLOOR_HEADERS], [VRATE_TABS.HANDY, VRATE_HANDY_HEADERS]].forEach(function (t) {
    var sh = vrateTab_(ss, t[0], t[1]), head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    var cId = head.indexOf('vendor_id') + 1, cName = head.indexOf('vendor') + 1, cBy = head.indexOf('linked_by') + 1, cAt = head.indexOf('linked_at') + 1, cM = head.indexOf('matched_by') + 1;
    vrateRows_(sh).forEach(function (r) {
      if (r.submission_id !== sid) return;
      sh.getRange(r._row, cId).setValue(vid); sh.getRange(r._row, cName).setValue(v.dba_name); n++;
      if (cBy) sh.getRange(r._row, cBy).setValue(who);
      if (cAt) sh.getRange(r._row, cAt).setValue(now);
      if (cM) sh.getRange(r._row, cM).setValue('linked by hand');
    });
  });
  return { ok: true, rows: n, vendor: v.dba_name };
}
