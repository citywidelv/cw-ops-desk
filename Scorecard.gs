// Scorecard.gs - FSM scorecard store for the Ops Hub home strip (Nov 21 2026). doPost routes the sc_ prefix here.
// The hub repos are public and the scorecard holds customer names, vendor cost and margin, so the numbers live here behind
// the team passcode. A morning run pulls Dynamics CRM in the browser (cw-ops-desk/scorecard-pull.js) and posts each market.
// Storage: Drive folder CW FSM Scorecard (SC_FOLDER_ID) holding scorecard.json (SC_FILE_ID); Sheet CW FSM Scorecard (SC_SHEET_ID), tab Log.
// Kinds (team passcode): sc_get {} -> {ok, data:{lv,nnv,supplies}}; sc_put {section, data, by} -> {ok, section, bytes}. One section per put.
var SC_NAME = 'CW FSM Scorecard';
var SC_EDITOR = 'tjroberts@gocitywide.com';
// Sales Hub sections (Nov 28 2026): sales_cfg (goals and people), sales_lv and sales_nnv (the morning CRM pull,
// cw-ops-desk/sales-pull.js), sales_mkt (marketing numbers from the Friday weekly report run). sc_get {sections:[...]}
// returns only the sections named. A plain sc_get leaves the sales_ sections out, so the Ops Hub download stays the size it was.
var SC_SECTIONS = { lv: 1, nnv: 1, supplies: 1, platinum: 1, sales_cfg: 1, sales_lv: 1, sales_nnv: 1, sales_mkt: 1, cal_lv: 1 };
var SC_CACHE_KEY = 'sc_json_v1';
var SC_MAX_BYTES = 400000;

function scDispatch(d) {
  if (String(d.passcode || '') !== PASSCODE) return _json({ ok: false, error: 'Wrong passcode.' });
  var kind = String(d.kind || '');
  try {
    if (kind === 'sc_get') return _json(scGet_(d));
    if (kind === 'sc_put') return _json(scPut_(d));
  } catch (e) {
    return _json({ ok: false, error: String(e && e.message || e) });
  }
  return _json({ ok: false, error: 'Unknown scorecard kind ' + kind });
}

function scProps_() { return PropertiesService.getScriptProperties(); }

function scFolder_() {
  var props = scProps_(), id = props.getProperty('SC_FOLDER_ID') || '';
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var folder = DriveApp.createFolder(SC_NAME);
  props.setProperty('SC_FOLDER_ID', folder.getId());
  try { folder.addEditor(SC_EDITOR); } catch (e2) {}
  try {
    var tp = DriveApp.getFoldersByName('Team Portal');
    if (tp.hasNext()) {
      var sub = tp.next().getFoldersByName('Team and Admin');
      if (sub.hasNext()) folder.moveTo(sub.next());
    }
  } catch (e3) {}
  return folder;
}

function scFile_(create) {
  var props = scProps_(), id = props.getProperty('SC_FILE_ID') || '';
  if (id) { try { return DriveApp.getFileById(id); } catch (e) {} }
  if (!create) return null;
  var f = scFolder_().createFile('scorecard.json', '{}', 'application/json');
  props.setProperty('SC_FILE_ID', f.getId());
  return f;
}

function scBook_() {
  var props = scProps_(), id = props.getProperty('SC_SHEET_ID') || '';
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  var ss = SpreadsheetApp.create(SC_NAME);
  props.setProperty('SC_SHEET_ID', ss.getId());
  var sh = ss.getSheets()[0];
  sh.setName('Log');
  sh.getRange(1, 1, 1, 6).setValues([['when', 'by', 'section', 'as_of', 'bytes', 'note']]).setFontWeight('bold');
  sh.setFrozenRows(1);
  try { DriveApp.getFileById(ss.getId()).addEditor(SC_EDITOR); } catch (e2) {}
  try { DriveApp.getFileById(ss.getId()).moveTo(scFolder_()); } catch (e3) {}
  return ss;
}

function scRead_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(SC_CACHE_KEY);
  if (hit) return hit;
  var f = scFile_(false);
  var txt = f ? f.getBlob().getDataAsString() : '{}';
  if (txt.length < 90000) { try { cache.put(SC_CACHE_KEY, txt, 21600); } catch (e) {} }
  return txt;
}

function scGet_(d) {
  var obj = {};
  try { obj = JSON.parse(scRead_() || '{}') || {}; } catch (e) { obj = {}; }
  // Optional {section}: return only that section, so a page that needs one small section (the Team Portal
  // platinum thermometer) does not download the whole scorecard. No section = everything, as before.
  var sec = String((d && d.section) || '');
  if (sec) { var one = {}; if (obj[sec]) one[sec] = obj[sec]; return { ok: true, data: one }; }
  if (d && d.sections && typeof d.sections.forEach === 'function') {
    var some = {};
    d.sections.forEach(function (k) { k = String(k); if (obj[k]) some[k] = obj[k]; });
    return { ok: true, data: some };
  }
  var rest = {};
  Object.keys(obj).forEach(function (k) { if (k.indexOf('sales_') !== 0) rest[k] = obj[k]; });
  return { ok: true, data: rest };
}

function scPut_(d) {
  var section = String(d.section || '');
  if (!SC_SECTIONS[section]) return { ok: false, error: 'Unknown section ' + section + '. Use lv, nnv, supplies, platinum, sales_cfg, sales_lv, sales_nnv, sales_mkt or cal_lv.' };
  if (!d.data || typeof d.data !== 'object') return { ok: false, error: 'Nothing to save.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var f = scFile_(true), obj = {};
    try { obj = JSON.parse(f.getBlob().getDataAsString() || '{}') || {}; } catch (e) { obj = {}; }
    var when = Utilities.formatDate(new Date(), 'America/Los_Angeles', "yyyy-MM-dd'T'HH:mm:ss");
    var by = String(d.by || '').slice(0, 80);
    obj[section] = { data: d.data, saved: when, by: by };
    var txt = JSON.stringify(obj);
    if (txt.length > SC_MAX_BYTES) return { ok: false, error: 'Scorecard is too large to save (' + txt.length + ' bytes).' };
    f.setContent(txt);
    var cache = CacheService.getScriptCache();
    try { if (txt.length < 90000) cache.put(SC_CACHE_KEY, txt, 21600); else cache.remove(SC_CACHE_KEY); } catch (e2) {}
    try {
      scBook_().getSheetByName('Log').appendRow([when, by, section, String(d.data.asOf || ''), JSON.stringify(d.data).length, String(d.note || '').slice(0, 200)]);
    } catch (e3) {}
    var res = { ok: true, section: section, bytes: txt.length, saved: when };
  } finally {
    lock.releaseLock();
  }
  // The same morning post fills the President's Club numbers (Club.gs, Jan 1 2027). It never fails the scorecard save.
  if (section === 'sales_lv' || section === 'sales_nnv') { try { res.club = clubFromPull_(section.slice(6), d.data.club, by); } catch (e4) { res.club = 'skipped: ' + (e4 && e4.message || e4); } }
  return res;
}
