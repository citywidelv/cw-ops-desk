// ============================================================
// VendorDirectory.gs - the Active Vendors directory (Aug 2026)
// File in the CW Solicitations Apps Script project.
// Routing: doPost in Code.gs routes any kind starting 'vd_' to vdDispatch(data).
// Kinds: vd_setup, vd_seed, vd_append, vd_region_backfill, vd_list, vd_save,
//        vd_patch, vd_types, vd_intake, vd_bc_seed, vd_bc_list, vd_bc_send,
//        vd_invite (Sep 11 2026, Invite a New Vendor on the Ops Hub)
//        vd_bc_rows, vd_bc_upsert, vd_bom_auth, vd_bom_setpass, vd_bom_asana (Sep 4 2026, Admin Hub)
//        vd_coi_* -> coiDispatch in CoiRequest.gs (Sep 5 2026, customer COI requests)
//        vd_act_* -> actDispatch in ActLedger.gs (Sep 5 2026, digital ACT and Ledger Changes)
// Aug 22 2026: VD_HEADERS gained last_audit, audit_result, audit_next_due, audit_pdf,
// written by VendorAudit.gs and shown on vendors.html.
//
// Purpose: one internal roster of every vendor City Wide can actually call.
// Janitorial is one bucket. Everything else is grouped by service type, and the
// service-type list is a Sheet tab, so ops adds a category without a deployment.
//
// Own spreadsheet ("CW Vendor Directory"), created by vd_setup and remembered in
// the VD_SHEET_ID script property. It deliberately does NOT share the Violation
// Notices book: that book's Roster tab is a CRM snapshot owned by the violation
// and insurance flows, and joining them would make two systems fight over status.
// bc_vendor_no is carried on every row as the join key back to Dynamics and to
// that Roster, so the two can be reconciled without being coupled.
//
// Aug 22 2026: the vendor list is split into two tabs, one per market
// ("Vendors Las Vegas" and "Vendors Northern Nevada"). The old single "Vendors"
// tab is migrated once by vd_setup, then renamed and hidden as an archive.
// A vendor marked Both lives on the Las Vegas tab and still shows under both
// markets on the page. Every reader and writer below goes through the helpers
// vdVendorSheets_ / vdAllRows_ / vdTabFor_, so nothing else needs to know which
// tab a row sits on.
//
// Aug 22 2026: background checks. Two more tabs, "Background checks Las Vegas"
// and "Background checks Northern Nevada", hold one row per cleaner with a
// completed check. vd_list returns, per vendor, the names whose status is
// Cleared (or blank). The Ops Hub shows those names only; nothing about them
// ever goes to the vendor site. The team maintains the tabs by hand: a new row
// with the vendor and the person's name is enough, vendor_id is optional and
// wins when present, otherwise the vendor column is matched to dba_name or
// legal_name, case-insensitive.
//
// Privacy: business_address is stored in the Sheet and NEVER returned by vd_list.
// Several vendors registered a home address. The directory shows city and state.
//
// Gating: every kind except vd_intake requires the team passcode, checked here on
// the server. The pages that call this are in a public repo; the passcode is the
// only wall, exactly as with vio_* and ins_*.
// ============================================================

var VD_TABS = { VENDORS: 'Vendors', TYPES: 'Service Types', INTAKE: 'Intake Log' };
var VD_PROP = 'VD_SHEET_ID';

// One vendor tab per market. Region on the row still wins; the tab is where the
// row lives and the default region when the cell is blank.
var VD_VENDOR_TABS = [
  { key: 'lv',  name: 'Vendors Las Vegas',       region: 'Las Vegas' },
  { key: 'nnv', name: 'Vendors Northern Nevada', region: 'Northern Nevada' }
];
var VD_ARCHIVE_TAB = 'Vendors (archive, do not edit)';

var VD_BC_TABS = [
  { key: 'lv',  name: 'Background checks Las Vegas' },
  { key: 'nnv', name: 'Background checks Northern Nevada' }
];
var VD_BC_HEADERS = [
  'vendor_id', 'vendor', 'last_name', 'first_name', 'status', 'check_type',
  'ten_year', 'first_check', 'most_recent_check', 'vf_file_no',
  'roster_company_as_typed', 'notes', 'added',
  // Sep 4 2026: Admin Hub review columns. result is the Business Operations
  // Manager's call. Sep 19 2026: Clear / Not clear / Pending (the Verified First
  // terms; never "failed"). Legacy Pass / Fail rows are normalized by vdBcRes_.
  // status keeps driving the Ops Hub list.
  'result', 'result_date', 'reviewed_by', 'market',
  // Sep 4 2026: source = who ran the check. 'City Wide' (Verified First, ordered by
  // City Wide) or 'Vendor submitted' (the vendor uploaded a passing check they ran).
  'source'
];
var VD_BC_SOURCES = ['City Wide', 'Vendor submitted'];
var VD_BC_STATUS = ['Cleared', 'Pending', 'Removed'];
var VD_BC_RESULT = ['Clear', 'Not clear', 'Pending'];
// Sep 19 2026: every read and write of result goes through this. Pass / Fail were the
// original values; "Clear" / "Not clear" is City Wide's access decision, not a verdict on
// the person, and no reason is ever stored. Old rows keep working until migrated.
function vdBcRes_(v) {
  v = vdStr_(v);
  if (v === 'Pass' || v === 'Passed' || v === 'Cleared') return 'Clear';
  if (v === 'Fail' || v === 'Failed' || v === 'Not cleared' || v === 'Did not clear') return 'Not clear';
  return v;
}
// One-time migration of the stored values on both tabs. Run once from Runner.gs:
// cwRunNow -> vdBcMigrateResults_(). Safe to re-run; it only touches Pass / Fail cells.
function vdBcMigrateResults_() {
  var ss = vdSS_(), col = VD_BC_HEADERS.indexOf('result') + 1, n = 0;
  VD_BC_TABS.forEach(function (b) {
    var sh = ss.getSheetByName(b.name);
    if (!sh || sh.getLastRow() < 2) return;
    var rng = sh.getRange(2, col, sh.getLastRow() - 1, 1), vals = rng.getValues(), hit = false;
    vals.forEach(function (r) { var nv = vdBcRes_(r[0]); if (nv !== vdStr_(r[0])) { r[0] = nv; hit = true; n++; } });
    if (hit) rng.setValues(vals);
  });
  return n;
}
var VD_BC_TYPES = ['Standard', '10-Year', 'Standard + 10-Year'];
// Sep 4 2026: the Admin Hub has its own passcode (script property BOM_PASSCODE, set
// with vd_bom_setpass using the team passcode). It unlocks only the kinds below.
var VD_BOM_PROP = 'BOM_PASSCODE';
var VD_BOM_KINDS = ['vd_bom_auth', 'vd_list', 'vd_bc_list', 'vd_bc_rows', 'vd_bc_upsert', 'vd_bom_asana', 'vd_types',
  // Sep 5 2026: customer COI requests (CoiRequest.gs) are BOM work too.
  'vd_coi_context', 'vd_coi_submit', 'vd_coi_rows', 'vd_coi_status'];

var VD_HEADERS = [
  'vendor_id', 'status', 'dba_name', 'legal_name', 'service_types', 'region',
  'contact_name', 'email', 'phone', 'business_phone', 'website', 'business_address',
  'city_state', 'years_in_business', 'crew_ft', 'crew_pt', 'metro_areas',
  'services_desc', 'workers_comp', 'general_liability', 'background_checks',
  'sut_paid', 'wage_compliance', 'documented_pay', 'i9_collected', 'daily_supervision',
  'concern_process', 'ref1_company', 'ref1_name', 'ref1_phone', 'ref1_email',
  'ref2_company', 'ref2_name', 'ref2_phone', 'ref2_email', 'family_involvement',
  'additional_notes', 'business_card_url', 'has_brochures', 'has_cards',
  'bc_vendor_no', 'ic_type', 'cw_start_date', 'cw_clients', 'monthly_revenue',
  'gl_exp', 'wc_exp', 'source', 'eval_date', 'added_by', 'updated',
  'internal_notes', 'hide', 'outreach', 'license_no', 'trade_raw',
  // Aug 22 2026: quarterly audit columns, written by VendorAudit.gs (audit_submit)
  'last_audit', 'audit_result', 'audit_next_due', 'audit_pdf'
];

var VD_TYPE_HEADERS = ['slug', 'name', 'description', 'sort', 'active'];

var VD_INTAKE_HEADERS = [
  'received', 'submission_id', 'business_name', 'contact_name', 'email', 'phone',
  'region', 'service_types', 'matched_vendor_id', 'action', 'raw'
];

// Vendors carrying any of these are janitorial and live on the Janitorial page.
var VD_JANITORIAL = 'janitorial';

// Statuses that count as a vendor City Wide can call today. Everything else is
// visible but badged, because an FSM still needs to see who is in the pipeline.
var VD_LIVE_STATUS = ['Active', 'Waiting for Account', 'In Progress'];

// Outreach targets. They are real rows with real service types, but they sit in
// their own branch so nobody dispatches one by accident.
var VD_PROSPECT_STATUS = ['Prospect', 'Do Not Contact'];

// The two markets. 'Both' shows under each. Anything unrecognised or blank falls
// to Las Vegas, which is where every record City Wide has handed over came from.
var VD_REGIONS = [
  { key: 'lv',  name: 'Las Vegas',       match: ['las vegas', 'lv', 'southern nevada'] },
  { key: 'nnv', name: 'Northern Nevada', match: ['northern nevada', 'nnv', 'reno', 'sparks', 'carson'] }
];

function vdRegion_(raw) {
  var s = vdStr_(raw).toLowerCase();
  if (!s) return 'Las Vegas';
  if (s.indexOf('both') >= 0) return 'Both';
  for (var i = 0; i < VD_REGIONS.length; i++) {
    for (var j = 0; j < VD_REGIONS[i].match.length; j++) {
      if (s.indexOf(VD_REGIONS[i].match[j]) >= 0) return VD_REGIONS[i].name;
    }
  }
  return 'Las Vegas';
}

function vdInRegion_(region, key) {
  if (region === 'Both') return true;
  var r = VD_REGIONS.filter(function (x) { return x.key === key; })[0];
  return !!r && region === r.name;
}

// ------------------------------------------------------------ plumbing -----

function vdPass_() {
  try { if (typeof PASSCODE !== 'undefined') return PASSCODE; } catch (e) {}
  return PropertiesService.getScriptProperties().getProperty('PASSCODE') || '';
}

function vdBomPass_() {
  return PropertiesService.getScriptProperties().getProperty(VD_BOM_PROP) || '';
}

