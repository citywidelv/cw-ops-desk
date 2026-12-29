// ============================================================
// HubReports.gs - the scheduled Ops Hub emails (Dec 29 2026, Robert Krause, approved by TJ)
// File in the CW Team Portal Backend project. Replaces the one-a-day "Still open on the hub"
// rollup that cwSendMarketDigest_ (Code.gs) used to send.
//
//   Due Today         every day 10 AM and 5 PM   only what the hub's "Due Today" section counts
//   Due This Week     Monday 7 AM, Friday 4 PM   only what the "Due This Week" section counts
//   Team Job Activity every day 10 AM and 5 PM   everything marked since the last one, by person,
//                                                with how it was marked. To Robert only.
//
// Las Vegas gets every slot. Northern Nevada gets the 10 AM daily and the Monday weekly, which is
// how often it was emailed before. hr_nnv_slots on SendConfig changes that.
// Nothing open in a market = no email. The activity email also goes out on weekdays when nobody
// marked anything, because that is worth knowing; on a quiet weekend it is skipped.
//
// The buckets below MUST match AL_TYPE_BUCKET / alCrewOnly in cw-ops-desk/index.html, or the email
// and the hub will disagree.
//
// Timing: one time trigger per slot (hrInstall) calls cwDigestTick, which calls hrTick_. If a
// trigger is missed, normal hub traffic sends the slot 35 minutes late. After 3 hours it is skipped.
// Settings (SendConfig tab, column B): digest_lv_to, digest_nnv_to, hr_activity_to, hr_nnv_slots.
// Preview: hrPreview() sends all of them to CW_TEST_TO and marks nothing.
// ============================================================
var HR_SLOTS = [
  { id: 'day10', hour: 10, dow: '',  kind: 'daily',  label: '10 AM' },
  { id: 'day17', hour: 17, dow: '',  kind: 'daily',  label: '5 PM' },
  { id: 'mon7',  hour: 7,  dow: '1', kind: 'weekly', label: 'Monday 7 AM' },
  { id: 'fri16', hour: 16, dow: '5', kind: 'weekly', label: 'Friday 4 PM' }
];
var HR_DEFAULT = { hr_activity_to: 'rkrause@gocitywide.com', hr_nnv_slots: 'day10,mon7' };
var HR_TZ = 'America/Los_Angeles';
var HR_F = 'font-family:Verdana,Arial,sans-serif;';
var HR_BUCKET = { ticket: 'tickets', workdone: 'tickets', supply: 'prop', shop: 'vend', night: 'night', workreq: 'req', ovreport: 'req',
  ovreported: 'req', ledger: 'req', posting: 'opp', response: 'opp', ovcheck: 'checks', review: 'checks', landphoto: 'photos' };
var HR_DAILY = ['tickets', 'prop', 'vend', 'night', 'req'];
var HR_WEEKLY = ['opp', 'checks', 'photos', 'crew'];
var HR_LABEL = { tickets: 'Work tickets', prop: 'Property supplies', vend: 'Vendor supplies', night: 'Night reports', req: 'Requests and issues',
  opp: 'Opportunity responses', checks: 'Checklists and forms', photos: 'Landscaping photos', crew: 'Background checks' };
var HR_KIND = { ticket: 'Work ticket', workdone: 'Completed work order', supply: 'Property supplies', shop: 'Vendor shop order', night: 'Night report',
  workreq: 'Client work request', ovreport: 'Ovation report', ovreported: 'Ovation item for the property', ledger: 'Vendor ledger request',
  posting: 'Opportunity', response: 'Vendor reply', ovcheck: 'Ovation checklist', review: 'Form', landphoto: 'Landscaping photos' };
// One accent per person so the sections are easy to tell apart. City Wide brand colors, light tint behind.
var HR_COLOR = { alex: ['#0AA6A9', '#E3F4F4'], brett: ['#F68C28', '#FEF0E2'], jake: ['#E5B423', '#FCF5DF'], jeremy: ['#0AA6A9', '#E3F4F4'],
  robert: ['#D22730', '#FBE6E7'], angel: ['#636466', '#EEEEEE'] };
var HR_COLOR_ELSE = ['#636466', '#EEEEEE'];
var HR_NOBODY = 'No FSM matched';

