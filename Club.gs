// Club.gs - Presidents Club and Achievers store for the Ops Hub, the Sales Hub and presidents-club.html (Jan 2027).
// doPost routes the club_ prefix here: if (k.indexOf('club_') === 0) return clubDispatch(d);
// Own Drive folder and own Sheet (TJ's storage rule): folder "CW Presidents Club" holding club.json, and Sheet "CW Presidents Club"
// with tab Standings (one row per person per posting, which is the year's history) and tab Log.
// Kinds, team passcode: club_get {} -> {ok, data:{cfg, now, goat}}; club_put {part:'cfg'|'now', data, by} -> {ok, part, saved}.
// goat = Las Vegas G.O.A.T. of the Month winners for the contest year, read live from CW Recognition (recWall_ in Recognition.gs). Nobody types entries.
// now.lvPlan {ahead, pct, planPct} = Las Vegas gross margin year to date against plan. Only the gap is stored, never the plan itself.
var CLUB_NAME = 'CW Presidents Club';
var CLUB_EDITOR = 'tjroberts@gocitywide.com';

function clubDispatch(d) {
  if (String(d.passcode || '') !== PASSCODE) return _json({ ok: false, error: 'Wrong passcode.' });
  try {
    if (d.kind === 'club_get') { var all = clubRead_(); all.goat = clubGoat_(all.cfg); return _json({ ok: true, data: all }); }
    if (d.kind === 'club_put') return _json(clubPut_(d));
  } catch (e) { return _json({ ok: false, error: String(e && e.message || e) }); }
  return _json({ ok: false, error: 'Unknown club kind ' + d.kind });
}
function clubProps_() { return PropertiesService.getScriptProperties(); }
function clubFile_() {
  var props = clubProps_(), id = props.getProperty('CLUB_FILE_ID');
  if (id) return DriveApp.getFileById(id);
  var folder = DriveApp.createFolder(CLUB_NAME), f = folder.createFile('club.json', '{}', 'application/json');
  folder.addEditor(CLUB_EDITOR);
  props.setProperty('CLUB_FOLDER_ID', folder.getId());
  props.setProperty('CLUB_FILE_ID', f.getId());
  return f;
}
function clubBook_() {
  var props = clubProps_(), id = props.getProperty('CLUB_SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.create(CLUB_NAME), a = ss.getSheets()[0].setName('Standings'), b = ss.insertSheet('Log');
  a.appendRow(['as_of', 'name', 'credited', 'os_part', 'gross_margin', 'retention']); a.setFrozenRows(1);
  b.appendRow(['when', 'by', 'part', 'note']); b.setFrozenRows(1);
  props.setProperty('CLUB_SHEET_ID', ss.getId());
  clubFile_();
  var f = DriveApp.getFileById(ss.getId()); f.addEditor(CLUB_EDITOR); f.moveTo(DriveApp.getFolderById(props.getProperty('CLUB_FOLDER_ID')));
  return ss;
}
function clubRead_() { return JSON.parse(clubFile_().getBlob().getDataAsString() || '{}'); }
function clubGoat_(cfg) {
  try {
    var yr = Number(cfg && cfg.year), r = recWall_();
    return (r.items || []).filter(function (w) { return w.type === 'goat' && w.region === 'Las Vegas' && w.year === yr; })
      .map(function (w) { return { m: w.month, name: w.name }; });
  } catch (e) { return null; }
}
function clubPut_(d) {
  var part = String(d.part || '');
  if (part !== 'cfg' && part !== 'now') return { ok: false, error: 'Use part cfg or now.' };
  if (!d.data || typeof d.data !== 'object') return { ok: false, error: 'Nothing to save.' };
  if (part === 'cfg' && !(d.data.seats && d.data.people && d.data.programs && d.data.page)) return { ok: false, error: 'The settings are missing seats, people, programs or page.' };
  if (part === 'now' && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.data.asOf || ''))) return { ok: false, error: 'Standings need an as of date.' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var all = clubRead_(), when = Utilities.formatDate(new Date(), 'America/Los_Angeles', "yyyy-MM-dd'T'HH:mm:ss"), ss = clubBook_();
    all[part] = d.data;
    clubFile_().setContent(JSON.stringify(all));
    if (part === 'now') {
      var by = d.data.by || {}, rows = Object.keys(by).map(function (n) { var x = by[n]; return [d.data.asOf, n, x.v, x.os, x.gm, x.ret].map(function (v) { return v == null ? '' : v; }); });
      var sh = ss.getSheetByName('Standings');
      if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
    }
    ss.getSheetByName('Log').appendRow([when, String(d.by || '').slice(0, 80), part, String(d.note || '').slice(0, 200)]);
    return { ok: true, part: part, saved: when };
  } finally { lock.releaseLock(); }
}