function vdOut_(o) {
  // Uses Code.gs's _json when present so every handler answers the same shape.
  try { if (typeof _json === 'function') return _json(o); } catch (e) {}
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

function vdDispatch(data) {
  var kind = String(data.kind || '');

  // Jotform cannot send the team passcode. It carries a shared secret instead,
  // and it can only ever create an In Progress row, never read or edit one.
  if (kind === 'vd_intake') return vdIntake_(data);

  var teamOk = (data.passcode || '') !== '' && (data.passcode || '') === vdPass_();
  // Sep 5 2026: every account-change kind (ActLedger.gs) is BOM work too, except setup and seed.
  var bomKind = VD_BOM_KINDS.indexOf(kind) >= 0 || (/^vd_act_/.test(kind) && kind !== 'vd_act_setup' && kind !== 'vd_act_seed');
  var bomOk = !teamOk && vdBomPass_() && (data.passcode || '') === vdBomPass_() && bomKind;
  if (!teamOk && !bomOk) return vdOut_({ ok: false, error: 'Wrong passcode.' });
  data._bom = bomOk;

  if (kind === 'vd_bom_auth') return vdOut_({ ok: true, who: bomOk ? 'bom' : 'team' });
  // Sep 5 2026: ACT and Ledger Changes (digital ACT) live in ActLedger.gs.
  if (kind.indexOf('vd_act_') === 0) return actDispatch(data);
  // Sep 5 2026: customer certificate of insurance requests live in CoiRequest.gs.
  if (kind.indexOf('vd_coi_') === 0) return coiDispatch(data);
  if (kind === 'vd_bom_setpass') return vdBomSetPass_(data);
  if (kind === 'vd_bom_asana') return vdBomAsana_(data);
  if (kind === 'vd_bc_rows') return vdBcRows_(data);
  if (kind === 'vd_bc_upsert') return vdBcUpsert_(data);
  if (kind === 'vd_ids_repair') return data._bom ? vdOut_({ ok: false, error: 'Team passcode required.' }) : vdIdsRepair_(data);
  if (kind === 'vd_setup') return vdSetup_(data);
  if (kind === 'vd_seed')  return vdSeed_(data);
  if (kind === 'vd_append') return vdAppend_(data);
  if (kind === 'vd_region_backfill') return vdRegionBackfill_(data);
  if (kind === 'vd_list')  return vdList_(data);
  if (kind === 'vd_save')  return vdSave_(data);
  if (kind === 'vd_patch') return vdPatch_(data);
  if (kind === 'vd_types') return vdTypes_(data);
  if (kind === 'vd_inv_roster') return vdInvRoster_(data);
  if (kind === 'vd_invite') return vdInvite_(data);
  if (kind === 'vd_bc_seed') return vdBcSeed_(data);
  if (kind === 'vd_bc_list') return vdBcList_(data);
  if (kind === 'vd_bc_send') return vdBcSend_(data);
  return vdOut_({ ok: false, error: 'Unknown vd kind' });
}

function vdSS_() {
  // Router over the vendor family of workbooks (Books.gs): the directory
  // itself plus Onboarding, Background Checks, Do Not Email and Audits,
  // each its own file. Tab names decide which file answers.
  return cwRouter_('vd');
}

function vdTab_(ss, name, headers, color) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground(color).setFontColor('#FFFFFF');
  sh.setFrozenRows(1);
  return sh;
}

function vdStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'America/Los_Angeles', 'yyyy-MM-dd');
  return String(v == null ? '' : v).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}

function vdYes_(v) { return vdStr_(v).toLowerCase() === 'yes'; }
function vdTrue_(v) { return vdStr_(v).toUpperCase() === 'TRUE'; }

function vdSlugs_(v) {
  return vdStr_(v).split(',').map(function (s) { return s.trim().toLowerCase(); })
    .filter(function (s) { return s; });
}

function vdRows_(sh) {
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return { head: vals[0] || [], rows: [] };
  var head = vals[0].map(function (h) { return vdStr_(h); });
  var rows = [];
  for (var i = 1; i < vals.length; i++) {
    var o = { _row: i + 1 };
    for (var c = 0; c < head.length; c++) if (head[c]) o[head[c]] = vdStr_(vals[i][c]);
    rows.push(o);
  }
  return { head: head, rows: rows };
}

// ------------------------------------------------------------ market tabs --

// The vendor sheets in order. Before migration (no market tabs yet) this falls
// back to the legacy single tab so nothing breaks between deploy and setup.
function vdVendorSheets_(ss) {
  var out = [];
  VD_VENDOR_TABS.forEach(function (t) {
    var sh = ss.getSheetByName(t.name);
    if (sh) out.push({ sh: sh, tab: t });
  });
  if (!out.length) {
    var legacy = ss.getSheetByName(VD_TABS.VENDORS);
    if (legacy) out.push({ sh: legacy, tab: { key: 'legacy', name: VD_TABS.VENDORS, region: '' } });
  }
  return out;
}

// Every vendor row across the market tabs. Each row carries _sheet (the Sheet
// object) and _tab so writers can go straight back to the right cell.
function vdAllRows_(ss) {
  var all = [];
  vdVendorSheets_(ss).forEach(function (s) {
    vdRows_(s.sh).rows.forEach(function (r) {
      r._sheet = s.sh;
      r._tab = s.tab.name;
      if (!vdStr_(r.region) && s.tab.region) r.region = s.tab.region;
      all.push(r);
    });
  });
  return all;
}

// Which tab a row belongs on. Northern Nevada goes north; Las Vegas, Both, and
// anything unrecognised go to the Las Vegas tab.
function vdTabFor_(ss, region) {
  var key = vdRegion_(region) === 'Northern Nevada' ? 'nnv' : 'lv';
  var t = VD_VENDOR_TABS.filter(function (x) { return x.key === key; })[0];
  var sh = ss.getSheetByName(t.name);
  if (!sh) {
    vdSetup_({});
    sh = ss.getSheetByName(t.name);
  }
  return sh;
}

function vdStatusRules_(sh) {
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(VD_LIVE_STATUS.concat(VD_PROSPECT_STATUS), true).build();
  sh.getRange(2, VD_HEADERS.indexOf('status') + 1, 2000, 1).setDataValidation(rule);
  var cb = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  sh.getRange(2, VD_HEADERS.indexOf('hide') + 1, 2000, 1).setDataValidation(cb);
}

// ------------------------------------------------------------ setup --------

function vdSetup_(data) {
  var ss = vdSS_();

  // Market tabs. Created empty here; the one-time migration below fills them
  // from the legacy tab the first time it finds one.
  var legacy = ss.getSheetByName(VD_TABS.VENDORS);
  var fresh = !VD_VENDOR_TABS.some(function (t) { return !!ss.getSheetByName(t.name); });
  VD_VENDOR_TABS.forEach(function (t) { vdTab_(ss, t.name, VD_HEADERS, '#D22730'); });

  var migrated = 0;
  if (legacy && fresh) {
    var rows = legacy.getDataRange().getValues();
    var regionCol = VD_HEADERS.indexOf('region');
    var byTab = {};
    for (var i = 1; i < rows.length; i++) {
      if (!vdStr_(rows[i][VD_HEADERS.indexOf('dba_name')]) && !vdStr_(rows[i][0])) continue;
      var key = vdRegion_(rows[i][regionCol]) === 'Northern Nevada' ? 'nnv' : 'lv';
      byTab[key] = byTab[key] || [];
      var row = rows[i].slice(0, VD_HEADERS.length);
      while (row.length < VD_HEADERS.length) row.push('');
      byTab[key].push(row);
    }
    VD_VENDOR_TABS.forEach(function (t) {
      var list = byTab[t.key] || [];
      if (!list.length) return;
      var sh = ss.getSheetByName(t.name);
      sh.getRange(2, 1, list.length, VD_HEADERS.length).setValues(list);
      migrated += list.length;
    });
    legacy.setName(VD_ARCHIVE_TAB);
    legacy.hideSheet();
  }

  VD_VENDOR_TABS.forEach(function (t) {
    var sh = ss.getSheetByName(t.name);
    vdStatusRules_(sh);
    sh.autoResizeColumns(1, 5);
  });

  var t = vdTab_(ss, VD_TABS.TYPES, VD_TYPE_HEADERS, '#2D2A26');
  vdTab_(ss, VD_TABS.INTAKE, VD_INTAKE_HEADERS, '#636466');

  // Background check tabs: status dropdown, frozen header, readable widths.
  VD_BC_TABS.forEach(function (b) {
    var sh = vdTab_(ss, b.name, VD_BC_HEADERS, '#0AA6A9');
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(VD_BC_STATUS, true).build();
    sh.getRange(2, VD_BC_HEADERS.indexOf('status') + 1, 2000, 1).setDataValidation(rule);
    var rr = SpreadsheetApp.newDataValidation().requireValueInList(VD_BC_RESULT, true).build();
    sh.getRange(2, VD_BC_HEADERS.indexOf('result') + 1, 2000, 1).setDataValidation(rr);
    var tr = SpreadsheetApp.newDataValidation().requireValueInList(VD_BC_TYPES, true).build();
    sh.getRange(2, VD_BC_HEADERS.indexOf('check_type') + 1, 2000, 1).setDataValidation(tr);
    var sr = SpreadsheetApp.newDataValidation().requireValueInList(VD_BC_SOURCES, true).build();
    sh.getRange(2, VD_BC_HEADERS.indexOf('source') + 1, 2000, 1).setDataValidation(sr);
    sh.setColumnWidth(VD_BC_HEADERS.indexOf('vendor') + 1, 260);
    sh.setColumnWidth(VD_BC_HEADERS.indexOf('last_name') + 1, 150);
    sh.setColumnWidth(VD_BC_HEADERS.indexOf('first_name') + 1, 130);
    sh.setColumnWidth(VD_BC_HEADERS.indexOf('roster_company_as_typed') + 1, 240);
    sh.setColumnWidth(VD_BC_HEADERS.indexOf('notes') + 1, 300);
  });

  var first = ss.getSheets()[0];
  if (first.getName() === 'Sheet1' && first.getLastRow() === 0) ss.deleteSheet(first);

  // Upsert, not seed-once: re-running setup adds new categories without touching
  // the name, description, sort or active flag anyone has edited on the sheet.
  if (data && data.types && data.types.length) {
    var have = {};
    var tv = t.getDataRange().getValues();
    for (var ti = 1; ti < tv.length; ti++) {
      var sl = vdStr_(tv[ti][0]).toLowerCase();
      if (sl) have[sl] = true;
    }
    var add = data.types.filter(function (x) { return !have[String(x.slug).toLowerCase()]; })
      .map(function (x) { return [x.slug, x.name, x.description || '', Number(x.sort || 0), true]; });
    if (add.length) t.getRange(t.getLastRow() + 1, 1, add.length, VD_TYPE_HEADERS.length).setValues(add);
    t.getRange(2, 5, 500, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireCheckbox().build());
  }

  return vdOut_({ ok: true, sheet_id: ss.getId(), url: ss.getUrl(), migrated: migrated,
                  tabs: ss.getSheets().map(function (s) { return s.getName(); }) });
}

// Bulk load. Replaces the vendor rows wholesale, so it is safe to re-run while
// the initial data is still being corrected, and refuses once real edits exist
// unless data.force is set.
//
// The payload is POSTed in, never fetched from a URL. The seed carries every
// vendor's registered address, several of which are homes, and the pages that
// call this service live in a PUBLIC repo. Nothing that holds vendor data may be
// parked anywhere a URL can reach. If a url is passed explicitly it is honored,
// but it must be a location inside the City Wide Google account.
function vdSeed_(data) {
  var payload = data.payload;
  if (!payload && data.url) {
    payload = JSON.parse(UrlFetchApp.fetch(data.url, { muteHttpExceptions: true }).getContentText());
  }
  if (!payload || !payload.vendors) {
    return vdOut_({ ok: false, error: 'No seed payload. POST vd_seed with a payload object.' });
  }

  vdSetup_({ types: payload.service_types });
  var ss = vdSS_();

  var existing = vdAllRows_(ss).length;
  if (existing > 0 && !data.force) {
    return vdOut_({ ok: false, error: 'Vendor tabs already hold ' + existing +
      ' rows. Re-run with force to replace them.' });
  }
  vdVendorSheets_(ss).forEach(function (s) {
    var n = s.sh.getLastRow() - 1;
    if (n > 0) s.sh.getRange(2, 1, n, VD_HEADERS.length).clearContent();
  });

  var byTab = {};
  payload.vendors.forEach(function (v) {
    var key = vdRegion_(v.region) === 'Northern Nevada' ? 'nnv' : 'lv';
    byTab[key] = byTab[key] || [];
    byTab[key].push(VD_HEADERS.map(function (h) { return v[h] == null ? '' : String(v[h]); }));
  });
  var total = 0;
  VD_VENDOR_TABS.forEach(function (t) {
    var list = byTab[t.key] || [];
    if (!list.length) return;
    var sh = ss.getSheetByName(t.name);
    sh.getRange(2, 1, list.length, VD_HEADERS.length).setValues(list);
    total += list.length;
  });

  return vdOut_({ ok: true, seeded: total, url: ss.getUrl() });
}