function hrCfg_(k) {
  var v = ''; try { v = cwSendCfg_()[k]; } catch (e) { v = ''; }
  return v ? String(v) : HR_DEFAULT[k];
}
function hrE_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function hrCut_(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 3) + '...' : s; }
function hrFmt_(d, f) { return Utilities.formatDate(d, HR_TZ, f); }
function hrN_(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

// ------------------------------------------------------------ buckets -----
function hrBucket_(it) {
  var t = String(it.summary || '');
  if (it.type === 'night' && !it.urgent && /^(Background check needed|Crew out of uniform)/.test(t) && !/client complaint|standard not met/i.test(t)) return 'crew';
  var b = HR_BUCKET[it.type] || 'req';
  return it.urgent && (b === 'checks' || b === 'photos') ? 'req' : b;
}
function hrMarket_(it) { return cwFsmMarket_(it.fsm) || cwMarketKey_(it.region); }
function hrIn_(it, mk) { var m = hrMarket_(it); return !m || m === mk; }
function hrTime_(iso) {
  if (!iso) return null;
  try { return Utilities.parseDate(iso, HR_TZ, "yyyy-MM-dd'T'HH:mm:ss"); } catch (e) { return null; }
}
// Whole calendar days since it came in, the same count the hub shows.
function hrDays_(iso, now) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return 0;
  var n = hrFmt_(now, 'yyyy-MM-dd').split('-');
  return Math.max(0, Math.round((Date.UTC(+n[0], n[1] - 1, +n[2]) - Date.UTC(+m[1], m[2] - 1, +m[3])) / 864e5));
}
function hrTitle_(it) {
  var t = it.type === 'posting' ? String(it.from || '') : it.type === 'response' ? String(it.about || '') : String(it.about || '');
  if (it.internal && t.toLowerCase().indexOf(String(it.internal).toLowerCase()) < 0) t = String(it.internal) + ' (' + t + ')';
  if (it.type === 'ledger') t = String(it.from || '');
  return t || 'No building given';
}

