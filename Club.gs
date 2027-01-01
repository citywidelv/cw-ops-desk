// Club.gs - Presidents Club and Achievers store for the Ops Hub, the Sales Hub and presidents-club.html (Jan 2027).
// doPost routes the club_ prefix here: if (k.indexOf('club_') === 0) return clubDispatch(d);
// Own Drive folder and own Sheet (TJ's storage rule): folder "CW Presidents Club" holding club.json, and Sheet "CW Presidents Club"
// with tab Standings (one row per person per posting, which is the year's history) and tab Log.
// Kinds, team passcode: club_get {} -> {ok, data:{cfg, now, goat}}; club_put {part:'cfg'|'now'|'plan', data, by} -> {ok, part, saved}.
// Standings fill themselves: sales-pull.js runs club-pull.js and scPut_ hands the result to clubFromPull_ each morning.
// part 'plan' = {ahead, pct, planPct, through}, saved once a month after Las Vegas closes its books.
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
  if (part !== 'cfg' && part !== 'now' && part !== 'plan') return { ok: false, error: 'Use part cfg, now or plan.' };
  if (!d.data || typeof d.data !== 'object') return { ok: false, error: 'Nothing to save.' };
  if (part === 'cfg' && !(d.data.seats && d.data.people && d.data.programs && d.data.page)) return { ok: false, error: 'The settings are missing seats, people, programs or page.' };
  if (part === 'now' && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.data.asOf || ''))) return { ok: false, error: 'Standings need an as of date.' };
  if (part === 'plan') {
    var q = d.data, n = function (x) { return typeof x === 'number' && isFinite(x); };
    if (!n(q.ahead) || !n(q.pct) || !n(q.planPct) || Math.abs(q.ahead) > 1e6 || q.pct < .2 || q.pct > .6 || q.planPct < .2 || q.planPct > .6 || !/^\d{4}-\d{2}-\d{2}$/.test(String(q.through || ''))) return { ok: false, error: 'The plan gap looks wrong.' };
  }
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var all = clubRead_(), when = Utilities.formatDate(new Date(), 'America/Los_Angeles', "yyyy-MM-dd'T'HH:mm:ss"), ss = clubBook_();
    if (part === 'plan') { all.now = all.now || {}; all.now.lvPlan = { ahead: Math.round(q.ahead), pct: Math.round(q.pct * 1e4) / 1e4, planPct: Math.round(q.planPct * 1e4) / 1e4, through: q.through }; }
    else all[part] = d.data;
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

// Turns one market's morning pull into standings. A pull that fails a check changes nothing and says why.
function clubFromPull_(m, p, by) {
  if (!p) return 'no contest pull';
  if (p.err) return 'skipped: ' + p.err;
  var all = clubRead_(), cfg = all.cfg, old = all.now || {}, now = JSON.parse(JSON.stringify(old)), r4 = function (x) { return Math.round(x * 1e4) / 1e4; };
  var who = function (set) { var o = {}; Object.keys(set || {}).forEach(function (n) { var k = n.toLowerCase(), c = cfg.people.filter(function (x) { return [x.name].concat(x.also || []).some(function (y) { return y.toLowerCase() === k; }); })[0]; if (c) o[c.name] = { role: c.role, x: set[n] }; }); return o; };
  now.by = now.by || {}; now.through = now.through || {};
  var F = who(p.fsms), S = who(p.sellers), fs = Object.keys(F).filter(function (n) { return F[n].role === 'fsm'; }), ss = Object.keys(S).filter(function (n) { return S[n].role === 'se'; });
  if (p.club !== 1 || p.market !== m) return 'skipped: wrong market';
  if (p.start !== cfg.start || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.asOf)) || p.asOf < cfg.start || p.asOf > cfg.end) return 'skipped: dates outside the contest year';
  if (now.through[m] && p.asOf < now.through[m]) return 'skipped: older than what is saved';
  if (!fs.length || !p.mk || !(p.mk.base > 0) || fs.some(function (n) { return !(F[n].x.base > 0); })) return 'skipped: an FSM has no contracts in the pull';
  var was = 0, is = 0, cgm = 0;
  fs.forEach(function (n) { var x = F[n].x; is += x.job + x.con; cgm += x.cgm || 0; was += +(now.by[n] || {}).v || 0; });
  if (was > 20000 && is < was / 2) return 'skipped: credited OS fell by more than half';
  fs.forEach(function (n) { var x = F[n].x, o = { v: Math.round(x.job + x.con), ret: r4(1 - x.lost / x.base) }; if (x.billed > 0) o.gm = r4(x.gm / x.billed); now.by[n] = o; });
  ss.forEach(function (n) { var x = S[n].x, o = { v: Math.round(x.jan), os: Math.round(x.os) }; if (x.low) o.low = Math.round(x.low); if (x.wait) o.wait = Math.round(x.wait); now.by[n] = o; });
  if (m === 'lv') { now.lvGm = Math.round(p.mk.gm + cgm); now.lvRet = r4(1 - p.mk.lost / p.mk.base); }
  now.through[m] = p.asOf; now.posted = true;
  now.asOf = [now.through.lv, now.through.nnv].filter(Boolean).sort()[0];   // the older market, so the page never claims a day one is missing
  var r = clubPut_({ part: 'now', data: now, by: by, note: 'Filled by the morning scorecard, ' + m });
  return r.ok ? 'saved through ' + now.asOf : 'skipped: ' + r.error;
}