// Adds rows without touching what is already there, unlike vd_seed which replaces
// the tabs. Skips any dba_name already on the list so it is safe to re-run.
function vdAppend_(data) {
  var payload = data.payload;
  if (!payload || !payload.vendors) return vdOut_({ ok: false, error: 'No payload' });

  vdSetup_({ types: payload.service_types });
  var ss = vdSS_();
  var all = vdAllRows_(ss);

  var seen = {};
  all.forEach(function (r) { if (r.dba_name) seen[r.dba_name.toLowerCase()] = true; });

  var next = vdNextId_(all);
  var n = Number(next.slice(2));
  var out = {}, skipped = [], added = 0;
  payload.vendors.forEach(function (v) {
    var key = vdStr_(v.dba_name).toLowerCase();
    if (!key) return;
    if (seen[key]) { skipped.push(v.dba_name); return; }
    seen[key] = true;
    v.vendor_id = 'V-' + (n < 100 ? ('000' + n).slice(-3) : String(n));   // never truncate past V-999 (duplicates, Dec 29 2026)
    n++;
    if (v.region !== undefined) v.region = vdRegion_(v.region);
    var tk = vdRegion_(v.region) === 'Northern Nevada' ? 'nnv' : 'lv';
    out[tk] = out[tk] || [];
    out[tk].push(VD_HEADERS.map(function (h) { return v[h] == null ? '' : String(v[h]); }));
  });

  VD_VENDOR_TABS.forEach(function (t) {
    var list = out[t.key] || [];
    if (!list.length) return;
    var sh = ss.getSheetByName(t.name);
    sh.getRange(vdNextRow_(sh), 1, list.length, VD_HEADERS.length).setValues(list);
    added += list.length;
  });
  return vdOut_({ ok: true, added: added, skipped: skipped.length, skipped_names: skipped.slice(0, 20) });
}

// One-time repair for rows loaded before the market column existed. Everything
// City Wide handed over was the Las Vegas book, with the corrections passed in.
function vdRegionBackfill_(data) {
  var ss = vdSS_();
  var col = VD_HEADERS.indexOf('region') + 1;
  var rows = vdAllRows_(ss);
  var fixes = {};
  (data.fixes || []).forEach(function (f) { fixes[String(f.name).toLowerCase()] = f.region; });

  var filled = 0, corrected = 0;
  rows.forEach(function (r) {
    if (!r.dba_name) return;
    var want = fixes[r.dba_name.toLowerCase()];
    if (want && vdRegion_(r.region) !== want) {
      r._sheet.getRange(r._row, col).setValue(want); corrected++; return;
    }
    if (!vdStr_(r._sheet.getRange(r._row, col).getValue())) {
      r._sheet.getRange(r._row, col).setValue(r.region || 'Las Vegas'); filled++;
    }
  });
  return vdOut_({ ok: true, filled: filled, corrected: corrected });
}

// ------------------------------------------------------------ read ---------

function vdTypes_(data) {
  var ss = vdSS_();
  var sh = ss.getSheetByName(VD_TABS.TYPES);
  if (!sh) return vdOut_({ ok: true, types: [] });
  var r = vdRows_(sh).rows.filter(function (x) { return x.slug && vdTrue_(x.active); });
  r.sort(function (a, b) { return (Number(a.sort) || 999) - (Number(b.sort) || 999); });
  return vdOut_({ ok: true, types: r.map(function (x) {
    return { slug: x.slug.toLowerCase(), name: x.name, description: x.description,
             sort: Number(x.sort) || 999 };
  }) });
}

