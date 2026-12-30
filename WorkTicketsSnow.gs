/** Snow and Ice Service Reports (kind: snow_report). Rows land in the CW Snow Reports workbook (script property SNOW_SHEET_ID);
 *  photos go to the CW Snow Report Photos folder beside it, one subfolder per report; email goes to the Northern Nevada service line
 *  with reply-to the vendor. Added Aug 2026. Own workbook since Sep 24 2026.
 *  Dec 30 2026 (after a customer disputed a visit we could not prove): check-in and check-out stamps, before and after photos, snow depth,
 *  why the crew went, who asked, and a Check Before Paying column. The team page is cw-ops-desk/snow-reports.html (read and check-off
 *  live in WorkTicketsHub.gs, kinds wt_snow_*; it fills Status and the last three columns). New columns are only ever added at the end. Safe to resend: the same
 *  client_id returns the first report number. */
var SNOW_BOOK_ID = '1hoeWUmO4l881SbrPfC28M-R0uLeslT3i48nqDv4VXAs';
var SNOW_HEADERS = ['Paid?','Report #','Received','Company','Crew Lead','Email','Phone','Property','Address','Date of Service','Arrived','Departed','On-Site Hours','Headcount','Work Performed','Description','Truck Hours','People Shoveling','Shovel Hours','Ice Melt Bags','GPS Lat','GPS Lng','GPS Accuracy (m)','Map Link','Certified','Notes','Status',
  'Check Before Paying','Snow On Arrival','Reason For Visit','Who Asked','Spoke With','Checked In','Checked Out','Check-Out Map','Before Photos','After Photos','Photo Folder','Missing And Why','Client ID','Checked By','Checked At','Check Note'];
var SNOW_STATUS_COL = 27;