// ------------------------------------------------------------ open items -----
// kind 'daily' or 'weekly' -> [{fsm, bucket, title, detail, days, n}], n = what the hub counts it as.
function hrOpen_(items, kind, mk, now) {
  var want = kind === 'weekly' ? HR_WEEKLY : HR_DAILY, out = [], seen = {};
  items.forEach(function (it) {
    if (it.status || it.type === 'posting') return;            // a posting counts through its waiting replies
    var b = hrBucket_(it);
    if (want.indexOf(b) < 0 || !hrIn_(it, mk)) return;
    var title = hrTitle_(it), days = hrDays_(it.when, now);
    var detail = it.type === 'response' ? '' : it.type === 'ticket' ? [it.summary, it.from].filter(String).join(' ') : String(it.summary || '');
    var fsm = FSM_ROSTER[it.fsm] ? it.fsm : '';
    var k = it.type === 'response' ? 'r|' + (it.pid || title) + '|' + fsm : [it.type, fsm, title, detail].join('|');
    var g = seen[k];
    if (!g) { g = seen[k] = { fsm: fsm, bucket: b, type: it.type, title: title, detail: detail, days: days, n: 0, names: [], urgent: !!it.urgent }; out.push(g); }
    g.n++;
    if (days > g.days) g.days = days;
    var nm = it.type === 'response' ? String(it.from || '').replace(/\s*\(.*$/, '') : '';
    if (nm && g.names.indexOf(nm) < 0) g.names.push(nm);
  });
  out.forEach(function (g) {
    if (g.type === 'response') g.detail = (g.n === 1 ? '1 reply' : g.n + ' replies') + ' waiting: ' + g.names.join(', ');
    else if (g.n > 1) g.detail += ' (reported ' + g.n + ' times)';
  });
  out.sort(function (a, b) { return want.indexOf(a.bucket) - want.indexOf(b.bucket) || b.days - a.days; });
  return out;
}
function hrCount_(list) { return list.reduce(function (a, x) { return a + x.n; }, 0); }
function hrGroup_(list, keyOf) {
  var g = {};
  list.forEach(function (x) { var k = keyOf(x); (g[k] = g[k] || []).push(x); });
  return g;
}
function hrFsmOrder_(keys) {
  return keys.sort(function (a, b) { return a === '' ? 1 : b === '' ? -1 : FSM_ROSTER[a].name < FSM_ROSTER[b].name ? -1 : 1; });
}

// ------------------------------------------------------------ activity -----
// Everything that took an item off somebody's list between since and until:
// alerts marked on the hub, work tickets billed, items moved to another FSM, Ovation items marked
// on the review page. -> [{by, at, type, title, detail, status, owner}]
function hrActivity_(items, mk, since, until) {
  var out = [], byKey = {}, a = since.getTime(), z = until.getTime();
  items.forEach(function (it) { byKey[it.key] = it; });
  function inWin(d) { return !!d && d.getTime() >= a && d.getTime() < z; }
  function add(o) { out.push(o); }
  var map = alStatusMap_(alSheet_());
  var gone = hrLookup_();
  var closed = {};
  Object.keys(map).forEach(function (k) {
    var s = map[k];
    if (!s.status || s.status === 'Open' || !inWin(s.at)) return;
    if (s.status === AL_FILL_CLOSE) { var pid = s.summary.replace(/^filled post:/, ''); closed[pid] = closed[pid] || { n: 0, by: s.by, at: s.at }; closed[pid].n++; return; }
    var it = byKey[k] || gone(k);
    if (it && !hrIn_(it, mk)) return;
    add({ key: k, by: s.by || 'No name given', at: s.at, type: it ? it.type : '', title: it ? hrTitle_(it) : 'Item no longer on the list',
      detail: it ? (it.type === 'response' ? String(it.from || '') : String(it.summary || '')) : k,
      status: s.status === 'Mark filled' ? 'Posting filled' : s.status, owner: it && FSM_ROSTER[it.fsm] ? it.fsm : '' });
  });
  // Replies the hub closed by itself when a posting was filled: a count on the posting, not a line each.
  Object.keys(closed).forEach(function (pid) {
    var c = closed[pid], p = out.filter(function (x) { return x.key === 'post:' + pid; })[0];
    if (p) { p.detail = hrN_(c.n, 'waiting vendor') + ' closed with it'; return; }
    if (map['post:' + pid] && map['post:' + pid].status) return;
    var it = gone('post:' + pid);
    if (it && !hrIn_(it, mk)) return;
    add({ key: 'post:' + pid, by: 'Marked on the Google Sheet', at: c.at, type: 'posting', title: it ? hrTitle_(it) : pid,
      detail: hrN_(c.n, 'waiting vendor') + ' closed with it', status: 'Posting filled', owner: it && FSM_ROSTER[it.fsm] ? it.fsm : '' });
  });
  try {
    wtAll_().tickets.forEach(function (t) {
      var it = { type: 'ticket', fsm: t.fsm, region: cwAddrMarket_(t.address) };
      if (!hrIn_(it, mk)) return;
      var own = FSM_ROSTER[t.fsm] ? t.fsm : '';
      var bits = [t.task, t.hours ? t.hours + (String(t.hours) === '1' ? ' hour' : ' hours') : ''].filter(String).join(', ');
      if (t.done && inWin(hrTime_(t.billed_at))) add({ key: 'wt:' + t.id, by: t.billed_by || 'No name given', at: hrTime_(t.billed_at), type: 'ticket', title: t.property || t.id,
        detail: bits, status: t.done_status + (t.ref ? ', ' + t.ref : ''), owner: own });
      if (own && inWin(hrTime_(t.assigned_at))) add({ key: 'wt:' + t.id, by: t.assigned_by || 'No name given', at: hrTime_(t.assigned_at), type: 'ticket', title: t.property || t.id,
        detail: bits, status: 'Moved to ' + FSM_ROSTER[own].name, owner: '' });
    });
  } catch (e) { Logger.log('hrActivity_ tickets: ' + e); }
  try {
    var asg = afAssignMap_(afTab_(cwSS_(), AF_ASSIGN_TAB, AF_ASSIGN_HEAD));
    Object.keys(asg).forEach(function (k) {
      var s = asg[k];
      if (!s.fsm || !FSM_ROSTER[s.fsm] || !inWin(s.at)) return;
      var it = byKey[k] || gone(k);
      if (it && !hrIn_(it, mk)) return;
      add({ key: k, by: s.by || 'No name given', at: s.at, type: it ? it.type : '', title: it ? hrTitle_(it) : 'Item no longer on the list',
        detail: it ? String(it.type === 'response' ? it.from : it.summary || '') : k, status: 'Moved to ' + FSM_ROSTER[s.fsm].name, owner: '' });
    });
  } catch (e) { Logger.log('hrActivity_ assign: ' + e); }
  // Marked on the Ovation review page instead of the Alerts card.
  if (mk === 'LV') { try {
    [[ovChecks_(), OV_CHECK_HEADERS, 'ovc:', 'ovcheck'], [ovReports_(), OV_REPORT_HEADERS, 'ovr:', 'ovreport']].forEach(function (src) {
      ovRows_(src[0], src[1]).forEach(function (r) {
        var st = String(r.status || 'New'), key = src[2] + r.id, u = Date.parse(String(r.updated_at || ''));
        if (st === 'New' || !u || u < a || (map[key] && map[key].status) || !r.json_file) return;
        var doc = JSON.parse(DriveApp.getFileById(String(r.json_file)).getBlob().getDataAsString());
        var at = Date.parse(String(doc.reviewed_at || ''));
        if (!at || at < a || at >= z) return;
        var it = gone(key) || { type: src[3], about: r.property };
        add({ key: key, by: String(doc.reviewed_by || '') || 'Ovation review page', at: new Date(at), type: src[3], title: hrTitle_(it), detail: String(it.summary || ''), status: st, owner: FSM_ROSTER[it.fsm] ? it.fsm : '' });
      });
    });
  } catch (e) { Logger.log('hrActivity_ ovation: ' + e); } }
  out.sort(function (x, y) { return x.at.getTime() - y.at.getTime(); });
  return out;
}
// Some handled items leave alList_ at once (Ovation, shop orders picked up, filled postings). Find their names at the source.
function hrLookup_() {
  var shop = null, ov = null, posts = null;
  return function (k) {
    try {
      if (k.indexOf('shop:') === 0) {
        if (!shop) {
          shop = {};
          var idx = null; try { idx = afIndex_(); } catch (e) {}
          var acc = alAccounts_();
          alRows_(SpreadsheetApp.openById(AL_SHOP_ID).getSheetByName('Orders')).forEach(function (r) {
            var w = alDate_(r['Date']);
            if (!w || !alFresh_(w, AL_DAYS + 15)) return;
            var ac = alAcct_(r['Primary Account'], '', acc, idx);
            shop['shop:' + Utilities.formatDate(w, AL_TZ, 'yyyyMMddHHmmss') + '|' + alStr_(r['Email']).toLowerCase()] = { type: 'shop', fsm: ac.fsm, region: ac.region || alStr_(r['Region']),
              about: (alStr_(r['Company']) || alStr_(r['Vendor Name'])) + (alStr_(r['Primary Account']) ? ' for ' + alStr_(r['Primary Account']) : ''), summary: alStr_(r['Items']) };
          });
        }
        return shop[k] || null;
      }
      if (/^ov[crf]:/.test(k)) {
        if (!ov) {
          ov = {};
          var props = ovPropIndex_();
          var fsm = function (p) { var x = props[String(p || '').trim().toLowerCase()]; return x && x.fsm ? alFsmKey_(x.fsm) : ''; };
          ovRows_(ovChecks_(), OV_CHECK_HEADERS).forEach(function (r) {
            ov['ovc:' + r.id] = { type: 'ovcheck', fsm: fsm(r.property), region: 'Las Vegas', about: String(r.property || ''), summary: 'Porter checklist, ' + String(r.porter || '') };
            ov['ovf:' + r.id] = { type: 'ovreported', fsm: fsm(r.property), region: 'Las Vegas', about: String(r.property || ''), summary: String(r.followups || r.followup_tags || '') };
          });
          ovRows_(ovReports_(), OV_REPORT_HEADERS).forEach(function (r) {
            ov['ovr:' + r.id] = { type: 'ovreport', fsm: fsm(r.property), region: 'Las Vegas', about: String(r.property || ''), summary: String(r.summary || r.category || '') };
          });
        }
        return ov[k] || null;
      }
      if (k.indexOf('post:') === 0) {
        if (!posts) {
          posts = {};
          alRows_(cwSS_().getSheetByName(TAB)).forEach(function (p) {
            posts['post:' + alStr_(p.id)] = { type: 'posting', fsm: alFsmKey_(p.fsm) || alFsmKey_(p.contact_name), region: alStr_(p.region), from: alStr_(p.title) || alStr_(p.id), internal: alStr_(p.account_name), summary: '' };
          });
        }
        return posts[k] || null;
      }
    } catch (e) { Logger.log('hrLookup_ ' + k + ': ' + e); }
    return null;
  };
}

// ------------------------------------------------------------ html -----
function hrInitials_(n) { return String(n).split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase(); }
function hrPill_(txt, bg, fg) {
  return '<span style="display:inline-block;background:' + bg + ';color:' + fg + ';' + HR_F + 'font-size:11px;font-weight:bold;padding:3px 9px;border-radius:10px;white-space:nowrap;">' + hrE_(txt) + '</span>';
}
// Red once it has waited more than a day on the daily list, or more than a week on the weekly one.
function hrAge_(d, max) { return d < 1 ? hrPill_('Today', '#E3F4F4', '#05686A') : hrPill_(hrN_(d, 'day'), d > max ? '#D22730' : '#FCF0CC', d > max ? '#FFFFFF' : '#5C4500'); }
// One card per person: colored band, initials, name, count on the right.
function hrCard_(key, name, sub, count, inner) {
  var c = HR_COLOR[key] || HR_COLOR_ELSE;
  return '<table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 22px;border:1px solid #E5E5E5;border-top:5px solid ' + c[0] + ';">' +
    '<tr><td bgcolor="' + c[1] + '" style="background:' + c[1] + ';padding:12px 16px;"><table border="0" cellpadding="0" cellspacing="0" width="100%"><tr>' +
    '<td width="40" height="40" align="center" valign="middle" bgcolor="' + c[0] + '" style="background:' + c[0] + ';border-radius:20px;' + HR_F + 'font-size:14px;font-weight:bold;color:' + (c === HR_COLOR_ELSE || key === 'angel' || key === 'robert' ? '#FFFFFF' : '#2D2A26') + ';">' + (name === HR_NOBODY ? '?' : hrE_(hrInitials_(name))) + '</td>' +
    '<td style="padding:0 12px;' + HR_F + 'font-size:17px;font-weight:bold;color:#2D2A26;line-height:1.3;">' + hrE_(name) + (sub ? '<br><span style="font-size:12px;font-weight:normal;color:#4A4A4C;">' + hrE_(sub) + '</span>' : '') + '</td>' +
    '<td align="right" style="' + HR_F + 'font-size:26px;font-weight:bold;color:#2D2A26;">' + count + '</td></tr></table></td></tr>' +
    '<tr><td style="padding:4px 16px 12px;">' + inner + '</td></tr></table>';
}
function hrTiles_(tiles) {
  return '<table border="0" cellpadding="0" cellspacing="0" style="margin:0 0 20px;"><tr>' + tiles.map(function (t) {
    return '<td style="padding:0 8px 0 0;" valign="top"><table border="0" cellpadding="0" cellspacing="0"><tr><td style="border:1px solid #E5E5E5;border-top:4px solid ' + t[2] + ';padding:8px 14px;' + HR_F + 'font-size:12px;color:#2D2A26;line-height:1.3;">' +
      '<span style="font-size:22px;font-weight:bold;">' + t[1] + '</span><br>' + hrE_(t[0]) + '</td></tr></table></td>';
  }).join('') + '</tr></table>';
}
function hrShell_(o) {
  return '<table bgcolor="#F5F5F5" border="0" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="padding:20px 8px;">' +
    '<table bgcolor="#FFFFFF" border="0" cellpadding="0" cellspacing="0" width="680" style="max-width:680px;width:100%;">' +
    '<tr><td style="padding:22px 24px 16px;"><img src="' + LOGO + '" height="38" alt="City Wide Facility Solutions" style="display:block;border:0;height:38px;width:auto;"></td></tr>' +
    '<tr><td bgcolor="' + o.color + '" style="background:' + o.color + ';padding:18px 24px;' + HR_F + 'color:#FFFFFF;"><span style="font-size:22px;font-weight:bold;line-height:1.3;">' + hrE_(o.title) + '</span><br><span style="font-size:13px;line-height:1.6;">' + hrE_(o.sub) + '</span></td></tr>' +
    '<tr><td style="padding:20px 24px 28px;"><p style="margin:0 0 18px;' + HR_F + 'font-size:14px;line-height:1.55;color:#2D2A26;">' + hrE_(o.lead) + '</p>' + o.body +
    '<table border="0" cellpadding="0" cellspacing="0"><tr><td bgcolor="#D22730" style="border-radius:5px;"><a href="' + CW_ALERTS_URL + '" style="display:inline-block;padding:12px 22px;' + HR_F + 'font-size:14px;font-weight:bold;color:#FFFFFF;text-decoration:none;">Open the Ops Hub</a></td></tr></table>' +
    '<p style="margin:22px 0 0;' + HR_F + 'font-size:11px;line-height:1.6;color:#636466;">' + hrE_(o.foot) + ' GoCityWide.com</p></td></tr></table></td></tr></table>';
}
function hrOpenEmail_(kind, mkName, slot, list, now) {
  var weekly = kind === 'weekly', n = hrCount_(list), by = hrGroup_(list, function (x) { return x.fsm; }), keys = hrFsmOrder_(Object.keys(by));
  var name = weekly ? 'Due This Week' : 'Due Today', stamp = hrFmt_(now, 'EEEE, MMMM d') + ', ' + slot.label.replace(/^\w+day /, '');
  var nameOf = function (k) { return k ? FSM_ROSTER[k].name : HR_NOBODY; };
  var cards = keys.map(function (k) {
    var last = '', oldest = by[k].reduce(function (a, x) { return Math.max(a, x.days); }, 0);
    var rows = by[k].map(function (x) {
      var h = x.bucket === last ? '' : '<tr><td colspan="2" style="padding:14px 0 5px;' + HR_F + 'font-size:12px;font-weight:bold;color:#636466;border-bottom:2px solid #E5E5E5;">' + hrE_(HR_LABEL[x.bucket]) + '</td></tr>';
      last = x.bucket;
      return h + '<tr><td style="padding:9px 10px 9px 0;border-bottom:1px solid #EEEEEE;' + HR_F + 'font-size:13px;line-height:1.5;color:#2D2A26;"><b>' + hrE_(hrCut_(x.title, 110)) + '</b>' +
        (x.detail ? '<br><span style="color:#4A4A4C;">' + hrE_(hrCut_(x.detail, 170)) + '</span>' : '') + '</td><td width="70" align="right" valign="top" style="padding:9px 0;border-bottom:1px solid #EEEEEE;">' + hrAge_(x.days, weekly ? 7 : 1) + '</td></tr>';
    }).join('');
    return hrCard_(k, nameOf(k), oldest ? 'Oldest has waited ' + hrN_(oldest, 'day') : 'All came in today', hrCount_(by[k]), '<table border="0" cellpadding="0" cellspacing="0" width="100%">' + rows + '</table>');
  }).join('');
  var lead = weekly ? (slot.id === 'fri16' ? 'What is still open on the weekly list before the weekend. Some of these may have a good reason to wait.' : 'The weekly list as the week starts. Some of these may have a good reason to wait.')
    : 'The daily list. The goal is zero by the end of the day. Marking an item on the hub takes it off this email.';
  var tiles = keys.map(function (k) { return [k ? FSM_ROSTER[k].name.split(' ')[0] : 'No FSM', hrCount_(by[k]), (HR_COLOR[k] || HR_COLOR_ELSE)[0]]; });
  var html = hrShell_({ title: name + ': ' + n + ' open', sub: mkName + ', ' + stamp, color: weekly ? '#2D2A26' : '#D22730', lead: lead, body: hrTiles_(tiles) + cards,
    foot: weekly ? 'Sent Monday and Friday from the "Due This Week" section of the Ops Hub.' : 'Sent from the "Due Today" section of the Ops Hub.' });
  var txt = [name + ', ' + mkName + ', ' + stamp + ': ' + n + ' open', ''];
  keys.forEach(function (k) { txt.push(nameOf(k) + ' (' + hrCount_(by[k]) + ')'); by[k].forEach(function (x) { txt.push('  - ' + HR_LABEL[x.bucket] + ': ' + x.title + (x.detail ? '. ' + hrCut_(x.detail, 170) : '') + ' [' + (x.days ? hrN_(x.days, 'day') : 'today') + ']'); }); txt.push(''); });
  txt.push('Ops Hub: ' + CW_ALERTS_URL);
  return { subject: name + ', ' + mkName + ': ' + n + ' open (' + hrFmt_(now, 'EEE MMM d') + ', ' + slot.label.replace(/^\w+day /, '') + ')', html: html, text: txt.join('\n') };
}
function hrActivityEmail_(mkName, slot, acts, open, since, now) {
  var openBy = hrGroup_(open || [], function (x) { return x.fsm; }), keyOf = {}, by = {}, order = [];
  // Every FSM in the market gets a section, so an empty one is visible.
  Object.keys(FSM_ROSTER).forEach(function (k) {
    keyOf[FSM_ROSTER[k].name] = k;
    if (/Facility Solutions Manager/i.test(FSM_ROSTER[k].title) && cwFsmMarket_(k) === 'LV') { by[FSM_ROSTER[k].name] = []; order.push(FSM_ROSTER[k].name); }
  });
  acts.forEach(function (x) { var f = alFsmKey_(x.by), n = f && FSM_ROSTER[f] ? FSM_ROSTER[f].name : x.by; if (!by[n]) { by[n] = []; order.push(n); } by[n].push(x); });
  order.sort(function (a, b) { return (keyOf[a] ? 0 : 1) - (keyOf[b] ? 0 : 1) || (a < b ? -1 : 1); });
  var sameDay = hrFmt_(since, 'yyyyMMdd') === hrFmt_(now, 'yyyyMMdd');
  var win = 'since ' + hrFmt_(since, sameDay ? 'h:mm a' : 'EEE h:mm a');
  var left = function (n) { return keyOf[n] ? hrCount_(openBy[keyOf[n]] || []) : 0; };
  var cards = order.map(function (n) {
    var rows = by[n].map(function (x) {
      var other = x.owner && FSM_ROSTER[x.owner].name !== n ? 'On ' + FSM_ROSTER[x.owner].name.split(' ')[0] + "'s list. " : '';
      return '<tr><td style="padding:10px 10px 10px 0;border-bottom:1px solid #EEEEEE;' + HR_F + 'font-size:13px;line-height:1.5;color:#2D2A26;"><b>' + hrE_(hrCut_(x.title, 110)) + '</b><br><span style="color:#4A4A4C;">' +
        hrE_((HR_KIND[x.type] || 'Alert') + ', ' + hrFmt_(x.at, sameDay ? 'h:mm a' : 'EEE h:mm a') + '. ' + other + hrCut_(x.detail, 130)) + '</span></td>' +
        '<td width="150" align="right" valign="top" style="padding:10px 0;border-bottom:1px solid #EEEEEE;"><span style="display:inline-block;background:#E3F4F4;color:#05686A;' + HR_F + 'font-size:12px;font-weight:bold;line-height:1.4;padding:4px 10px;border-radius:10px;text-align:center;">' + hrE_(x.status) + '</span></td></tr>';
    }).join('') || '<tr><td style="padding:12px 0 4px;' + HR_F + 'font-size:13px;color:#4A4A4C;">Nothing marked ' + hrE_(win) + '.</td></tr>';
    var l = left(n);
    return hrCard_(keyOf[n] || '', n, keyOf[n] && open ? (l ? l + ' still open in Due Today' : 'Due Today is at zero') : '', by[n].length, '<table border="0" cellpadding="0" cellspacing="0" width="100%">' + rows + '</table>');
  }).join('');
  var tiles = order.map(function (n) { return [keyOf[n] ? n.split(' ')[0] : n, by[n].length, (HR_COLOR[keyOf[n]] || HR_COLOR_ELSE)[0]]; });
  var html = hrShell_({ title: 'DOO Team Job Activity: ' + acts.length + ' marked', sub: mkName + ', ' + hrFmt_(now, 'EEEE, MMMM d') + ', ' + slot.label + ', ' + win, color: '#05686A',
    lead: 'What each person cleared from the hub and how they marked it. The big number is items marked.', body: hrTiles_(tiles) + cards,
    foot: 'Sent only to the Director of Operations. It shows what was marked on the hub. A box ticked straight on a Google Sheet may not carry a name or time.' });
  var txt = ['DOO Team Job Activity, ' + mkName + ', ' + win + ': ' + acts.length + ' marked', ''];
  order.forEach(function (n) { txt.push(n + ' (' + by[n].length + ' marked' + (open ? ', ' + left(n) + ' still due today' : '') + ')'); by[n].forEach(function (x) { txt.push('  - ' + hrFmt_(x.at, 'EEE h:mm a') + ' ' + x.title + ': ' + x.status); }); txt.push(''); });
  return { subject: 'DOO Team Job Activity, ' + mkName + ': ' + acts.length + ' marked (' + hrFmt_(now, 'EEE MMM d') + ', ' + slot.label + ')', html: html, text: txt.join('\n') };
}

// ------------------------------------------------------------ sending -----
function hrSendSlot_(slot, opts) {
  opts = opts || {};
  var test = !!opts.test, now = new Date(), out = [], props = PropertiesService.getScriptProperties();
  var items = alList_({}).items || [];
  function send(to, m) {
    cwSend_({ to: test ? CW_TEST_TO : to, name: CW_DIGEST_SENDER, subject: (test ? '[TEST] ' : '') + m.subject, htmlBody: m.html, body: m.text });
  }
  var nnv = hrCfg_('hr_nnv_slots').split(/[,\s]+/).indexOf(slot.id) >= 0;
  CW_DIGEST_MARKETS.forEach(function (m) {
    if (m.key === 'NNV' && !nnv) return;
    try {
      var list = hrOpen_(items, slot.kind, m.key, now);
      if (!list.length) { out.push(m.key + ' nothing open'); return; }
      send(cwDigestCfg_(m.cfg), hrOpenEmail_(slot.kind, m.name, slot, list, now));
      out.push(m.key + ' ' + slot.kind + ' ' + hrCount_(list));
    } catch (e) { out.push(m.key + ' ' + slot.kind + ' FAILED ' + e); }
  });
  if (slot.kind === 'daily') {
    try {
      var until = new Date(Math.floor(now.getTime() / 60000) * 60000);
      var last = Number(props.getProperty('HR_ACT_LAST')) || 0;
      var since = new Date(last && until.getTime() - last < 3 * 864e5 ? last : until.getTime() - (slot.id === 'day17' ? 7 : 17) * 36e5);
      var acts = hrActivity_(items, 'LV', since, until), wd = Number(hrFmt_(now, 'u')) < 6;
      if (acts.length || wd || test) { send(hrCfg_('hr_activity_to'), hrActivityEmail_('Las Vegas', slot, acts, hrOpen_(items, 'daily', 'LV', now), since, now)); out.push('activity ' + acts.length); }
      if (!test) props.setProperty('HR_ACT_LAST', String(until.getTime()));
    } catch (e) { out.push('activity FAILED ' + e); }
  }
  var s = slot.id + ': ' + out.join(', ');
  if (!test) props.setProperty('HR_LAST_RESULT', hrFmt_(now, 'yyyy-MM-dd HH:mm') + ' ' + s);
  Logger.log(s);
  return s;
}
// Which slot is due right now. fromTrigger = a time trigger called; otherwise hub traffic, the 35-minute backup.
// Marks the slot before anything is sent so it can never go out twice.
function hrDue_(fromTrigger, now, props) {
  var ymd = hrFmt_(now, 'yyyyMMdd'), dow = hrFmt_(now, 'u'), mins = Number(hrFmt_(now, 'H')) * 60 + Number(hrFmt_(now, 'm')), due = [];
  HR_SLOTS.forEach(function (s) {
    var late = mins - s.hour * 60;
    if ((s.dow && s.dow !== dow) || late < (fromTrigger ? 0 : 35) || props.getProperty('HR_SENT_' + s.id) === ymd) return;
    props.setProperty('HR_SENT_' + s.id, ymd);
    due.push({ slot: s, skip: late > 180 });
  });
  return due;
}
function hrTick_(fromTrigger) {
  var due = [], lock = LockService.getScriptLock();
  if (!lock.tryLock(fromTrigger ? 30000 : 0)) return 'busy';
  try { due = hrDue_(fromTrigger, new Date(), PropertiesService.getScriptProperties()); } finally { lock.releaseLock(); }
  return due.map(function (d) {
    var r = d.skip ? d.slot.id + ' skipped, over 3 hours late' : hrSendSlot_(d.slot);
    if (d.slot.id === 'day10') { try { r += ' | ' + cwDigestHousekeeping_(); } catch (e) { r += ' | housekeeping FAILED ' + e; } }
    return r;
  }).join(' | ') || 'nothing due';
}

// ------------------------------------------------------------ editor helpers -----
// Run once after deploy. Adds the settings rows, replaces the old cwDigestTick trigger with one per slot,
// and marks any slot already past today as done so nothing goes out late on install day.
function hrInstall() {
  var sh = cwSS_().getSheetByName('SendConfig'), have = {}, out = [];
  sh.getDataRange().getValues().forEach(function (r) { have[String(r[0]).trim()] = 1; });
  Object.keys(HR_DEFAULT).forEach(function (k) { if (!have[k]) { sh.appendRow([k, HR_DEFAULT[k]]); out.push('added ' + k); } });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'cwDigestTick') { ScriptApp.deleteTrigger(t); out.push('removed old tick'); } });
  HR_SLOTS.forEach(function (s) {
    var b = ScriptApp.newTrigger('cwDigestTick').timeBased().atHour(s.hour).nearMinute(15);
    if (s.dow) b = b.onWeekDay(s.dow === '1' ? ScriptApp.WeekDay.MONDAY : ScriptApp.WeekDay.FRIDAY); else b = b.everyDays(1);
    b.inTimezone(HR_TZ).create(); out.push('trigger ' + s.id);
  });
  var now = new Date(), props = PropertiesService.getScriptProperties(), mins = Number(hrFmt_(now, 'H')) * 60 + Number(hrFmt_(now, 'm'));
  HR_SLOTS.forEach(function (s) { if ((!s.dow || s.dow === hrFmt_(now, 'u')) && mins >= s.hour * 60) { props.setProperty('HR_SENT_' + s.id, hrFmt_(now, 'yyyyMMdd')); out.push(s.id + ' marked done for today'); } });
  out.push('total triggers ' + ScriptApp.getProjectTriggers().length);
  Logger.log(out.join(' | ')); return out.join(' | ');
}
// A Team Job Activity email for a past window, from the marks on file now. Times are Pacific, "yyyy-MM-dd'T'HH:mm:ss".
// It cannot say what was still open back then, so that line is left off. Marks nothing. to defaults to CW_TEST_TO.
function hrActivitySample(from, until, to) {
  var a = hrTime_(from), z = hrTime_(until), slot = { label: hrFmt_(z, 'h a') };
  var acts = hrActivity_(alList_({}).items || [], 'LV', a, z), m = hrActivityEmail_('Las Vegas', slot, acts, null, a, z);
  cwSend_({ to: to || CW_TEST_TO, name: CW_DIGEST_SENDER, subject: '[TEST] ' + m.subject, htmlBody: m.html, body: m.text });
  Logger.log(m.subject + '\n' + m.text);
  return acts.length;
}
function hrPreview(ids) {
  var want = ids && ids.length ? ids : ['day10', 'fri16'];
  return HR_SLOTS.filter(function (s) { return want.indexOf(s.id) >= 0; }).map(function (s) { return hrSendSlot_(s, { test: true }); }).join(' | ');
}