// Cleared names per vendor, read from the two background check tabs.
// Returns { byId: {vendor_id: [ {name, tab} ]}, unmatched: [...], rows: n }.
// A row counts when status is Cleared or blank. Pending and Removed stay in the
// sheet as history and never reach the page.
function vdCleared_(ss, vendors) {
  var byId = {}, byName = {};
  vendors.forEach(function (v) {
    if (v.dba_name) byName[v.dba_name.toLowerCase()] = v.vendor_id;
    if (v.legal_name && !byName[v.legal_name.toLowerCase()]) byName[v.legal_name.toLowerCase()] = v.vendor_id;
  });
  var out = {}, unmatched = [], n = 0;
  VD_BC_TABS.forEach(function (b) {
    var sh = ss.getSheetByName(b.name);
    if (!sh) return;
    vdRows_(sh).rows.forEach(function (r) {
      var name = [vdStr_(r.first_name), vdStr_(r.last_name)].filter(function (x) { return x; }).join(' ');
      if (!name) return;
      n++;
      var st = vdStr_(r.status);
      if (st && st !== 'Cleared') return;
      if (vdBcRes_(r.result) === 'Not clear') return;   // a person who was not cleared never reaches the page
      var id = vdStr_(r.vendor_id);
      if (!id) id = byName[vdStr_(r.vendor).toLowerCase()] || '';
      if (!id) { unmatched.push({ vendor: vdStr_(r.vendor), name: name, tab: b.name }); return; }
      out[id] = out[id] || [];
      out[id].push({ name: name, tab: b.key, last: vdStr_(r.last_name), first: vdStr_(r.first_name),
                     check_type: vdStr_(r.check_type), result: vdBcRes_(r.result), ten_year: vdYes_(r.ten_year),
                     source: vdStr_(r.source) || 'City Wide' });
    });
  });
  Object.keys(out).forEach(function (k) {
    out[k].sort(function (a, b) {
      var x = (a.last + ' ' + a.first).toLowerCase(), y = (b.last + ' ' + b.first).toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
    out[k] = out[k].map(function (p) { return { name: p.name, tab: p.tab, check_type: p.check_type, result: p.result, ten_year: p.ten_year, source: p.source }; });
  });
  return { byId: out, unmatched: unmatched.slice(0, 50), unmatched_count: unmatched.length, rows: n };
}

function vdBcList_(data) {
  var ss = vdSS_();
  var vendors = vdAllRows_(ss).filter(function (r) { return r.dba_name; });
  var c = vdCleared_(ss, vendors);
  return vdOut_({ ok: true, cleared: c.byId, unmatched: c.unmatched,
                  unmatched_count: c.unmatched_count, rows: c.rows });
}

// The directory payload. business_address is dropped on purpose; see the header.
function vdList_(data) {
  var ss = vdSS_();
  var sheets = vdVendorSheets_(ss);
  if (!sheets.length) return vdOut_({ ok: false, error: 'Run vd_setup first.' });

  var tsh = ss.getSheetByName(VD_TABS.TYPES);
  var types = [];
  if (tsh) {
    types = vdRows_(tsh).rows.filter(function (x) { return x.slug && vdTrue_(x.active); })
      .map(function (x) {
        return { slug: x.slug.toLowerCase(), name: x.name, description: x.description,
                 sort: Number(x.sort) || 999 };
      });
    types.sort(function (a, b) { return a.sort - b.sort; });
  }

  var drop = { business_address: 1, _row: 1, hide: 1, _sheet: 1, _tab: 1 };
  var vendors = [];
  var counts = {}, statusCounts = {};
  // Counts are kept per region and per branch so the landing pages can show real
  // numbers without the client having to re-derive them from the whole list.
  var regionCounts = {};
  VD_REGIONS.forEach(function (r) {
    regionCounts[r.key] = { name: r.name, janitorial: 0, other: 0, prospects: 0, total: 0, types: {} };
  });

  // Sep 17 2026: do not email list (DoNotEmail.gs). Tagged here so every picker sees it.
  var dneSet = {};
  try { if (typeof dneSet_ === 'function') dneSet = dneSet_(ss); } catch (dneErr) {}
  var allRows = vdAllRows_(ss);
  allRows.forEach(function (r) {
    if (!r.dba_name || vdTrue_(r.hide)) return;
    var o = {};
    Object.keys(r).forEach(function (k) { if (!drop[k]) o[k] = r[k]; });
    o.tab = r._tab;
    o.slugs = vdSlugs_(r.service_types);
    o.janitorial = o.slugs.indexOf(VD_JANITORIAL) >= 0;
    o.live = VD_LIVE_STATUS.indexOf(r.status) >= 0;
    o.prospect = VD_PROSPECT_STATUS.indexOf(r.status) >= 0;
    o.region = vdRegion_(r.region);
    o.regions = VD_REGIONS.filter(function (x) { return vdInRegion_(o.region, x.key); })
                          .map(function (x) { return x.key; });
    o.dne = (typeof dneHas_ === 'function') ? dneHas_(dneSet, r.email) : false;
    vendors.push(o);

    o.slugs.forEach(function (s) { counts[s] = (counts[s] || 0) + 1; });
    statusCounts[r.status || 'Unknown'] = (statusCounts[r.status || 'Unknown'] || 0) + 1;

    o.regions.forEach(function (k) {
      var rc = regionCounts[k];
      rc.total++;
      if (o.prospect) rc.prospects++;
      else {
        if (o.janitorial) rc.janitorial++;
        if (o.slugs.some(function (s) { return s !== VD_JANITORIAL; })) rc.other++;
      }
      o.slugs.forEach(function (s) {
        rc.types[s] = rc.types[s] || { all: 0, prospects: 0 };
        rc.types[s].all++;
        if (o.prospect) rc.types[s].prospects++;
      });
    });
  });

  vendors.sort(function (a, b) {
    if (a.prospect !== b.prospect) return a.prospect ? 1 : -1;   // working bench first
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.dba_name.toLowerCase() < b.dba_name.toLowerCase() ? -1 : 1;
  });

  // A type with no vendors still shows, so ops can see the empty bench and fill it.
  types.forEach(function (t) { t.count = counts[t.slug] || 0; });

  // Background checks: names only, keyed by vendor_id. Hidden vendors are
  // excluded above so their names never ship either.
  var cleared = vdCleared_(ss, allRows.filter(function (r) { return r.dba_name; }));
  var clearedOut = {};
  vendors.forEach(function (v) { if (cleared.byId[v.vendor_id]) clearedOut[v.vendor_id] = cleared.byId[v.vendor_id]; });

  // Sep 4 2026: bc_all is the full picture per vendor for the notices page
  // (bc-notices.html): everyone on the tabs including Not clear and Pending, so the
  // vendor email can say cleared / did not clear / pending / vendor submitted per name.
  // Still names + result only, never file numbers. Hidden vendors excluded.
  var bcAll = {};
  var vis = {};
  vendors.forEach(function (v) { vis[v.vendor_id] = true; });
  var byNameAll = {};
  allRows.forEach(function (v) {
    if (!v.dba_name) return;
    byNameAll[v.dba_name.toLowerCase()] = v.vendor_id;
    if (v.legal_name && !byNameAll[v.legal_name.toLowerCase()]) byNameAll[v.legal_name.toLowerCase()] = v.vendor_id;
  });
  VD_BC_TABS.forEach(function (b) {
    var sh = ss.getSheetByName(b.name);
    if (!sh) return;
    vdRows_(sh).rows.forEach(function (r) {
      var name = [vdStr_(r.first_name), vdStr_(r.last_name)].filter(function (x) { return x; }).join(' ');
      if (!name) return;
      var id = vdStr_(r.vendor_id) || byNameAll[vdStr_(r.vendor).toLowerCase()] || '';
      if (!id || !vis[id]) return;
      bcAll[id] = bcAll[id] || [];
      bcAll[id].push({ name: name, tab: b.key, status: vdStr_(r.status), result: vdBcRes_(r.result),
                       check_type: vdStr_(r.check_type) || 'Standard', ten_year: vdYes_(r.ten_year),
                       source: vdStr_(r.source) || 'City Wide', result_date: vdStr_(r.result_date),
                       last: vdStr_(r.last_name), first: vdStr_(r.first_name) });
    });
  });
  Object.keys(bcAll).forEach(function (k) {
    bcAll[k].sort(function (a, b) {
      var x = (a.last + ' ' + a.first).toLowerCase(), y = (b.last + ' ' + b.first).toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
  });

  return vdOut_({
    ok: true, vendors: vendors, types: types, counts: counts,
    regions: VD_REGIONS.map(function (r) { return { key: r.key, name: r.name }; }),
    region_counts: regionCounts,
    status_counts: statusCounts, total: vendors.length,
    cleared: clearedOut,
    bc_all: bcAll,
    bc_sources: VD_BC_SOURCES, bc_types: VD_BC_TYPES, bc_results: VD_BC_RESULT,
    cleared_meta: { rows: cleared.rows, unmatched_count: cleared.unmatched_count,
                    tabs: VD_BC_TABS.map(function (b) { return { key: b.key, name: b.name }; }) },
    vendor_tabs: VD_VENDOR_TABS.map(function (t) { return { key: t.key, name: t.name }; }),
    sheet_url: ss.getUrl(), generated: new Date().toISOString()
  });
}

// ------------------------------------------------------------ write --------

// First empty row by column A. getLastRow() counts the validation and checkbox
// ranges setup paints down to row 2000, which is why new vendors were landing at
// row 1001 (found Aug 22 2026 while building the audit page).
function vdNextRow_(sh) {
  var vals = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getValues();
  for (var i = 1; i < vals.length; i++) if (!vdStr_(vals[i][0])) return i + 1;
  return vals.length + 1;
}

// Background check tabs: parked people have a blank vendor_id, so scanning column A
// (vdNextRow_) lands on a real person and overwrites them (happened once, Sep 4 2026,
// restored). First row with no last name AND no first name is the real end.
function vdBcNextRow_(sh) {
  var last = Math.max(sh.getLastRow(), 1);
  var l = VD_BC_HEADERS.indexOf('last_name') + 1, f = VD_BC_HEADERS.indexOf('first_name') + 1;
  var vals = sh.getRange(1, l, last, f - l + 1).getValues();
  for (var i = 1; i < vals.length; i++) {
    if (!vdStr_(vals[i][0]) && !vdStr_(vals[i][vals[i].length - 1])) return i + 1;
  }
  return vals.length + 1;
}

function vdNextId_(rows) {
  var max = 0;
  rows.forEach(function (r) {
    var m = /^V-(\d+)$/.exec(vdStr_(r.vendor_id));
    if (m) max = Math.max(max, Number(m[1]));
  });
  // Sep 4 2026: the book passed V-999, and slice(-3) wrapped V-1000 to V-000 and
  // then handed out V-001, V-002... again (34 duplicate ids, repaired the same day).
  // Pad to at least three digits, never truncate.
  var n = String(max + 1);
  while (n.length < 3) n = '0' + n;
  return 'V-' + n;
}

// Sep 4 2026 repair, kept for reuse: any vendor_id that appears more than once
// keeps its first (lowest row, first tab) owner; every later duplicate gets a fresh
// id. Returns the moves so callers can re-point background check rows.
// {kind:'vd_ids_repair', passcode:TEAM, dry:1} previews without writing.
function vdIdsRepair_(data) {
  var ss = vdSS_();
  var all = vdAllRows_(ss);
  var groups = {}, order = [], moves = [];
  var nextN = Number(vdNextId_(all).slice(2));
  var byTab = {};
  all.forEach(function (r) {
    var id = vdStr_(r.vendor_id);
    if (!id) return;
    if (!groups[id]) { groups[id] = []; order.push(id); }
    groups[id].push(r);
  });
  // The row that was NOT written by a bulk cleanup keeps the id; ties go to the
  // earliest row. Everyone else in the group moves.
  var bulk = /roster cleanup|import/i;
  order.forEach(function (id) {
    var g = groups[id];
    if (g.length < 2) return;
    var keep = g.filter(function (r) { return !bulk.test(vdStr_(r.added_by)); })[0] || g[0];
    g.forEach(function (r) {
      if (r === keep) return;
      var nid = 'V-' + String(nextN++);
      moves.push({ tab: r._tab, row: r._row, dba: r.dba_name, old: id, id: nid, kept: keep.dba_name });
      byTab[r._tab] = byTab[r._tab] || [];
      byTab[r._tab].push({ row: r._row, id: nid });
    });
  });
  if (!data.dry) {
    VD_VENDOR_TABS.forEach(function (t) {
      var list = byTab[t.name] || [];
      if (!list.length) return;
      var sh = ss.getSheetByName(t.name);
      var col = VD_HEADERS.indexOf('vendor_id') + 1;
      list.forEach(function (m) { sh.getRange(m.row, col).setValue(m.id); });
    });
  }
  return vdOut_({ ok: true, moves: moves, dry: !!data.dry });
}

// Add a vendor, or update one when vendor_id is supplied. Only fields present in
// the payload are written, so a partial edit never blanks the rest of the row.
function vdSave_(data) {
  var v = data.vendor || {};
  var dba = vdStr_(v.dba_name);
  var isUpdate = !!vdStr_(v.vendor_id);

  // A new record needs a name and a home. An update is a patch: it only has to
  // keep whatever it does send valid, so a one-field status change is allowed.
  if (!isUpdate) {
    if (!dba) return vdOut_({ ok: false, error: 'Business name is required.' });
    if (!vdStr_(v.service_types)) return vdOut_({ ok: false, error: 'Pick at least one service type.' });
  } else {
    if (v.dba_name !== undefined && !dba) return vdOut_({ ok: false, error: 'Business name cannot be blanked.' });
    if (v.service_types !== undefined && !vdStr_(v.service_types)) {
      return vdOut_({ ok: false, error: 'A vendor must keep at least one service type.' });
    }
  }

  var ss = vdSS_();
  if (!vdVendorSheets_(ss).length) return vdOut_({ ok: false, error: 'Run vd_setup first.' });
  var all = vdAllRows_(ss);

  var target = null;
  if (isUpdate) {
    target = all.filter(function (r) { return r.vendor_id === vdStr_(v.vendor_id); })[0] || null;
    if (!target) return vdOut_({ ok: false, error: 'No vendor with id ' + vdStr_(v.vendor_id) });
  } else {
    var key = dba.toLowerCase();
    var dupe = all.filter(function (r) { return r.dba_name.toLowerCase() === key; })[0];
    if (dupe && !data.allow_duplicate) {
      return vdOut_({ ok: false, duplicate: true, vendor_id: dupe.vendor_id,
        error: dba + ' is already on the list as ' + dupe.vendor_id + ' (' + dupe.status +
               '). Open it to edit, or resubmit to add a second record.' });
    }
  }

  var sh, row;
  if (target) {
    sh = target._sheet;
    row = target._row;
  } else {
    sh = vdTabFor_(ss, v.region);
    row = vdNextRow_(sh);
    v.vendor_id = vdNextId_(all);
    if (!vdStr_(v.status)) v.status = 'Prospect';
    if (!vdStr_(v.source)) v.source = 'Ops Hub';
  }
  v.updated = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  if (v.region !== undefined) v.region = vdRegion_(v.region);

  VD_HEADERS.forEach(function (h, i) {
    if (v[h] === undefined) return;
    sh.getRange(row, i + 1).setValue(String(v[h] == null ? '' : v[h]));
  });

  return vdOut_({ ok: true, vendor_id: vdStr_(v.vendor_id) || (target && target.vendor_id),
                  updated: !!target, tab: sh.getName(), url: ss.getUrl() });
}

// ------------------------------------------------------------ bulk patch ---

// vd_save is one vendor and one setValue per field, which is fine from a form and
// unusable for a few hundred rows. vd_patch takes an array of partial records keyed
// by vendor_id, mutates the sheet values in memory, and writes each tab back once.
// Fields absent from a patch are left exactly as they are. A patch that changes
// region does not move the row between tabs; the region cell wins on the page.
function vdPatch_(data) {
  var patches = (data && data.patches) || [];
  if (!patches.length) return vdOut_({ ok: false, error: 'No patches' });
  var ss = vdSS_();
  if (!vdVendorSheets_(ss).length) return vdOut_({ ok: false, error: 'Run vd_setup first.' });
  var r = vdPatchCore_(ss, patches);
  return vdOut_({ ok: true, applied: r.applied, fields: r.fields, missing: r.missing });
}

// Sep 3 2026: the in-memory patch loop split out of vdPatch_ so vd_bc_send can
// stamp internal_notes after a batch without a second round trip from the page.
function vdPatchCore_(ss, patches) {
  var sheets = vdVendorSheets_(ss);
  var col = {};
  VD_HEADERS.forEach(function (h, i) { col[h] = i; });
  var today = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  var applied = 0, fields = 0, missing = [];
  var wanted = {};
  patches.forEach(function (p) { wanted[vdStr_(p.vendor_id)] = p; });
  var found = {};

  sheets.forEach(function (s) {
    var sh = s.sh;
    var last = sh.getLastRow();
    if (last < 2) return;
    var rng = sh.getRange(2, 1, last - 1, VD_HEADERS.length);
    var vals = rng.getValues();
    var touchedSheet = false;
    for (var r = 0; r < vals.length; r++) {
      var id = vdStr_(vals[r][col.vendor_id]);
      var p = wanted[id];
      if (!p) continue;
      found[id] = true;
      var touched = false;
      Object.keys(p).forEach(function (k) {
        if (k === 'vendor_id') return;
        if (col[k] === undefined) return;
        var val = p[k] == null ? '' : String(p[k]);
        if (k === 'region') val = vdRegion_(val);
        if (String(vals[r][col[k]]) === val) return;
        vals[r][col[k]] = val;
        touched = true;
        fields++;
      });
      if (touched) { vals[r][col.updated] = today; applied++; touchedSheet = true; }
    }
    if (touchedSheet) rng.setValues(vals);
  });

  Object.keys(wanted).forEach(function (id) { if (!found[id]) missing.push(id); });
  return { applied: applied, fields: fields, missing: missing };
}

// ------------------------------------------------------ background check notices

// Sep 3 2026. Sends the "who we have background checks on file for" notice to
// each vendor in the batch from the platform Gmail (display name City Wide
// Compliance, replies to the market compliance mailbox), the same way
// Insurance.gs sends COI requests. The page (bc-notices.html) fills the
// subject and body per vendor; this side wraps the text in the branded shell,
// sends, logs a row on the BC Notices tab of the directory sheet, and stamps
// internal_notes so the page can show the last notice date. Test mode sends
// every email to data.test_to instead and still logs, flagged test=TRUE.
var VD_BC_LOG_TAB = 'BC Notices';
var VD_BC_LOG_HEADERS = ['sent', 'test', 'batch_id', 'market', 'vendor_id', 'vendor', 'to',
  'subject', 'names_on_file', 'status', 'error'];
var VD_BC_BATCH_MAX = 50;
var VD_BC_SENDER = 'City Wide Compliance';
var VD_BC_LINK_TEXT = 'Upload or Request a Background Check';

function vdBcSend_(data) {
  var rows = (data && data.rows) || [];
  if (!rows.length) return vdOut_({ ok: false, error: 'No vendors in the batch.' });
  if (rows.length > VD_BC_BATCH_MAX) {
    return vdOut_({ ok: false, error: 'Batch of ' + rows.length + ' is over the limit of ' +
      VD_BC_BATCH_MAX + '. Send it in smaller runs.' });
  }
  var mkName = String(data.market || '').toLowerCase() === 'nnv' ? 'Northern Nevada' : 'Las Vegas';
  var mk = (typeof INS_MARKETS !== 'undefined' && INS_MARKETS[mkName]) || null;
  if (!mk) return vdOut_({ ok: false, error: 'Market table missing (Insurance.gs).' });

  var test = data.test === true || String(data.test).toUpperCase() === 'TRUE';
  var testTo = vdStr_(data.test_to);
  if (test && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(testTo)) {
    return vdOut_({ ok: false, error: 'Test mode needs a valid test address.' });
  }

  var quota = -1;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (e) {}
  if (quota >= 0 && quota < rows.length) {
    return vdOut_({ ok: false, error: 'Only ' + quota + ' emails left on today\'s shared Google quota, and this batch needs ' +
      rows.length + '. Nothing was sent. Send fewer, or use the mail app option.' });
  }

  var ss = vdSS_();
  var log = ss.getSheetByName(VD_BC_LOG_TAB);
  if (!log) {
    log = ss.insertSheet(VD_BC_LOG_TAB);
    log.getRange(1, 1, 1, VD_BC_LOG_HEADERS.length).setValues([VD_BC_LOG_HEADERS]).setFontWeight('bold');
    log.setFrozenRows(1);
  }
  var now = new Date();
  var stamp = Utilities.formatDate(now, 'America/Los_Angeles', 'yyyy-MM-dd HH:mm');
  var batchId = 'BC-B-' + Utilities.formatDate(now, 'America/Los_Angeles', 'yyMMdd') + '-' +
    Math.random().toString(36).slice(2, 5).toUpperCase();

  var results = [], logRows = [], patches = [];
  rows.forEach(function (r) {
    var to = vdStr_(r.to), subject = vdStr_(r.subject), body = String(r.body || '');
    var out = { vendor_id: vdStr_(r.vendor_id), vendor: vdStr_(r.vendor), to: to, status: 'sent', error: '' };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) { out.status = 'skipped'; out.error = 'Bad email address'; }
    else if (!subject || !body.trim()) { out.status = 'skipped'; out.error = 'Empty subject or body'; }
    else {
      try {
        cwSend_({
          to: test ? testTo : to,
          replyTo: mk.compliance,
          bcc: test ? '' : CW_VENDOR_ADMIN,
          name: VD_BC_SENDER,
          subject: (test ? '[TEST for ' + to + '] ' : '') + subject,
          htmlBody: vdBcHtml_(body, mk, test, to),
          body: (test ? 'TEST. Would have gone to ' + to + '\n\n' : '') + body + '\n\n' + vdBcFooterText_(mk)
        });
        if (r.notes != null && out.vendor_id) patches.push({ vendor_id: out.vendor_id, internal_notes: String(r.notes) });
      } catch (e) { out.status = 'failed'; out.error = String(e && e.message || e); }
    }
    results.push(out);
    logRows.push([stamp, test, batchId, mkName, out.vendor_id, out.vendor, to, subject,
      Number(r.names_on_file) || 0, out.status, out.error]);
  });
  if (logRows.length) log.getRange(log.getLastRow() + 1, 1, logRows.length, VD_BC_LOG_HEADERS.length).setValues(logRows);

  var stamped = 0;
  if (patches.length && !test) {
    try { stamped = vdPatchCore_(ss, patches).applied; } catch (e) {}
  }
  var left = -1;
  try { left = MailApp.getRemainingDailyQuota(); } catch (e) {}
  return vdOut_({ ok: true, batch_id: batchId, test: test, results: results, stamped: stamped, quota_left: left });
}

function vdBcEsc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Plain text from the page -> simple HTML. Blank line = paragraph, lines that
// start with "- " inside a paragraph = bullet list, bare URLs = links.
function vdBcHtml_(text, mk, test, realTo) {
  var logo = (typeof INS_LOGO !== 'undefined') ? INS_LOGO : 'https://emailer.emfluence.com/clients/citywide/uploadedfiles/signature_logo.png';
  var paras = String(text).replace(/\r/g, '').split(/\n{2,}/);
  var inner = paras.map(function (p) {
    var lines = p.split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return '';
    if (lines.every(function (l) { return /^\s*-\s+/.test(l); })) {
      return '<ul style="margin:0 0 14px;padding-left:22px;">' + lines.map(function (l) {
        return '<li style="margin:0 0 4px;">' + vdBcEsc_(l.replace(/^\s*-\s+/, '')) + '</li>';
      }).join('') + '</ul>';
    }
    // A paragraph that is only a URL (the {link} line) becomes a button.
    if (lines.length === 1 && /^https?:\/\/\S+$/.test(lines[0].trim())) {
      return '<p style="margin:4px 0 18px;"><a href="' + vdBcEsc_(lines[0].trim()) + '" style="display:inline-block;background:#D22730;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px;">' +
        VD_BC_LINK_TEXT + '</a></p>';
    }
    var html = lines.map(vdBcEsc_).join('<br>');
    html = html.replace(/(https?:\/\/[^\s<]+)/g, function (u) {
      return '<a href="' + u + '" style="color:#D22730;font-weight:bold;">' + u + '</a>';
    });
    return '<p style="margin:0 0 14px;">' + html + '</p>';
  }).join('');
  var banner = test ? '<div style="background:#fff6d8;border:1px solid #E5B423;padding:10px 14px;font-size:12px;margin:0 0 14px;">TEST. Live send would have gone to ' + vdBcEsc_(realTo) + '</div>' : '';
  return '<div style="background:#f4f5f7;padding:24px 12px;font-family:Verdana,Geneva,Tahoma,sans-serif;color:#2D2A26;font-size:14px;line-height:1.55;">' +
    '<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;">' +
    '<tr><td style="padding:22px 28px 10px;"><img src="' + logo + '" alt="City Wide Facility Solutions" style="height:40px;width:auto;display:block;"></td></tr>' +
    '<tr><td style="height:4px;background:#D22730;font-size:0;line-height:0;">&nbsp;</td></tr>' +
    '<tr><td style="padding:22px 28px 8px;">' + banner + inner + '</td></tr>' +
    '<tr><td style="padding:14px 28px 24px;border-top:1px solid #eee;font-size:11.5px;color:#636466;line-height:1.5;">' +
    vdBcEsc_(mk.label) + '<br>' + vdBcEsc_(mk.entity) + '<br>' + vdBcEsc_(mk.addr1) + ', ' + vdBcEsc_(mk.addr2) +
    '<br>Replies go to ' + vdBcEsc_(mk.compliance) + '</td></tr></table></div>';
}

function vdBcFooterText_(mk) {
  return mk.label + '\n' + mk.entity + '\n' + mk.addr1 + ', ' + mk.addr2 + '\nReplies go to ' + mk.compliance;
}

// ------------------------------------------------------------ background checks

// Loads cleaner rows into the background check tabs. Each row carries market
// 'lv' or 'nnv' plus the VD_BC_HEADERS fields. Duplicates (same vendor_id or
// vendor, last_name, first_name already on that tab) are skipped, so re-running a
// seed never doubles anyone. data.replace clears both tabs first.
function vdBcSeed_(data) {
  var rows = (data && data.rows) || [];
  if (!rows.length) return vdOut_({ ok: false, error: 'No rows' });
  var ss = vdSS_();
  VD_BC_TABS.forEach(function (b) {
    if (!ss.getSheetByName(b.name)) vdSetup_({});
  });
  if (data.replace) {
    VD_BC_TABS.forEach(function (b) {
      var sh = ss.getSheetByName(b.name);
      var n = sh.getLastRow() - 1;
      if (n > 0) sh.getRange(2, 1, n, VD_BC_HEADERS.length).clearContent();
    });
  }
  var today = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  var added = 0, skipped = 0, bad = 0;
  VD_BC_TABS.forEach(function (b) {
    var sh = ss.getSheetByName(b.name);
    var have = {};
    vdRows_(sh).rows.forEach(function (r) {
      have[[vdStr_(r.vendor_id) || vdStr_(r.vendor).toLowerCase(), vdStr_(r.last_name).toLowerCase(),
            vdStr_(r.first_name).toLowerCase()].join('|')] = true;
    });
    var out = [];
    rows.forEach(function (r) {
      if ((r.market || 'lv') !== b.key) return;
      if (!vdStr_(r.last_name) && !vdStr_(r.first_name)) { bad++; return; }
      var k = [vdStr_(r.vendor_id) || vdStr_(r.vendor).toLowerCase(), vdStr_(r.last_name).toLowerCase(),
               vdStr_(r.first_name).toLowerCase()].join('|');
      if (have[k]) { skipped++; return; }
      have[k] = true;
      if (!vdStr_(r.status)) r.status = 'Cleared';
      if (!vdStr_(r.added)) r.added = today;
      out.push(VD_BC_HEADERS.map(function (h) { return r[h] == null ? '' : String(r[h]); }));
    });
    if (out.length) {
      sh.getRange(vdBcNextRow_(sh), 1, out.length, VD_BC_HEADERS.length).setValues(out);
      added += out.length;
    }
  });
  return vdOut_({ ok: true, added: added, skipped: skipped, bad: bad });
}


// ------------------------------------------------------------ Admin Hub ------

// Sep 4 2026. The Business Operations Manager runs and reviews every background
// check. The Admin Hub (citywidelv.github.io/cw-admin-hub/) records the outcome per
// person: result Clear / Not clear / Pending plus the check type (Standard, or the
// 10-Year package Arroweye requires). status stays the switch the Ops Hub reads:
// Clear -> Cleared, Not clear -> Removed, Pending -> Pending, so the vendor directory
// never shows a person who was not cleared and nothing else on the platform had to change.

// One-time, or whenever TJ rotates it: {kind:'vd_bom_setpass', passcode:TEAM, new_pass}.
// Team passcode only; the BOM passcode itself never appears in code or a repo.
function vdBomSetPass_(data) {
  if (data._bom) return vdOut_({ ok: false, error: 'Team passcode required.' });
  var np = vdStr_(data.new_pass);
  if (np.length < 8) return vdOut_({ ok: false, error: 'New passcode must be at least 8 characters.' });
  PropertiesService.getScriptProperties().setProperty(VD_BOM_PROP, np);
  return vdOut_({ ok: true });
}

// Every row on both background check tabs, with the sheet row number so the
// page can patch a person in place. Unlike vdCleared_ this includes Pending,
// Removed and Not clear rows: the BOM needs the whole history, the Ops Hub does not.
function vdBcRows_(data) {
  var ss = vdSS_();
  var vendors = vdAllRows_(ss).filter(function (r) { return r.dba_name; });
  var byName = {}, byId = {};
  vendors.forEach(function (v) {
    byId[v.vendor_id] = v;
    if (v.dba_name) byName[v.dba_name.toLowerCase()] = v.vendor_id;
    if (v.legal_name && !byName[v.legal_name.toLowerCase()]) byName[v.legal_name.toLowerCase()] = v.vendor_id;
  });
  var rows = [];
  VD_BC_TABS.forEach(function (b) {
    var sh = ss.getSheetByName(b.name);
    if (!sh) return;
    vdRows_(sh).rows.forEach(function (r) {
      if (!vdStr_(r.last_name) && !vdStr_(r.first_name)) return;
      var o = { row: r._row, market: b.key };
      VD_BC_HEADERS.forEach(function (h) { o[h] = vdStr_(r[h]); });
      o.result = vdBcRes_(o.result);
      o.market = b.key;
      if (!o.vendor_id) o.vendor_id = byName[o.vendor.toLowerCase()] || '';
      o.matched = !!(o.vendor_id && byId[o.vendor_id]);
      if (o.matched && !o.vendor) o.vendor = byId[o.vendor_id].dba_name;
      o.vendor_status = o.matched ? byId[o.vendor_id].status : '';
      rows.push(o);
    });
  });
  return vdOut_({ ok: true, rows: rows, headers: VD_BC_HEADERS, results: VD_BC_RESULT,
                  types: VD_BC_TYPES, sources: VD_BC_SOURCES, tabs: VD_BC_TABS });
}

// Add or update people. data.rows = [{ market:'lv'|'nnv', row?:n, vendor_id?, vendor?,
// first_name, last_name, check_type?, result?, notes?, vf_file_no?, most_recent_check? }].
// A row number means patch that sheet row (only fields sent are touched); no row
// number means append, unless the same vendor + name already sits on that tab, in
// which case that row is patched instead so a double add never doubles a person.
function vdBcUpsert_(data) {
  var rows = (data && data.rows) || [];
  if (!rows.length) return vdOut_({ ok: false, error: 'No rows' });
  var ss = vdSS_();
  VD_BC_TABS.forEach(function (b) { if (!ss.getSheetByName(b.name)) vdSetup_({}); });
  var vendors = vdAllRows_(ss).filter(function (r) { return r.dba_name; });
  var byId = {};
  vendors.forEach(function (v) { byId[v.vendor_id] = v; });
  var today = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
  var who = vdStr_(data.reviewed_by) || (data._bom ? 'Admin Hub' : 'Ops Hub');
  var col = {};
  VD_BC_HEADERS.forEach(function (h, i) { col[h] = i; });

  var added = 0, updated = 0, errors = [], out = [];
  VD_BC_TABS.forEach(function (b) {
    var mine = rows.filter(function (r) { return (r.market || 'lv') === b.key; });
    if (!mine.length) return;
    var sh = ss.getSheetByName(b.name);
    var last = Math.max(sh.getLastRow(), 1);
    var rng = sh.getRange(1, 1, last, VD_BC_HEADERS.length);
    var vals = rng.getValues();
    var head = vals[0].map(vdStr_);
    // Tabs created before Sep 4 2026 lack the review columns; write the headers in.
    var headFix = false;
    VD_BC_HEADERS.forEach(function (h, i) { if (head[i] !== h) { vals[0][i] = h; headFix = true; } });
    var index = {};
    for (var i = 1; i < vals.length; i++) {
      var k = [vdStr_(vals[i][col.vendor_id]) || vdStr_(vals[i][col.vendor]).toLowerCase(),
               vdStr_(vals[i][col.last_name]).toLowerCase(), vdStr_(vals[i][col.first_name]).toLowerCase()].join('|');
      index[k] = i;
    }
    var appends = [], pending = {};
    mine.forEach(function (r) {
      var p = {};
      VD_BC_HEADERS.forEach(function (h) { if (r[h] !== undefined && h !== 'added') p[h] = vdStr_(r[h]); });
      if (p.vendor_id && byId[p.vendor_id]) p.vendor = byId[p.vendor_id].dba_name;
      if (p.result !== undefined) {
        p.result = vdBcRes_(p.result);
        if (p.result && VD_BC_RESULT.indexOf(p.result) < 0) { errors.push('Bad result for ' + r.first_name + ' ' + r.last_name); return; }
        p.status = p.result === 'Clear' ? 'Cleared' : p.result === 'Not clear' ? 'Removed' : p.result === 'Pending' ? 'Pending' : (p.status || 'Cleared');
        p.result_date = p.result ? today : '';
        p.reviewed_by = p.result ? who : '';
      }
      if (p.check_type !== undefined) p.ten_year = /10-Year/.test(p.check_type) ? 'Yes' : '';
      if (p.source !== undefined && p.source && VD_BC_SOURCES.indexOf(p.source) < 0) { errors.push('Bad source for ' + r.first_name + ' ' + r.last_name); return; }
      var i = Number(r.row) >= 2 ? Number(r.row) - 1 : -1;
      var k = [p.vendor_id || vdStr_(p.vendor).toLowerCase(), vdStr_(p.last_name).toLowerCase(), vdStr_(p.first_name).toLowerCase()].join('|');
      if (i < 0 || i >= vals.length) {
        if (index[k] !== undefined) i = index[k];
        else if (pending[k] !== undefined) {   // same person twice in one batch
          Object.keys(p).forEach(function (h) { if (col[h] !== undefined) appends[pending[k]][col[h]] = p[h]; });
          return;
        }
      }
      if (i >= 1) {
        Object.keys(p).forEach(function (h) { if (col[h] !== undefined) vals[i][col[h]] = p[h]; });
        updated++;
        out.push({ row: i + 1, market: b.key, vendor_id: vdStr_(vals[i][col.vendor_id]) });
      } else {
        if (!vdStr_(p.first_name) && !vdStr_(p.last_name)) { errors.push('A person needs a name'); return; }
        if (!p.status) p.status = 'Cleared';
        if (!p.check_type) { p.check_type = 'Standard'; p.ten_year = ''; }
        if (!p.source) p.source = 'City Wide';
        p.added = today;
        if (!p.most_recent_check) p.most_recent_check = today;
        if (!p.first_check) p.first_check = p.most_recent_check;
        pending[k] = appends.length;
        appends.push(VD_BC_HEADERS.map(function (h) { return p[h] == null ? '' : p[h]; }));
      }
    });
    if (headFix || updated) rng.setValues(vals);
    if (appends.length) {
      var at = vdBcNextRow_(sh);
      sh.getRange(at, 1, appends.length, VD_BC_HEADERS.length).setValues(appends);
      appends.forEach(function (a, j) { out.push({ row: at + j, market: b.key, vendor_id: a[col.vendor_id] }); });
      added += appends.length;
    }
  });
  return vdOut_({ ok: true, added: added, updated: updated, errors: errors, rows: out });
}

// Asana, read-only, for the Admin Hub cards. app.asana.com refuses to be framed, so
// the hub shows live task lists fetched here with a personal access token kept in
// the ASANA_PAT script property (Project Settings > Script properties, or the
// vd_bom_asana_setup kind below with the team passcode). Cached two minutes.
var VD_ASANA_PROP = 'ASANA_PAT';
function vdBomAsana_(data) {
  var pat = PropertiesService.getScriptProperties().getProperty(VD_ASANA_PROP) || '';
  if (!data._bom && vdStr_(data.set_token)) {
    PropertiesService.getScriptProperties().setProperty(VD_ASANA_PROP, vdStr_(data.set_token));
    return vdOut_({ ok: true, saved: true });
  }
  if (!pat) return vdOut_({ ok: false, needs_setup: true, error: 'Asana token not set.' });
  var cache = CacheService.getScriptCache();
  // Team mode: the projects in one Asana team, so a new project shows on the hub
  // without a code change. {kind:'vd_bom_asana', team:'<team gid>'}
  var team = vdStr_(data.team);
  if (/^\d+$/.test(team)) {
    var tk = 'asana_team_' + team, th = cache.get(tk);
    if (th && !data.fresh) return vdOut_(JSON.parse(th));
    var tf = 'name,color,permalink_url,notes,archived,current_status.title,current_status.color,default_view,modified_at';
    var tr = UrlFetchApp.fetch('https://app.asana.com/api/1.0/teams/' + team + '/projects?archived=false&limit=100&opt_fields=' + encodeURIComponent(tf),
      { headers: { Authorization: 'Bearer ' + pat }, muteHttpExceptions: true });
    if (tr.getResponseCode() !== 200) return vdOut_({ ok: false, error: 'Asana said ' + tr.getResponseCode(), detail: tr.getContentText().slice(0, 300) });
    var projects = (JSON.parse(tr.getContentText()).data || []).map(function (p) {
      return { gid: p.gid, name: p.name, color: p.color || '', url: p.permalink_url, notes: String(p.notes || '').slice(0, 300),
               view: p.default_view || 'list', status: p.current_status ? { title: p.current_status.title, color: p.current_status.color } : null,
               modified: p.modified_at };
    });
    var tp = { ok: true, team: team, projects: projects, fetched: new Date().toISOString() };
    try { cache.put(tk, JSON.stringify(tp), 300); } catch (e) {}
    return vdOut_(tp);
  }
  var project = vdStr_(data.project);
  if (!/^\d+$/.test(project)) return vdOut_({ ok: false, error: 'project id required' });
  var limit = Math.min(Number(data.limit) || 100, 100);
  var ck = 'asana_' + project + '_' + limit + '_' + (data.completed ? 'all' : 'open');
  var hit = cache.get(ck);
  if (hit && !data.fresh) return vdOut_(JSON.parse(hit));
  var fields = 'name,completed,completed_at,due_on,assignee.name,permalink_url,memberships.section.name,modified_at,custom_fields.name,custom_fields.display_value,notes';
  var url = 'https://app.asana.com/api/1.0/projects/' + project + '/tasks?opt_fields=' + encodeURIComponent(fields) +
            '&limit=' + limit + (data.completed ? '' : '&completed_since=now');
  var resp = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + pat }, muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    return vdOut_({ ok: false, error: 'Asana said ' + resp.getResponseCode(), detail: resp.getContentText().slice(0, 300) });
  }
  var body = JSON.parse(resp.getContentText());
  var tasks = (body.data || []).map(function (t) {
    var sec = (t.memberships || []).map(function (m) { return m.section && m.section.name; }).filter(Boolean)[0] || '';
    var cf = {};
    (t.custom_fields || []).forEach(function (f) { if (f.display_value) cf[f.name] = f.display_value; });
    return { gid: t.gid, name: t.name, completed: !!t.completed, due: t.due_on || '', assignee: t.assignee ? t.assignee.name : '',
             url: t.permalink_url, section: sec, modified: t.modified_at, fields: cf, notes: String(t.notes || '').slice(0, 240) };
  });
  var payload = { ok: true, project: project, tasks: tasks, more: !!body.next_page, fetched: new Date().toISOString() };
  try { cache.put(ck, JSON.stringify(payload), 120); } catch (e) {}
  return vdOut_(payload);
}

// ------------------------------------------------------------ intake -------

// Jotform eval-form feed. Logs every submission, and creates an In Progress row for
// business names not already on the list. It never touches an existing vendor:
// a returning name is logged as "matched" and left for an FSM to reconcile, so a
// vendor cannot rewrite their own status or contact record from a public form.
function vdIntake_(data) {
  var secret = PropertiesService.getScriptProperties().getProperty('VD_INTAKE_SECRET') || '';
  if (!secret || String(data.secret || '') !== secret) {
    return vdOut_({ ok: false, error: 'Bad intake secret' });
  }
  if (vdStr_(data.website)) return vdOut_({ ok: true });   // honeypot

  var v = data.vendor || {};
  var dba = vdStr_(v.dba_name);
  if (!dba) return vdOut_({ ok: false, error: 'No business name' });

  var ss = vdSS_();
  if (!vdVendorSheets_(ss).length) vdSetup_({});
  var all = vdAllRows_(ss);

  var key = dba.toLowerCase();
  var mail = vdStr_(v.email).toLowerCase();
  var hit = all.filter(function (r) { return r.dba_name.toLowerCase() === key; })[0];
  // Sep 11 2026: an invited vendor is already on the list as a Prospect, usually
  // under the name the FSM typed rather than the one the vendor types here.
  // Match the email too so the evaluation lands on that row instead of opening a
  // second one and splitting the same crew across two records.
  if (!hit && mail) {
    hit = all.filter(function (r) { return vdStr_(r.email).toLowerCase() === mail; })[0];
  }
  var action = 'added', vid = '';

  if (hit && vdInvIsPlaceholder_(hit)) {
    // An invite row is a placeholder the team typed. This is the vendor's own
    // account of what they do, so it fills the row in. vendor_id, the outreach
    // trail and the internal notes are kept; everything else the form sends wins.
    action = 'invite upgraded';
    vid = hit.vendor_id;
    var keep = { vendor_id: 1, internal_notes: 1, outreach: 1, status: 1, source: 1,
                 added_by: 1, hide: 1, last_audit: 1, audit_result: 1, audit_next_due: 1,
                 audit_pdf: 1 };
    VD_HEADERS.forEach(function (h) {
      if (keep[h]) return;
      if (v[h] === undefined || v[h] === null || String(v[h]) === '') return;
      vdInvSet_(hit._sheet, hit._row, h, v[h]);
    });
    vdInvSet_(hit._sheet, hit._row, 'region', vdRegion_(v.region || hit.region));
    vdInvSet_(hit._sheet, hit._row, 'status', 'In Progress');
    vdInvSet_(hit._sheet, hit._row, 'source', 'Eval Form');
    vdInvSet_(hit._sheet, hit._row, 'updated',
      Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd'));
  } else if (hit) {
    action = 'matched existing, not changed';
    vid = hit.vendor_id;
  } else {
    vid = vdNextId_(all);
    v.vendor_id = vid;
    v.status = 'In Progress';
    v.source = 'Eval Form';
    v.added_by = 'Jotform intake';
    v.region = vdRegion_(v.region);
    v.updated = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
    var out = VD_HEADERS.map(function (h) { return v[h] == null ? '' : String(v[h]); });
    var sh = vdTabFor_(ss, v.region);
    sh.getRange(vdNextRow_(sh), 1, 1, VD_HEADERS.length).setValues([out]);
  }

  var log = ss.getSheetByName(VD_TABS.INTAKE);
  if (log) {
    log.appendRow([
      Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm'),
      vdStr_(data.submission_id), dba, vdStr_(v.contact_name), vdStr_(v.email),
      vdStr_(v.phone), vdStr_(v.region), vdStr_(v.service_types), vid, action,
      JSON.stringify(v).slice(0, 45000)
    ]);
  }

  return vdOut_({ ok: true, vendor_id: vid, action: action });
}

// ============================================================
// vd_invite - invite a new vendor (Sep 11 2026)
//
// Replaces the four Asana "request a vendor packet" forms. An FSM picks the
// market, types the company and the email, and this sends the vendor the link
// to the New Vendor steps on the Vendor Hub and puts them on the directory as a
// Prospect in the same call. One action, no handoff, nothing to chase.
//
// POST {kind:'vd_invite', passcode, market:'lv'|'nnv', business, contact, email,
//       phone, service_types, note, by, test} -> {ok, vendor_id, action, sent_to}
//
// The directory row is the point. The invite is only useful if the person who
// sent it can see later who was invited and whether anything came back, so the
// row is written even when the email fails, and the failure is reported.
//
// Service type is optional on purpose. TJ's rule is that the invite does not
// fork by trade the way the old packets did. Anyone with no type picked lands on
// the 'unsorted' type so they still appear on a prospect tile instead of
// vanishing, and their own evaluation form overwrites it (see vdIntake_).
// ============================================================

var VD_INV_HUB = 'https://citywidelv.github.io/cw-vendor-hub/new-vendors.html';
var VD_INV_LOGO = 'https://emailer.emfluence.com/clients/citywide/uploadedfiles/signature_logo.png';
// The directory already had a catch-all service type before this flow existed.
// Reuse it rather than inventing a second one; two catch-alls on the picker is
// exactly the confusion an invite is supposed to avoid.
var VD_INV_UNSORTED = 'unclassified';

// Sep 18 2026: the whole email is editable on the Ops Hub, the same way an
// opportunity email is. The page sends subject, headline, button label, the
// FSM, and a plain text body. Everything else is fixed here.
//
// THE BUTTON URL IS NEVER TAKEN FROM THE PAGE. It is built below from
// VD_INV_HUB plus the market, so no edit anyone makes on the hub can point a
// vendor at the shop, or anywhere else. Only the words on the button change.
var VD_INV_HEADLINE = 'BECOME A CITY WIDE VENDOR';
var VD_INV_BTN = 'Start Here';
var VD_INV_MAX = { subject: 200, headline: 90, button: 44, body: 6000 };

// TJ, Sep 18 2026: the inbox name has to say which market it came from, since
// every market physically sends from the same mailbox. Market first, so it
// reads before the subject line does.
var VD_INV_MARKETS = {
  lv: {
    key: 'lv', name: 'Las Vegas', region: 'Las Vegas',
    sender: 'Las Vegas City Wide', reply: 'lvservicecall@gocitywide.com',
    phone: '(702) 483-1874', test: 'lvservicecall@gocitywide.com'
  },
  nnv: {
    key: 'nnv', name: 'Northern Nevada', region: 'Northern Nevada',
    sender: 'Northern Nevada City Wide', reply: 'rnservicecall@gocitywide.com',
    phone: '(775) 453-4718', test: 'rnservicecall@gocitywide.com'
  }
};

function vdInvMarket_(raw) {
  var s = vdStr_(raw).toLowerCase();
  if (!s) return null;
  if (s === 'lv' || s.indexOf('vegas') >= 0) return VD_INV_MARKETS.lv;
  if (s === 'nnv' || s.indexOf('northern') >= 0 || s.indexOf('reno') >= 0) return VD_INV_MARKETS.nnv;
  return null;
}

function vdInvEmailOk_(s) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(vdStr_(s)); }

function vdInvEsc_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function vdInvToday_() {
  return Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd');
}

// ------------------------------------------------------------- the team ---
// Names, titles, phones and emails come from the CW Team Directory Sheet, so
// ops keeps the roster current without a deployment. Headshots come from
// FSM_ROSTER in Code.gs, matched on the name. Nothing here invents an address:
// a person with no email on the Sheet gets a card with no email link, and the
// fix is to fill that cell in, not to change code.
function vdInvNameKey_(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z]/g, ''); }