function snowBook_() {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SNOW_SHEET_ID') || SNOW_BOOK_ID);
}
function snowSetup() {
  var ss = snowBook_(), sh = ss.getSheetByName('Snow Reports') || ss.insertSheet('Snow Reports');
  if (sh.getMaxColumns() < SNOW_HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), SNOW_HEADERS.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, SNOW_HEADERS.length).setValues([SNOW_HEADERS]).setFontWeight('bold').setFontColor('#FFFFFF').setBackground(RED).setVerticalAlignment('middle').setWrap(false);
  sh.setRowHeight(1, 34); sh.setFrozenRows(1); sh.setFrozenColumns(2);
  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), 1).insertCheckboxes();
  snowRule(sh);
  return 'snow setup ok: ' + ss.getUrl();
}
function snowRule(sh) {
  var rule = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$A2=TRUE').setBackground('#CCEBEC')
    .setRanges([sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), SNOW_HEADERS.length)]).build();
  sh.setConditionalFormatRules([rule]);
}
// A public form must never be able to write a live formula into the sheet.
function snowCell_(v) { return typeof v === 'string' && /^[=+@]/.test(v) ? "'" + v : v; }
function snowNum_(v) { var n = parseFloat(v); return isNaN(n) ? null : n; }
function snowMiles_(a, b, c, d) {
  if (a == null || b == null || c == null || d == null) return null;
  var r = Math.PI / 180, dp = (c - a) * r, dl = (d - b) * r;
  var h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 3958.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function snowPhone_(iso) { // the phone's own clock, shown in Pacific time
  var d = new Date(iso || ''); return isNaN(d.getTime()) ? '' : Utilities.formatDate(d, 'America/Los_Angeles', 'MMM d, yyyy h:mm a');
}
function snowHm_(iso) { var d = new Date(iso || ''); return isNaN(d.getTime()) ? '' : Utilities.formatDate(d, 'America/Los_Angeles', 'HH:mm'); }
function snowMinsApart_(a, b) {
  var m = /^(\d{1,2}):(\d{2})$/, x = m.exec(a || ''), y = m.exec(b || ''); if (!x || !y) return 0;
  var n = Math.abs((x[1] * 60 + +x[2]) - (y[1] * 60 + +y[2])); return Math.min(n, 1440 - n);
}
function snowDuration_(hours) { return hours < 48 ? Math.round(hours) + ' HOURS' : Math.round(hours / 24) + ' DAYS'; }

// Plain reasons to look twice before paying the vendor or billing the customer. Empty means nothing stood out.
function snowFlags_(d, t, now, dupes) {
  var f = [], v2 = String(d.v || '') === '2';
  var inLat = snowNum_(d.checkin_lat), inLng = snowNum_(d.checkin_lng), outLat = snowNum_(d.checkout_lat), outLng = snowNum_(d.checkout_lng);
  if (!t.lat) f.push('NO LOCATION'); else if (v2 && inLat == null) f.push('NO CHECK-IN LOCATION'); else if (v2 && outLat == null) f.push('NO CHECK-OUT LOCATION');
  if (v2 && !(d.photos || []).length) f.push('NO PHOTOS');
  try {
    var g = Maps.newGeocoder().setRegion('us').geocode(t.address);
    if (g && g.status === 'OK' && g.results.length && !g.results[0].partial_match) {
      var a = g.results[0].geometry.location, far = 0;
      [[inLat, inLng], [outLat, outLng], [snowNum_(t.lat), snowNum_(t.lng)]].forEach(function (p) { var m = snowMiles_(a.lat, a.lng, p[0], p[1]); if (m != null && m > far) far = m; });
      if (far > 0.5) f.push('LOCATION IS ' + far.toFixed(1) + ' MILES FROM THE ADDRESS');
    }
  } catch (e) {}
  if (v2) {
    var hi = snowHm_(d.checkin_time), ho = snowHm_(d.checkout_time);
    if (!hi) f.push('ARRIVAL TIME TYPED IN'); else if (snowMinsApart_(hi, d.arrive_time) > 10) f.push('ARRIVAL CHANGED FROM CHECK-IN ' + prettyTime(hi));
    if (!ho) f.push('LEAVING TIME TYPED IN'); else if (snowMinsApart_(ho, d.depart_time) > 10) f.push('LEAVING TIME CHANGED FROM CHECK-OUT ' + prettyTime(ho));
  }
  if (/^(Under|Ice)/.test(t.depth) && !/^Return/.test(t.reason)) f.push('LESS THAN 1 INCH' + (t.asked ? ', ASKED BY ' + t.asked.toUpperCase() : ''));
  try {
    var left = Utilities.parseDate(d.date_of_service + ' ' + d.depart_time, 'America/Los_Angeles', 'yyyy-MM-dd HH:mm');
    if (d.depart_time < d.arrive_time) left = new Date(left.getTime() + 86400000);
    var late = (now.getTime() - left.getTime()) / 3600000;
    if (late > 4) f.push('SENT ' + snowDuration_(late) + ' AFTER THE VISIT');
  } catch (e2) {}
  var ov = snowNum_(d.overlap_minutes);
  if (ov > 0 && (snowNum_(d.headcount) || 0) <= (snowNum_(d.shovelers) || 0)) f.push('SAME PERSON BILLED FOR TRUCK AND HAND WORK FOR ' + ov + ' MIN');
  if (dupes.length) f.push('SAME VENDOR, ADDRESS AND DATE AS ' + dupes.join(', '));
  return f;
}
function snowPhotos_(d, t, rid) {
  var out = { before: 0, after: 0, failed: 0, url: '' }, list = (d.photos || []).slice(0, 10);
  if (!list.length) return out;
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('SNOW_FOLDER_ID'), root;
  if (id) root = DriveApp.getFolderById(id);
  else {
    var par = DriveApp.getFileById(snowBook_().getId()).getParents();
    root = par.hasNext() ? par.next().createFolder('CW Snow Report Photos') : DriveApp.createFolder('CW Snow Report Photos');
    props.setProperty('SNOW_FOLDER_ID', root.getId());
  }
  var dir = root.createFolder(rid + ' ' + slug(t.property));
  try { dir.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  list.forEach(function (p) {
    try {
      var slot = p.slot === 'before' ? 'before' : 'after', bytes = Utilities.base64Decode(String(p.data || '').replace(/^data:[^,]+,/, ''));
      var file = dir.createFile(Utilities.newBlob(bytes, 'image/jpeg', rid + '_' + slot + '_' + (out[slot] + 1) + '.jpg'));
      file.setDescription('Added to the report ' + snowPhone_(p.added) + '. Photo file dated ' + (snowPhone_(p.file_time) || 'unknown') + ' by the phone.');
      out[slot]++;
    } catch (e) { out.failed++; }
  });
  out.url = dir.getUrl();
  return out;
}
// kind snow_where: the form sends the check-in point, this sends back the street address, and the building name if a past report came from
// the same address, so the crew does not type it. Never returns a list.
function handleSnowWhere(d) {
  var lat = snowNum_(d.lat), lng = snowNum_(d.lng);
  if (lat == null || lng == null || lat < 38 || lat > 42.1 || lng < -120.8 || lng > -114) return { ok: false, error: 'Outside Northern Nevada' };
  var key = 'snow_where_' + lat.toFixed(4) + '_' + lng.toFixed(4), cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var g = Maps.newGeocoder().reverseGeocode(lat, lng), best = null;
  (g.results || []).forEach(function (r) { if (!best && /^(street_address|premise|subpremise)$/.test((r.types || [])[0] || '')) best = r; });
  if (!best) return { ok: false, error: 'No street address there' };
  var out = { ok: true, address: String(best.formatted_address).replace(/, USA$/, ''), property: '' };
  var sh = snowBook_().getSheetByName('Snow Reports'), n = sh ? sh.getLastRow() - 1 : 0, norm = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); };
  if (n > 0) sh.getRange(2, 4, n, 6).getDisplayValues().some(function (r) { if (/^TEST( |$)/.test(r[0]) || norm(r[5]) !== norm(out.address)) return false; out.property = r[4]; return true; });
  cache.put(key, JSON.stringify(out), 21600);
  return out;
}
function handleSnowReport(d) {
  var t = { company: clean(d.company, 120), name: clean(d.name, 80), email: clean(d.email, 120), phone: clean(d.phone, 40), property: clean(d.property_name, 200), address: clean(d.address, 300),
    dateOfService: prettyDate(clean(d.date_of_service, 40)), arrive: prettyTime(clean(d.arrive_time, 20)), depart: prettyTime(clean(d.depart_time, 20)), onsite: clean(d.onsite_hours, 20), headcount: clean(d.headcount, 10),
    work: clean(d.work_performed, 300), desc: clean(d.description, 4000), truckHours: clean(d.truck_hours, 20), shovelers: clean(d.shovelers, 10), shovelHours: clean(d.shovel_hours, 20), bags: clean(d.ice_melt_bags, 20),
    lat: clean(d.geo_lat, 30), lng: clean(d.geo_lng, 30), acc: clean(d.geo_accuracy_m, 20), map: clean(d.maps_link, 200), certified: clean(d.certified, 10), notes: clean(d.notes, 2000),
    depth: clean(d.snow_depth, 40), reason: clean(d.visit_reason, 60), asked: clean(d.asked_by, 160), contact: clean(d.site_contact, 160),
    missing: d.missing ? clean(d.missing, 120) + ': ' + clean(d.missing_reason, 400) : '', inAt: snowPhone_(d.checkin_time), outAt: snowPhone_(d.checkout_time), outMap: clean(d.checkout_map, 200), clientId: clean(d.client_id, 60) };
  if (!t.company) throw new Error('Company name is required');
  if (!t.property) throw new Error('Property name is required');
  if (!t.address) throw new Error('Service address is required');
  if (!t.desc) throw new Error('Describe the work performed');
  if ((parseFloat(t.truckHours) || 0) <= 0 && (parseFloat(t.shovelHours) || 0) <= 0) throw new Error('Truck hours or shovel hours must be above 0');

  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  var sh, rid, photos, now = new Date();
  try {
    sh = snowBook_().getSheetByName('Snow Reports');
    if (!sh || sh.getLastColumn() < SNOW_HEADERS.length) { snowSetup(); sh = snowBook_().getSheetByName('Snow Reports'); }
    var n = Math.max(sh.getLastRow() - 1, 0), old = n ? sh.getRange(2, 1, n, SNOW_HEADERS.length).getDisplayValues() : [];
    var same = function (a, b) { return String(a).toLowerCase().replace(/[^a-z0-9]/g, '') === String(b).toLowerCase().replace(/[^a-z0-9]/g, ''); };
    var ids = {}, dupes = [];
    for (var i = 0; i < old.length; i++) {
      var r = old[i]; if (!r[1]) continue; ids[r[1]] = 1;
      if (t.clientId && r[39] === t.clientId) return { ok: true, report_id: r[1], repeat: true };
      if (same(r[3], t.company) && same(r[8], t.address) && same(r[9], t.dateOfService)) dupes.push(r[1]);
    }
    var base = 'SNOW-' + Utilities.formatDate(now, 'America/Los_Angeles', 'yyyyMMdd-HHmmss'); rid = base;
    for (var k = 2; ids[rid]; k++) rid = base + '-' + k;
    try { photos = snowPhotos_(d, t, rid); } catch (perr) { photos = { before: 0, after: 0, failed: (d.photos || []).length, url: '' }; }
    var flags = snowFlags_(d, t, now, dupes);
    if (photos.failed) flags.push(photos.failed + ' PHOTO(S) DID NOT SAVE');
    t.flags = flags;
    var row = [false, rid, Utilities.formatDate(now, 'America/Los_Angeles', 'MMM d, yyyy h:mm a'), t.company, t.name, t.email, t.phone, t.property, t.address, t.dateOfService, t.arrive, t.depart, t.onsite, t.headcount, t.work, t.desc,
      t.truckHours, t.shovelers, t.shovelHours, t.bags, t.lat, t.lng, t.acc, t.map, t.certified, t.notes, 'New',
      flags.join('\n'), t.depth, t.reason, t.asked, t.contact, t.inAt, t.outAt, t.outMap, photos.before, photos.after, photos.url, t.missing, t.clientId, '', '', ''].map(snowCell_);
    sh.insertRowAfter(1);
    var nr = sh.getRange(2, 1, 1, row.length); nr.clearFormat(); nr.setValues([row]);
    sh.getRange(2, 1).insertCheckboxes(); snowRule(sh);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  try { sendSnowEmail(t, rid, photos); } catch (merr) { sh.getRange(2, SNOW_STATUS_COL).setValue('EMAIL FAILED: ' + merr); }
  return { ok: true, report_id: rid, photos: photos.before + photos.after };
}
function sendSnowEmail(t, rid, photos) {
  photos = photos || { before: 0, after: 0, url: '' };
  var flags = t.flags || [];
  var subject = 'Snow Report ' + rid + ' | ' + t.property + ' | Truck ' + (t.truckHours || '0') + ' hrs | Shovel ' + (t.shovelHours || '0') + ' hrs | ' + (t.bags || '0') + ' bags' + (flags.length ? ' | CHECK' : '');
  var gps = t.lat ? (t.lat + ', ' + t.lng + ' (within about ' + t.acc + ' m)') : 'NOT PROVIDED. Verify with the vendor before paying.';
  function box(rows) { return '<tr><td style="padding:6px 22px 10px"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ' + BORDER + ';border-radius:8px">' + rows + '</table></td></tr>'; }
  function head(s) { return '<tr><td style="padding:8px 22px 4px;font-size:14px;font-weight:bold;color:' + BLACK + '">' + s + '</td></tr>'; }
  var html = '<div style="margin:0;padding:24px;background:' + LIGHT + ';font-family:Verdana,Geneva,sans-serif">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid ' + BORDER + ';border-top:5px solid ' + RED + ';border-radius:10px;overflow:hidden;width:100%">' +
    '<tr><td style="padding:20px 22px 14px"><img src="' + LOGO + '" alt="City Wide Facility Solutions" height="38" style="height:38px;width:auto;display:block"></td></tr>' +
    '<tr><td style="padding:0 22px 4px;font-size:16px;font-weight:bold">Snow Service Report: ' + esc(t.property) + '</td></tr>' +
    '<tr><td style="padding:0 22px 10px;font-size:12px;color:' + GREY + '">' + esc(rid) + ' | Vendor pay is calculated from this report</td></tr>' +
    (flags.length ? '<tr><td style="padding:0 22px 10px"><div style="border:1px solid ' + RED + ';background:#FDF1F1;border-radius:8px;padding:12px 14px;font-size:13px;color:' + BLACK + '"><b>Check before paying or billing</b><br>' + flags.map(esc).join('<br>') + '</div></td></tr>' : '') +
    box(fld('Property', t.property) + fld('Address', t.address) + fld('Vendor', [t.company, t.name, t.phone].filter(String).join(', ')) + fld('Date of Service', t.dateOfService) + fld('On Site', t.arrive + ' to ' + t.depart + ' (' + t.onsite + ' hrs)') + fld('Snow On Arrival', t.depth) + fld('Reason For Visit', t.reason) + fld('Who Asked', t.asked) + fld('Crew On Site', t.headcount) + fld('Work Performed', t.work) + fld('Times', t.desc)) +
    head('Billable, by the actual-use rules') +
    box(fld('Truck Hours (plowing or spreading)', t.truckHours) + fld('People Shoveling', t.shovelers) + fld('Shovel Hours (all people)', t.shovelHours) + fld('Ice Melt Bags (50 lb.)', t.bags)) +
    head('Proof of service') +
    box(fld('Checked In', t.inAt) + fld('Checked Out', t.outAt) + fld('GPS', gps) + linksRow('Map', [t.map, t.outMap].filter(function (u) { return /^https:\/\/maps\.google\.com\//.test(u || ''); })) + fld('Photos', photos.before + ' before, ' + photos.after + ' after') + linksRow('Photo folder', photos.url ? [photos.url] : []) + fld('Spoke With', t.contact) + fld('Missing, and why', t.missing) + fld('Certified By Vendor', t.certified) + fld('Notes', t.notes)) +
    '<tr><td style="padding:0 22px 24px;font-size:11px;color:' + GREY + '">Logged automatically in the <a href="' + snowBook_().getUrl() + '" style="color:' + RED + '">CW Snow Reports sheet</a>. See every report and its photos on the <a href="https://citywidelv.github.io/cw-ops-desk/snow-reports.html?r=' + rid + '" style="color:' + RED + '">Snow Reports page</a>.' + (t.email ? ' Reply to this email to reach the vendor directly.' : '') + ' <span style="font-style:italic;font-weight:bold">GoCityWide.com</span></td></tr></table></div>';
  var test = /^TEST( |$)/.test(t.company); // a company typed as "TEST ..." goes to TJ only, never the service desk
  var send = test ? function (tag, m) { MailApp.sendEmail(m); } : cwRemoteMail_;
  send('snow_int', { to: test ? 'tjroberts@gocitywide.com' : RN_EMAIL, replyTo: t.email.indexOf('@') > 0 ? t.email : RN_EMAIL, subject: (test ? '[TEST] ' : '') + subject, htmlBody: html,
    body: 'Snow Report ' + rid + ' - ' + t.property + ' - Truck ' + t.truckHours + ' hrs - Shovel ' + t.shovelHours + ' hrs - ' + t.bags + ' bags' + (flags.length ? ' - CHECK: ' + flags.join('; ') : '') });
}
function prettyDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); if (!m) return s; var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']; return months[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1]; }
function prettyTime(s) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); if (!m) return s; var h = Number(m[1]), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12; if (h === 0) h = 12; return h + ':' + m[2] + ' ' + ap; }