function vdInvPhoto_(name) {
  if (typeof FSM_ROSTER === 'undefined') return '';
  var want = vdInvNameKey_(name);
  if (!want) return '';
  for (var k in FSM_ROSTER) {
    var got = vdInvNameKey_(FSM_ROSTER[k].name);
    // "TJ Robert" on the roster vs "TJ Roberts" on the Sheet still matches.
    if (got && (got === want || got.indexOf(want) === 0 || want.indexOf(got) === 0)) {
      return vdStr_(FSM_ROSTER[k].photo);
    }
  }
  return '';
}

// Everyone on the Staff tab who serves this market, with a headshot where we
// have one. Market 'Both' shows on both lists.
function vdInvRoster_(data) {
  var mk = vdInvMarket_(data.market || data.region);
  var people = [];
  try {
    var res = staffList_({});
    var payload = JSON.parse(res.getContent());
    if (payload && payload.ok) {
      payload.staff.forEach(function (p) {
        var m = vdStr_(p.market);
        if (mk && m && m.toLowerCase().indexOf('both') < 0 && m !== mk.region) return;
        people.push({
          name: vdStr_(p.name), title: vdStr_(p.role), market: m,
          phone: vdStr_(p.phone), email: vdStr_(p.email), photo: vdInvPhoto_(p.name)
        });
      });
    }
  } catch (e) {
    return vdOut_({ ok: false, error: 'Could not read the team list: ' + String(e) });
  }
  return vdOut_({ ok: true, people: people });
}

// The person the page picked, re-read from the Sheet at send time so the card
// is never built from whatever the browser had cached.
function vdInvPerson_(name) {
  var want = vdInvNameKey_(name);
  if (!want) return null;
  try {
    var payload = JSON.parse(staffList_({}).getContent());
    if (!payload || !payload.ok) return null;
    for (var i = 0; i < payload.staff.length; i++) {
      var p = payload.staff[i];
      if (vdInvNameKey_(p.name) === want) {
        return { name: vdStr_(p.name), title: vdStr_(p.role), phone: vdStr_(p.phone),
                 email: vdStr_(p.email), photo: vdInvPhoto_(p.name) };
      }
    }
  } catch (e) {}
  return null;
}

// Headshot, name, title, the market operations line, and their own email so a
// vendor who wants a person instead of a web page has one.
function vdInvCardHtml_(fsm, mk) {
  if (!fsm) return '';
  var F = 'font-family:Verdana,Arial,sans-serif;';
  var pic = fsm.photo ?
    '<td width="78" valign="top" style="width:78px;">' +
    '<img src="' + fsm.photo + '" width="64" height="64" alt="' + vdInvEsc_(fsm.name) + '" ' +
    'style="display:block;border:0;width:64px;height:64px;border-radius:32px;object-fit:cover;"></td>' : '';
  return '<table border="0" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;"><tr>' + pic +
    '<td valign="top" style="' + F + 'font-size:13px;line-height:1.6;color:#2d2a26;">' +
    '<b style="font-size:14px;">' + vdInvEsc_(fsm.name) + '</b><br>' +
    (fsm.title ? vdInvEsc_(fsm.title) + '<br>' : '') +
    '<span style="color:#636466;">City Wide ' + vdInvEsc_(mk.name) + '</span><br>' +
    '<span style="color:#636466;">Operations line ' + vdInvEsc_(mk.phone) + '</span>' +
    (fsm.email ? '<br><a href="mailto:' + vdInvEsc_(fsm.email) + '" style="color:#D22730;font-weight:bold;">' +
      vdInvEsc_(fsm.email) + '</a>' : '') +
    '</td></tr></table>';
}

function vdInvCardText_(fsm, mk) {
  if (!fsm) return '';
  return fsm.name + (fsm.title ? '\n' + fsm.title : '') +
    '\nCity Wide ' + mk.name +
    '\nOperations line ' + mk.phone +
    (fsm.email ? '\n' + fsm.email : '');
}

// ---------------------------------------------------------- the template ---
// Kept here as well as on the page so an old cached page, or a POST with no
// body at all, still sends a complete email.
function vdInvDefaults_(mk) {
  return {
    subject: 'Start here to work with City Wide ' + mk.name,
    headline: VD_INV_HEADLINE,
    button: VD_INV_BTN,
    body: [
      '{business}',
      'This is a system message sent at the request of {fsm_name}, {fsm_title}.',
      'We found your information online and think your crew would be a good fit for our vendor ' +
        'network. City Wide Facility Solutions manages the cleaning and facility work for hundreds ' +
        'of buildings across {market}. The work is done by independent crews like yours.',
      'Jump on our vendor hub and take a look around. Everything it takes to start with us is on ' +
        'one page, five steps, at your pace.',
      '{button}',
      'If you like what you see, get in touch and we will set up a time to meet and talk it through.',
      '{fsm}'
    ].join('\n\n')
  };
}

// {business} {contact} {market} {sender} {phone} {by} {fsm_name} {fsm_title}
// {fsm_email}. A line that held a token and comes out empty is dropped, so a
// missing contact name or no FSM picked leaves no stub behind.
function vdInvFill_(text, ctx) {
  var out = String(text == null ? '' : text).replace(/\r/g, '').split('\n').map(function (line) {
    if (!/\{[a-z_]+\}/.test(line)) return line;
    var emptied = false;
    var filled = line.replace(/\{([a-z_]+)\}/g, function (whole, k) {
      if (k === 'button' || k === 'fsm') return whole;
      var v = ctx[k] == null ? '' : String(ctx[k]);
      if (!v) emptied = true;
      return v;
    });
    // One rule, so it is predictable and the preview always matches: a line
    // holding a fill-in that comes out blank is left out whole. Without it, no
    // FSM picked leaves "sent at the request of , ." in a vendor's inbox.
    return emptied ? null : filled;
  }).filter(function (l) { return l !== null; }).join('\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function vdInvClamp_(s, n) { return vdStr_(s).replace(/\r/g, '').slice(0, n); }

function vdInvLink_(html) {
  return html.replace(/(https?:\/\/[^\s<]+)/g, function (u) {
    var tail = '', m = u.match(/[.,;:)]+$/);
    if (m) { tail = m[0]; u = u.slice(0, -tail.length); }
    return '<a href="' + u + '" style="color:#D22730;font-weight:bold;">' + u + '</a>' + tail;
  });
}

function vdInvButtonHtml_(link, label) {
  return '<table border="0" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;"><tr>' +
    '<td bgcolor="#D22730" style="border-radius:6px;">' +
    '<a href="' + link + '" style="background:#D22730;color:#ffffff;' +
    'font-family:Verdana,Arial,sans-serif;font-size:17px;font-weight:bold;text-decoration:none;' +
    'padding:18px 34px;display:inline-block;border-radius:6px;">' + vdInvEsc_(label) +
    '</a></td></tr></table>';
}

// Plain text in, email HTML out. Blank line between paragraphs. A block of
// lines that all start with "- " becomes a list. A line that is only {button}
// becomes the red button, and a line that is only {fsm} becomes the person's
// card. If nobody placed {button}, it goes after the body.
function vdInvBodyHtml_(text, link, label, fsm, mk) {
  var F = 'font-family:Verdana,Arial,sans-serif;';
  var placed = false;
  var html = String(text).replace(/\r/g, '').split(/\n{2,}/).map(function (p) {
    var lines = p.split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return '';
    if (lines.length === 1 && lines[0].trim() === '{button}') {
      placed = true;
      return vdInvButtonHtml_(link, label);
    }
    if (lines.length === 1 && lines[0].trim() === '{fsm}') return vdInvCardHtml_(fsm, mk);
    if (lines.every(function (l) { return /^\s*-\s+/.test(l); })) {
      return '<ul style="margin:0 0 16px;padding-left:22px;' + F +
        'font-size:14px;line-height:1.6;color:#2d2a26;">' +
        lines.map(function (l) {
          return '<li style="margin:0 0 6px;">' + vdInvLink_(vdInvEsc_(l.replace(/^\s*-\s+/, ''))) + '</li>';
        }).join('') + '</ul>';
    }
    return '<p style="margin:0 0 16px;' + F + 'font-size:14px;line-height:1.6;color:#2d2a26;">' +
      vdInvLink_(lines.map(vdInvEsc_).join('<br>')) + '</p>';
  }).join('');
  if (!placed) html += vdInvButtonHtml_(link, label);
  return html;
}

function vdInvBodyText_(text, link, label, fsm, mk) {
  var placed = false;
  var out = String(text).replace(/\r/g, '').split(/\n{2,}/).map(function (p) {
    if (p.trim() === '{button}') { placed = true; return label + ' ' + link; }
    if (p.trim() === '{fsm}') return vdInvCardText_(fsm, mk);
    return p.trim();
  }).filter(function (p) { return p !== ''; }).join('\n\n');
  if (!placed) out += '\n\n' + label + ' ' + link;
  return out;
}

// A row this flow created and the vendor has not filled in yet. Only these get
// overwritten by the evaluation form.
function vdInvIsPlaceholder_(r) {
  return vdStr_(r.source).toLowerCase() === 'hub invite';
}

// The catch-all service type. Normally already on the sheet; this only recreates
// it if it has been removed, and leaves it alone if the team has renamed it.
function vdEnsureUnsorted_(ss) {
  var sh = ss.getSheetByName(VD_TABS.TYPES);
  if (!sh) return;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (vdStr_(vals[i][0]).toLowerCase() === VD_INV_UNSORTED) return;
  }
  // getLastRow, not vdNextRow_: this tab carries blank spacer rows, and scanning
  // column A for the first empty cell drops the new type into the middle of the
  // list (it did exactly that on Sep 11 2026, at row 17).
  sh.getRange(sh.getLastRow() + 1, 1, 1, VD_TYPE_HEADERS.length).setValues([[
    VD_INV_UNSORTED, 'Needs Classification',
    'Trade not yet confirmed. Sort these into a real service type as you qualify them.',
    '900', 'TRUE'
  ]]);
}

function vdInvite_(data) {
  var mk = vdInvMarket_(data.market || data.region);
  if (!mk) return vdOut_({ ok: false, error: 'Pick a market: Las Vegas or Northern Nevada.' });

  var business = vdStr_(data.business);
  var email = vdStr_(data.email);
  var contact = vdStr_(data.contact);
  var phone = vdStr_(data.phone);
  var note = vdStr_(data.note);
  var by = vdStr_(data.by) || 'Ops Hub';
  var test = data.test === true || String(data.test).toUpperCase() === 'TRUE';

  if (!business) return vdOut_({ ok: false, error: 'Type the company name. It is how they go on the directory.' });
  if (!vdInvEmailOk_(email)) return vdOut_({ ok: false, error: 'That email address does not look right.' });
  // Sep 17 2026: an invite is marketing type email, so the do not email list stops it.
  if (typeof dneHas_ === 'function' && dneHas_(dneSet_(vdSS_()), email)) {
    return vdOut_({ ok: false, error: 'That address is on the do not email list, so nothing was sent. If that is a mistake, lift it on the Do Not Email page first.' });
  }

  var fsm = vdInvPerson_(data.fsm);

  // The editable email. Anything the page leaves out falls back to the default,
  // so an old cached page still sends the original template.
  var def = vdInvDefaults_(mk);
  var em = {
    subject: vdInvClamp_(data.subject, VD_INV_MAX.subject) || def.subject,
    // Headline is checked for presence, not truth: a sender who clears the red
    // bar on purpose gets no red bar, instead of the default coming back.
    headline: (data.headline == null) ? def.headline : vdInvClamp_(data.headline, VD_INV_MAX.headline),
    button: vdInvClamp_(data.button, VD_INV_MAX.button) || def.button,
    body: vdInvClamp_(data.body, VD_INV_MAX.body)
  };
  if (!em.body.trim()) {
    // No body sent. Old shape: an optional note above the standard template.
    em.body = (note ? note + '\n\n' : '') + def.body;
    note = '';
  }

  var types = vdStr_(data.service_types);
  if (!types) types = VD_INV_UNSORTED;

  var ss = vdSS_();
  if (!vdVendorSheets_(ss).length) vdSetup_({});
  if (types === VD_INV_UNSORTED) vdEnsureUnsorted_(ss);

  var all = vdAllRows_(ss);
  var key = business.toLowerCase();
  var mail = email.toLowerCase();

  // Email first. Two crews can trade under names that read the same; nobody
  // shares a mailbox.
  var hit = all.filter(function (r) { return vdStr_(r.email).toLowerCase() === mail; })[0];
  if (!hit) hit = all.filter(function (r) { return r.dba_name.toLowerCase() === key; })[0];

  var today = vdInvToday_();
  var stamp = 'Invited ' + today + ' by ' + by + ' (' + mk.name +
    (fsm ? ', for ' + fsm.name : '') + ')';
  var vid = '', action = '';

  if (hit) {
    // Already known. The invite still goes out, because an FSM asking for it
    // usually knows something the sheet does not, but nothing about the record
    // is rewritten except the outreach trail.
    vid = hit.vendor_id;
    action = 'already on the directory';
    var notes = vdStr_(hit.internal_notes);
    vdInvSet_(hit._sheet, hit._row, 'outreach', today);
    vdInvSet_(hit._sheet, hit._row, 'internal_notes', notes ? notes + '\n' + stamp : stamp);
    vdInvSet_(hit._sheet, hit._row, 'updated', today);
  } else {
    action = 'added as a prospect';
    var v = {};
    vid = vdNextId_(all);
    v.vendor_id = vid;
    v.status = 'Prospect';
    v.dba_name = business;
    v.service_types = types;
    v.region = mk.region;
    v.contact_name = contact;
    v.email = email;
    v.phone = phone;
    v.source = 'Hub invite';
    v.added_by = by;
    v.outreach = today;
    v.internal_notes = stamp + (note ? '\n' + note : '');
    v.updated = today;
    var out = VD_HEADERS.map(function (h) { return v[h] == null ? '' : String(v[h]); });
    var sh = vdTabFor_(ss, mk.region);
    sh.getRange(vdNextRow_(sh), 1, 1, VD_HEADERS.length).setValues([out]);
  }

  var to = test ? mk.test : email;
  var link = VD_INV_HUB + '?region=' + mk.key;
  var ctx = {
    business: business, contact: contact, market: mk.name,
    sender: mk.sender, phone: mk.phone, by: by,
    fsm_name: fsm ? fsm.name : '', fsm_title: fsm ? fsm.title : '',
    fsm_email: fsm ? fsm.email : ''
  };
  var filled = vdInvFill_(em.body, ctx);
  var subject = (test ? 'TEST | ' : '') + vdInvFill_(em.subject, ctx);
  var sent = false, sendError = '';
  try {
    cwSend_({
      to: to,
      replyTo: fsm && fsm.email ? fsm.email : mk.reply,
      name: mk.sender,
      subject: subject,
      bcc: test ? '' : CW_VENDOR_ADMIN,
      htmlBody: vdInvEmailHtml_(em, filled, mk, link, test, fsm),
      body: vdInvEmailText_(em, filled, mk, link, test, fsm)
    });
    sent = true;
  } catch (e) {
    sendError = String(e);
  }

  var log = ss.getSheetByName(VD_TABS.INTAKE);
  if (log) {
    log.appendRow([
      Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm'),
      'INVITE', business, contact, email, phone, mk.region, types, vid,
      (sent ? (test ? 'invite TEST sent to ' + to : 'invite sent') : 'INVITE EMAIL FAILED') +
        ', ' + action,
      JSON.stringify({ by: by, fsm: fsm ? fsm.name : '', subject: subject, body: filled,
                       error: sendError }).slice(0, 45000)
    ]);
  }

  if (!sent) {
    return vdOut_({ ok: false, vendor_id: vid, action: action, saved: true,
      error: 'They are on the directory as ' + vid + ', but the email did not go out: ' +
             sendError + ' Send it again or reach out directly.' });
  }
  return vdOut_({ ok: true, vendor_id: vid, action: action, sent_to: to, test: test,
                  market: mk.name, link: link, fsm: fsm ? fsm.name : '' });
}

function vdInvSet_(sh, row, header, value) {
  var i = VD_HEADERS.indexOf(header);
  if (i < 0) return;
  sh.getRange(row, i + 1).setValue(String(value == null ? '' : value));
}

// The shell. Logo, headline bar, the sender's message, then the fixed footer.
// The footer carries the market identity and the do not email wording and is
// not editable from the hub.
function vdInvEmailHtml_(em, filledBody, mk, link, test, fsm) {
  var F = 'font-family:Verdana,Arial,sans-serif;';
  var banner = test ?
    '<tr><td style="background:#E5B423;padding:8px 30px;' + F + 'font-size:12px;font-weight:bold;' +
    'color:#2d2a26;">TEST. Routed to the ' + vdInvEsc_(mk.name) + ' office inbox. Not sent to a vendor.</td></tr>' : '';

  return '' +
  '<table bgcolor="#f4f4f4" border="0" cellpadding="0" cellspacing="0" width="100%">' +
  '<tr><td align="center" style="padding:20px 0;">' +
  '<table bgcolor="#ffffff" border="0" cellpadding="0" cellspacing="0" width="640" style="max-width:640px;">' +
  banner +
  '<tr><td style="padding:24px 30px 0;">' +
  '<img src="' + VD_INV_LOGO + '" height="38" alt="City Wide Facility Solutions" ' +
  'style="display:block;border:0;height:38px;width:auto;"></td></tr>' +

  (em.headline ?
  '<tr><td style="padding:18px 30px 0;">' +
  '<div style="background:#D22730;color:#ffffff;' + F + 'font-size:16px;font-weight:bold;' +
  'padding:12px 16px;letter-spacing:0.5px;">' + vdInvEsc_(em.headline) + '</div></td></tr>' : '') +

  '<tr><td style="padding:18px 30px 30px;">' +

  vdInvBodyHtml_(filledBody, link, em.button, fsm, mk) +

  '<p style="margin:0 0 22px;' + F + 'font-size:12px;line-height:1.5;color:#636466;' +
  'word-break:break-all;">Or paste this into your browser<br>' +
  '<a href="' + link + '" style="color:#636466;">' + vdInvEsc_(link) + '</a></p>' +

  '<div style="border-top:1px solid #E5E5E5;padding-top:16px;">' +
  '<p style="margin:0;' + F + 'font-size:12px;line-height:1.7;color:#636466;">' +
  '<b style="color:#2d2a26;">City Wide Facility Solutions of ' + vdInvEsc_(mk.name) + '</b><br>' +
  vdInvEsc_(mk.phone) + '<br>' +
  '<a href="mailto:' + mk.reply + '" style="color:#636466;">' + mk.reply + '</a><br>' +
  '<a href="https://www.gocitywide.com" style="color:#636466;">GoCityWide.com</a></p>' +
  '<p style="margin:12px 0 0;' + F + 'font-size:11px;line-height:1.6;color:#636466;">' +
  vdInvEsc_(typeof dneFooterText_ === 'function' ? dneFooterText_([mk.region], true) : '').replace(/\n/g, '<br>') + '</p></div>' +

  '</td></tr></table></td></tr></table>';
}

function vdInvEmailText_(em, filledBody, mk, link, test, fsm) {
  return (test ? 'TEST. Routed to the ' + mk.name + ' office inbox. Not sent to a vendor.\n\n' : '') +
    (em.headline ? em.headline + '\n\n' : '') +
    vdInvBodyText_(filledBody, link, em.button, fsm, mk) + '\n\n' +
    'City Wide Facility Solutions of ' + mk.name + '\n' + mk.phone + '\n' + mk.reply + '\nGoCityWide.com\n' +
    (typeof dneFooterText_ === 'function' ? '\n' + dneFooterText_([mk.region], true) + '\n' : '');
}

// ------------------------------------------------------------ run helpers --

// Editor > Run. Creates the book, the market tabs (migrating the legacy Vendors
// tab the first time), the background check tabs, and seeds the service types.
function vdSetupRun() {
  var r = vdSetup_({});
  Logger.log(r.getContent ? r.getContent() : r);
}

// Seeding is a one-time POST of {kind:'vd_seed', passcode, force:true, payload}
// from an authenticated tab, so the vendor data goes straight from the operator's
// machine into the Sheet without ever being stored at a fetchable URL. There is
// deliberately no Run helper that pulls the seed from anywhere.

// Editor > Run once. Prints the Jotform intake secret, creating it if missing.
function vdIntakeSecretRun() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('VD_INTAKE_SECRET');
  if (!s) {
    s = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('VD_INTAKE_SECRET', s);
  }
  Logger.log('VD_INTAKE_SECRET = ' + s);
}

// Editor > Run. Prints the directory Sheet URL.
function vdUrlRun() { Logger.log(vdSS_().getUrl()); }
