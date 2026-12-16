// ============================================================
// Alerts.gs - Ops Hub alerts (Sep 11 2026)
// One list of the things that used to sit in the service inboxes:
//   vendor responses   -> Responses tab of the CW Solicitations book
//   supply orders      -> Supply Orders tab of the CW Supply and Inventory book (supSS_)
//   shop orders        -> Orders tab of the CW Vendor Shop Catalog book
// Grouped by FSM. Responses carry the posting's fsm. Supply and shop orders
// are matched by building / account name against the Account Directory
// (actAccountRows_), which holds an fsm per account. No match = "unmatched".
// Check-offs are shared: one row per item on the Alert Status tab of the
// CW Solicitations book. Nothing is ever deleted from any source tab.
// POST {kind:'alerts_list', passcode}                       -> {ok, items, roster, statuses}
// POST {kind:'alerts_set',  passcode, keys:[..], status, by} -> {ok, saved:[..]}
//   status '' (or 'Open') reopens an item.
// Sep 15 2026: night manager escalations (fsm_action_needed = Yes on the CW Night
// Inspections sheet, NightInspection.gs) join the list as type 'night'.
// Sep 18 2026: postings and responses carry 'internal', the account_name from the
// Solicitations row. The hub shows it beside the vendor-facing title so an FSM
// knows which account they are looking at. doGet deletes account_name from the
// public feed, so this field must never be echoed to anything vendor facing.
// Sep 22 2026: filling a posting now CLOSES its replies on the Alert Status tab
// (status AL_FILL_CLOSE, summary 'filled post:<id>') instead of only hiding them
// while Filled stays checked. Brett's SVN posting showed why: it was marked filled
// Sep 17, the Filled box was unchecked on the sheet Sep 21, and all ten replies came
// back. Now a reopened posting keeps its old replies closed and shows as open again
// (it IS back on the vendor board). Postings filled outside the hub (the sheet, the
// Admin Desk records page) get their replies closed on the next list build. Undo on
// the posting in the hub reopens exactly the replies its fill closed.
// Sep 23 2026: supply reports and shop orders match first against the Account FSM tab
// (the CRM export uploaded on the Admin Hub, AccountFsm.gs), with a token matcher that
// weights rare words, then fall back to the Account Directory and postings as before.
// Anyone can reassign an alert on the hub (alerts_assign, Alert Assign tab); replies
// follow their posting. Kinds alerts_acct_list / alerts_acct_import / alerts_acct_set /
// alerts_assign are served from AccountFsm.gs.
// Oct 23 2026: Ovation Hub items (Ovation.gs ovAlertItems_): every New porter checklist (type
// ovcheck, key ovc:<id>, one button Approved) and every New report or porter emergency /
// maintenance request (type ovreport, key ovr:<id>, Reviewed / Scheduled / Done). A check-off
// here writes the status onto the CW Ovation Hub book through ovAlertSet_; marking on
// review.html drops the item from this list. Open items ride the daily digests until marked.
// Nov 2 2026: type ovreported (key ovf:<checklist id>) = the "Things to report to the property" section of a
// porter checklist, its own alert so the FSM sees what was reported; Property notified / Resolved.
// ============================================================
var AL_TAB = 'Alert Status';
var AL_HEAD = ['alert_key', 'type', 'status', 'handled_by', 'handled_at', 'summary'];
var AL_DAYS = 45;          // items older than this drop off the list
var AL_DONE_DAYS = 7;      // handled items stay visible (collapsed) this long
var AL_FSM_GONE = { allison: true };  // FSMs who have left: their alerts follow the CRM owner
var AL_FSM_LOOKUP = { night: 1, ovcheck: 1, ovreport: 1, ovreported: 1, workreq: 1 };  // types whose 'about' is a building
var AL_SHOP_ID = '1p0CJVr6UJnYTBvAF3-VPBA_6uBHG9BLlByryXLwlOTw';
var AL_TZ = 'America/Los_Angeles';
var AL_STATUS = {
  response: ['Responded to', 'Not a fit'],
  supply: ['Ordered', 'Sent to client', 'Not needed'],
  shop: ['Processed', 'Picked up'],
  posting: ['Mark filled'],
  night: ['Handled'],
  // Sep 24 2026: Jotform feeds (JotformFeeds.gs) whose Feeds row carries an alert value
  workreq: ['Scheduled', 'Dispatched', 'Done', 'Not ours'],
  workdone: ['Reviewed'],
  review: ['Reviewed'],
  ticket: [],   // Oct 15 2026: work ticket billing queue summary (WorkTicketsHub.gs); check-off happens on work-tickets.html
  // Oct 23 2026: Ovation Hub (Ovation.gs ovAlertItems_). A porter checklist waiting for the FSM's
  // approval, and a report (Ovation staff, or a porter emergency / maintenance request). Marking
  // here writes the status onto the CW Ovation Hub book, so review.html agrees.
  ovcheck: ['Approved'],
  ovreport: ['Reviewed', 'Scheduled', 'Done'],
  // Nov 2 2026: the "Things to report to the property" section of an Ovation porter checklist (key ovf:<id>).
  // The FSM tells the property, then marks it. Mirrored to the CW Ovation Hub book by ovAlertSet_.
  ovreported: ['Property notified', 'Resolved'],
  // Dec 3 2026: vendor ledger change requests (LedgerRequests.gs lcrAlertItems_, key lcr:<id>). The vendor files it from the
  // button on the monthly ledger letter. Assigned to the FSM the vendor picked, or Robert when none was picked.
  ledger: ['Resolved', 'Sent to accounting', 'No change needed']
};
var AL_JF_TYPES = { workreq: 1, workdone: 1, review: 1 };
var AL_FILL_CLOSE = 'Posting filled';   // reply status written when its posting is filled

function alDispatch(d) {
  if (String(d.passcode || '') !== PASSCODE) return _json({ ok: false, error: 'Wrong passcode.' });
  var kind = String(d.kind || '');
  try {
    if (kind === 'alerts_list') return _json(alList_(d));
    if (kind === 'alerts_set') return _json(alSet_(d));
    if (kind === 'alerts_assign') return _json(afAssign_(d));
    if (kind === 'alerts_acct_list') return _json(afList_(d));
    if (kind === 'alerts_acct_import') return _json(afImport_(d));
    if (kind === 'alerts_acct_set') return _json(afSet_(d));
  } catch (e) {
    return _json({ ok: false, error: String(e && e.message || e) });
  }
  return _json({ ok: false, error: 'Unknown alerts kind ' + kind });
}

// ------------------------------------------------------------ plumbing -----
function alStr_(v) { return (v === null || v === undefined) ? '' : String(v).trim(); }
function alNorm_(s) {
  return alStr_(s).toLowerCase().replace(/&/g, 'and')
    .replace(/\b(llc|inc|corp|ltd|co|the)\b\.?/g, '').replace(/[^a-z0-9]+/g, '');
}
function alDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  var s = alStr_(v);
  if (!s) return null;
  var d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
function alIso_(d) { return d ? Utilities.formatDate(d, AL_TZ, "yyyy-MM-dd'T'HH:mm:ss") : ''; }
function alNice_(d) { return d ? Utilities.formatDate(d, AL_TZ, 'MMM d, h:mm a') : ''; }
function alFresh_(d, days) {
  if (!d) return true; // no date: keep it rather than lose it
  return (Date.now() - d.getTime()) <= days * 86400000;
}
function alRows_(sh) {
  var last = sh.getLastRow(), lastC = sh.getLastColumn();
  if (last < 2 || lastC < 1) return [];
  var vals = sh.getRange(1, 1, last, lastC).getValues();
  var head = vals[0].map(alStr_);
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var o = { _row: i + 1 }, any = false;
    for (var c = 0; c < head.length; c++) {
      if (!head[c]) continue;
      var v = vals[i][c];
      if (v !== '' && v !== null && v !== undefined) any = true;
      o[head[c]] = v;
    }
    if (any) out.push(o);
  }
  return out;
}
function alSheet_() {
  var ss = cwSS_(AL_TAB);   // CW Hub Alerts workbook (Books.gs)
  var sh = ss.getSheetByName(AL_TAB);
  if (!sh) {
    sh = ss.insertSheet(AL_TAB);
    sh.getRange(1, 1, 1, AL_HEAD.length).setValues([AL_HEAD])
      .setFontWeight('bold').setBackground('#2D2A26').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  }
  return sh;
}
function alStatusMap_(sh) {
  var map = {};
  alRows_(sh).forEach(function (r) {
    var k = alStr_(r.alert_key);
    if (!k) return;
    map[k] = { row: r._row, status: alStr_(r.status), by: alStr_(r.handled_by), at: alDate_(r.handled_at), summary: alStr_(r.summary) };
  });
  return map;
}

// ------------------------------------------------------------ FSM lookup -----
function alRoster_() {
  var out = [];
  Object.keys(FSM_ROSTER).forEach(function (k) {
    var f = FSM_ROSTER[k];
    out.push({ key: k, name: f.name, title: f.title, region: f.region });
  });
  return out;
}
function alFsmKey_(v) {
  var s = alStr_(v);
  if (!s) return '';
  if (FSM_ROSTER[s.toLowerCase()]) return s.toLowerCase();
  var n = s.toLowerCase();
  var keys = Object.keys(FSM_ROSTER);
  for (var i = 0; i < keys.length; i++) {
    var name = String(FSM_ROSTER[keys[i]].name || '').toLowerCase();
    if (name === n) return keys[i];
  }
  var first = n.split(/\s+/)[0];
  for (var j = 0; j < keys.length; j++) {
    var nm = String(FSM_ROSTER[keys[j]].name || '').toLowerCase();
    if (nm.split(/\s+/)[0] === first) return keys[j];
  }
  return '';
}
function alAccounts_() {
  var list = [];
  try {
    actAccountRows_(actSS_()).forEach(function (a) {
      if (a.hide === true || String(a.hide).toUpperCase() === 'TRUE') return;
      var names = [alStr_(a.name)].concat(alStr_(a.former_names).split(/[;,|]/));
      names = names.map(alNorm_).filter(function (x) { return x.length >= 4; });
      if (!names.length) return;
      list.push({ name: alStr_(a.name), norms: names, fsm: alFsmKey_(a.fsm), region: alStr_(a.region) });
    });
  } catch (e) { /* Account Directory unavailable: everything lands unmatched */ }
  // Postings are a second source: account_name -> the posting FSM, and the posting id
  // itself (vendors sometimes type the posting id into the account box).
  try {
    alRows_(cwSS_().getSheetByName(TAB)).forEach(function (p) {
      var fsm = alFsmKey_(p.fsm) || alFsmKey_(p.contact_name);
      if (!fsm) return;
      var norms = [alNorm_(p.account_name), alNorm_(p.id)].filter(function (x) { return x.length >= 4; });
      if (!norms.length) return;
      list.push({ name: alStr_(p.account_name) || alStr_(p.id), norms: norms, fsm: fsm, region: alStr_(p.region) });
    });
  } catch (e) {}
  return list;
}
function alMatch_(text, region, accounts) {
  var t = alNorm_(text);
  if (!t || t.length < 4) return null;
  var best = null, bestScore = 0;
  for (var i = 0; i < accounts.length; i++) {
    var a = accounts[i];
    for (var j = 0; j < a.norms.length; j++) {
      var n = a.norms[j], score = 0;
      if (n === t) score = 3;
      else if (t.indexOf(n) >= 0 || n.indexOf(t) >= 0) score = 2;
      if (!score) continue;
      if (region && a.region && alStr_(a.region).toLowerCase() === alStr_(region).toLowerCase()) score += 0.5;
      if (score > bestScore) { bestScore = score; best = a; }
    }
  }
  return best;
}

// ------------------------------------------------------------ sources -----
// Open postings (Filled unchecked). Marking one filled checks Filled on the
// Solicitations row, which is what takes it off the vendor board.
function alPostings_(statusMap) {
  var items = [];
  var ss = cwSS_();
  var sh = ss.getSheetByName(TAB);
  if (!sh) return items;
  alRows_(sh).forEach(function (p) {
    var id = alStr_(p.id);
    if (!id) return;
    var filled = p.filled === true || String(p.filled).toUpperCase() === 'TRUE';
    var key = 'post:' + id;
    var st = statusMap[key];
    if (filled && !(st && st.status)) return; // filled from the sheet: not an alert
    // Marked filled in the hub, but Filled is unchecked on the sheet now, so it is live on
    // the vendor board again. Show it as open so the hub matches the board.
    var reopened = !filled && !!(st && st.status && st.status !== 'Open');
    var when = alDate_(p.posted);
    var n = Number(p.responses) || 0;
    var dlD = alDate_(p.deadline);
    var dl = dlD ? Utilities.formatDate(dlD, AL_TZ, 'MMM d') : alStr_(p.deadline);
    items.push({
      key: key, type: 'posting',
      fsm: alFsmKey_(p.fsm) || alFsmKey_(p.contact_name),
      region: alStr_(p.region),
      when: alIso_(when), when_nice: alNice_(when),
      from: alStr_(p.title) || id,
      about: '',
      // TJ, Sep 18 2026: the title is the vendor-facing one, so an FSM cannot tell
      // which of their accounts it is. account_name is the internal name and is
      // stripped from the public feed in doGet, so it is safe here and only here.
      internal: alStr_(p.account_name),
      summary: (reopened ? 'Back on the vendor board. Filled was unchecked after it was marked filled. ' : 'Open on the vendor board. ') + (n === 1 ? '1 reply so far.' : n + ' replies so far.') + (dl ? ' Deadline ' + dl + '.' : ''),
      email: '', phone: '',
      link: 'responses.html#' + id,
      ref: id,
      reopened: reopened
    });
  });
  return items;
}
function alPostingFilled_(id, flag) {
  var sh = cwSS_().getSheetByName(TAB);
  if (!sh) return false;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(alStr_);
  var cId = head.indexOf('id') + 1, cFilled = head.indexOf('filled') + 1;
  if (!cId || !cFilled) return false;
  var ids = sh.getRange(1, cId, sh.getLastRow(), 1).getValues();
  for (var i = 1; i < ids.length; i++) {
    if (alStr_(ids[i][0]) === id) { sh.getRange(i + 1, cFilled).setValue(!!flag); return true; }
  }
  return false;
}
function alResponses_(statusMap, toClose) {
  var ss = cwSS_();
  var posts = {};
  alRows_(ss.getSheetByName(TAB)).forEach(function (p) {
    var id = alStr_(p.id);
    if (id) posts[id] = p;
  });
  var items = [];
  var sh = ss.getSheetByName(RESP_TAB);
  if (!sh) return items;
  alRows_(sh).forEach(function (r) {
    var rid = alStr_(r.response_id);
    if (!rid) return;
    var when = alDate_(r.received);
    if (!alFresh_(when, AL_DAYS)) return;
    var p = posts[alStr_(r.posting_id)] || {};
    var mode = alStr_(r.mode).toLowerCase();
    var amt = alStr_(r.quote_amount);
    var summary = mode === 'quote' && amt
      ? 'Quoted ' + (/^\$/.test(amt) ? amt : '$' + amt) + (alStr_(r.quote_basis) ? ' ' + alStr_(r.quote_basis) : '')
      : 'Interested';
    var filled = p.filled === true || String(p.filled).toUpperCase() === 'TRUE';
    if (filled) {
      // posting is filled: its replies leave the list with it, and any still open are
      // queued so alList_ closes them for good (in case the posting is ever reopened)
      var rst = statusMap['resp:' + rid];
      if (toClose && !(rst && rst.status)) toClose.push({ key: 'resp:' + rid, pid: alStr_(r.posting_id) });
      return;
    }
    items.push({
      key: 'resp:' + rid, type: 'response',
      pid: alStr_(r.posting_id),
      fsm: alFsmKey_(p.fsm) || alFsmKey_(p.contact_name),
      region: alStr_(r.region) || alStr_(p.region),
      when: alIso_(when), when_nice: alNice_(when),
      from: alStr_(r.company) + (alStr_(r.contact_name) ? ' (' + alStr_(r.contact_name) + ')' : ''),
      about: alStr_(r.posting_title) || alStr_(p.title) || alStr_(r.posting_id),
      internal: alStr_(p.account_name),
      summary: summary,
      email: alStr_(r.email), phone: alStr_(r.phone),
      link: alStr_(r.pdf_url) || ('responses.html#' + alStr_(r.posting_id)),
      ref: rid
    });
  });
  return items;
}
// CRM account match first, then the old directory/postings match. Returns the fields
// every supply or shop item carries about its account.
function alAcct_(text, region, accounts, idx) {
  var m = null;
  try { m = afMatch_(text, region, idx); } catch (e) { m = null; }
  if (m && m.acct) return { fsm: m.acct.fsm, name: m.acct.name, id: m.acct.id, region: m.acct.region, how: m.how, cands: [] };
  if (m && m.cands && m.cands.length) return { fsm: '', name: '', id: '', region: '', how: 'unsure', cands: m.cands };
  var a = alMatch_(text, region, accounts);
  // The old matcher accepts any 4-letter name inside the text ("All accounts" -> ACCO).
  // Keep its result only when a whole name, or most of one, lines up.
  var t = alNorm_(text);
  if (a && !a.norms.some(function (n) { return n === t || (n.length >= 6 && t.indexOf(n) >= 0) || (t.length >= 5 && n.indexOf(t) >= 0); })) a = null;
  if (a) return { fsm: a.fsm, name: a.name, id: '', region: a.region, how: 'directory', cands: [] };
  return { fsm: '', name: '', id: '', region: '', how: '', cands: [] };
}
function alSupply_(accounts, idx) {
  var items = [];
  var ss;
  try { ss = supSS_(); } catch (e) { return items; }
  var sh = ss.getSheetByName(SUP_TAB);
  if (!sh) return items;
  alRows_(sh).forEach(function (r) {
    var id = alStr_(r.order_id);
    if (!id) return;
    var when = alDate_(r.received);
    if (!alFresh_(when, AL_DAYS)) return;
    var names = [];
    try { (JSON.parse(alStr_(r.items) || '[]') || []).forEach(function (it) { names.push((it.qty ? it.qty + ' x ' : '') + alStr_(it.name)); }); } catch (e) {}
    var acct = alAcct_(r.building, r.region, accounts, idx);
    items.push({
      key: 'sup:' + id, type: 'supply',
      fsm: acct.fsm,
      region: alStr_(r.region),
      when: alIso_(when), when_nice: alNice_(when),
      from: alStr_(r.requester),
      about: alStr_(r.building) + (acct.name && alNorm_(acct.name) !== alNorm_(r.building) ? ' (matched to ' + acct.name + ')' : ''),
      typed: alStr_(r.building), acct_id: acct.id, acct_name: acct.name, match: acct.how, cands: acct.cands,
      summary: (names.length ? names.join(', ') : alStr_(r.item_count) + ' items') + (alStr_(r.comments) ? ' - ' + alStr_(r.comments) : ''),
      email: alStr_(r.email), phone: alStr_(r.phone),
      link: ss.getUrl(),
      ref: id
    });
  });
  return items;
}
function alShop_(accounts, idx) {
  var items = [];
  var ss, sh;
  try { ss = SpreadsheetApp.openById(AL_SHOP_ID); sh = ss.getSheetByName('Orders'); } catch (e) { return items; }
  if (!sh) return items;
  var rows = alRows_(sh);
  rows.forEach(function (r) {
    var when = alDate_(r['Date']);
    var email = alStr_(r['Email']).toLowerCase();
    if (!when && !email) return;
    if (!alFresh_(when, AL_DAYS)) return;
    if (r['Picked Up'] === true || String(r['Picked Up']).toUpperCase() === 'TRUE') return; // already closed on the sheet
    var key = 'shop:' + (when ? Utilities.formatDate(when, AL_TZ, 'yyyyMMddHHmmss') : 'nodate') + '|' + email;
    var acct = alAcct_(r['Primary Account'], '', accounts, idx);
    var total = r['Total'];
    var totalStr = (typeof total === 'number') ? '$' + total.toFixed(2) : alStr_(total);
    var placed = r['Order Placed'] === true || String(r['Order Placed']).toUpperCase() === 'TRUE';
    items.push({
      key: key, type: 'shop',
      fsm: acct.fsm,
      region: acct.region || alStr_(r['Region']),   // Oct 2 2026: shop checkout now records the market (ShopOrders.gs)
      when: alIso_(when), when_nice: alNice_(when),
      from: alStr_(r['Vendor Name']) + (alStr_(r['Company']) ? ' (' + alStr_(r['Company']) + ')' : ''),
      about: (alStr_(r['Primary Account']) || 'No account given') + (acct.name && alNorm_(acct.name) !== alNorm_(r['Primary Account']) ? ' (matched to ' + acct.name + ')' : ''),
      typed: alStr_(r['Primary Account']), acct_id: acct.id, acct_name: acct.name, match: acct.how, cands: acct.cands,
      summary: alStr_(r['Items']) + (totalStr ? ' - ' + totalStr : '') + (placed ? ' - order placed with supplier' : '') + (alStr_(r['Notes']) ? ' - ' + alStr_(r['Notes']) : ''),
      email: email, phone: '',
      link: ss.getUrl(),
      ref: key, _row: r._row
    });
  });
  try { alShopRoute_(items, rows, accounts, idx); } catch (e) { /* routing is a bonus: unrouted orders still list */ }
  return items;
}

// Dec 16 2026 (Robert): shop orders that name no single account. The shop now asks
// "One building / Several of my buildings / Not on an account yet".
//   "Not on an account yet"            -> Angel (new vendor, no building).
//   "Several buildings: a, b, c"       -> the FSM who owns most of the buildings listed.
//   anything else that matched nothing -> the FSM this vendor's past orders went to
//     (whole Orders tab, not just the 45-day window), so "All different accounts"
//     orders typed before this change also land with someone.
// A hub reassignment still wins (alList_ applies the Alert Assign map afterwards).
// Run from the editor to see where open shop orders route (read only).
function alShopRouteTest() {
  var idx = null; try { idx = afIndex_(); } catch (e) {}
  alShop_(alAccounts_(), idx).forEach(function (it) { Logger.log([it.when_nice, it.from, it.typed, '->', it.fsm || 'NOBODY', it.about].join(' | ')); });
}
function alShopRoute_(items, rows, accounts, idx) {
  function top(t) { var best = '', n = 0; Object.keys(t || {}).forEach(function (k) { if (t[k] > n) { n = t[k]; best = k; } }); return best; }
  function key(f) { return alFsmKey_(f) || alStr_(f).toLowerCase(); }
  // Past orders count by email AND by company: one vendor can order from several emails.
  var hist = {}, byCo = {}, seen = {};
  function bump(t, k, f) { if (!k) return; t[k] = t[k] || {}; t[k][f] = (t[k][f] || 0) + 1; }
  (rows || []).forEach(function (r) {
    var email = alStr_(r['Email']).toLowerCase(), co = alNorm_(r['Company']), typed = alStr_(r['Primary Account']);
    if (!typed || seen[email + '|' + co + '|' + typed]) return;
    seen[email + '|' + co + '|' + typed] = 1;
    var a = alAcct_(typed, '', accounts, idx), f = a.fsm ? key(a.fsm) : '';
    if (!f || !FSM_ROSTER[f] || AL_FSM_GONE[f]) return;
    bump(hist, email, f); bump(byCo, co, f);
  });
  items.forEach(function (it) {
    if (it.fsm) return;
    var t = alStr_(it.typed);
    if (/^not on an account yet/i.test(t)) { it.fsm = 'angel'; it.about += ' (new vendor, routed to Angel)'; return; }
    var tally = {}, m = /^several buildings?\s*:\s*([\s\S]*)$/i.exec(t);
    if (m) m[1].split(/\s*(?:,|;|\/|\n|\band\b|&|\+)\s*/i).forEach(function (p) {
      if (alStr_(p).length < 3) return;
      var a = alAcct_(p, it.region, accounts, idx), f = a.fsm ? key(a.fsm) : '';
      if (f && FSM_ROSTER[f] && !AL_FSM_GONE[f]) tally[f] = (tally[f] || 0) + 1;
    });
    var f = top(tally), why = 'most of the buildings listed';
    if (!f) {
      why = "this vendor's past orders";
      f = top(hist[it.email]);
      var co = alNorm_(alStr_(it.from).replace(/^[^(]*\(|\)\s*$/g, ''));
      if (!f && co) f = top(byCo[co]);
      if (!f && co.length >= 8) Object.keys(byCo).some(function (k) { if (k.length >= 8 && (k.indexOf(co) === 0 || co.indexOf(k) === 0)) { f = top(byCo[k]); return !!f; } return false; });
    }
    if (f) { it.fsm = f; it.about += ' (routed by ' + why + ')'; }
  });
  return items;
}


// Night manager escalations. One item per recap where the night manager said
// the FSM has to act in the morning. The row's fsm column names the FSM.
// Nov 22 2026: a recap also raises an alert on its own when it is flagged (NI_ATTN in
// NightInspection.gs: low score, a problem still open, a complaint, a standard not met,
// an FSM question that came back No, crew out of uniform). Only recaps filed from
// AL_NI_AUTO_FROM on, so the change did not put 45 days of old recaps on every FSM's list.
// Marking one Handled here or on night-inspections.html writes the same Alert Status row.
// Dec 3 2026 (Robert Krause, approved by TJ): action items only. The rule is niAttn_ in
// NightInspection.gs: the night manager asked for the FSM, listed supplies or uniforms, saw a
// crew out of uniform, or met a crew member with no background check. A low score, a problem
// still open and an FSM question that came back No no longer raise an alert on their own.
// The summary leads with what is needed, so the list reads as a to-do list.
var AL_NI_AUTO_FROM = new Date('2026-11-22T00:00:00-08:00').getTime();
var AL_NI_WORDS = { complaint: 'client complaint', standards_failed: 'standard not met', uniform: 'crew out of uniform' };
function alNiLine_(v, n) { return alStr_(v).split('\n').map(function (x) { return x.trim(); }).filter(String).join(', ').slice(0, n || 200); }
function alNight_() {
  var items = [];
  if (typeof niSS_ !== 'function' || typeof niTab_ !== 'function') return items;
  var sh;
  try { sh = niTab_(niSS_()); } catch (e) { return items; }
  alRows_(sh).forEach(function (r) {
    var id = alStr_(r.inspection_id);
    if (!id) return;
    var when = alDate_(r.submitted_at);
    var asked = alStr_(r.fsm_action_needed) === 'Yes';
    var ms = when ? when.getTime() : 0;
    var auto = typeof niAttn_ === 'function' && niAttn_(r, ms) && !!when && ms >= AL_NI_AUTO_FROM;
    if (!asked && !auto) return;
    if (!alFresh_(when, AL_DAYS)) return;
    var acts = typeof niActions_ === 'function' ? niActions_(r, ms) : [];
    var bits = [];
    if (asked) bits.push('FSM follow up: ' + (alStr_(r.fsm_action_note) || 'requested'));
    if (acts.indexOf('supplies') >= 0 || acts.indexOf('uniform_order') >= 0) {
      if (alStr_(r.building_supplies)) bits.push('Building needs: ' + alNiLine_(r.building_supplies));
      if (alStr_(r.vendor_supplies)) bits.push('Crew needs: ' + alNiLine_(r.vendor_supplies));
    }
    if (acts.indexOf('uniform') >= 0) bits.push('Crew out of uniform' + (alStr_(r.crew_uniform_note) ? ': ' + alStr_(r.crew_uniform_note).slice(0, 120) : ''));
    if (acts.indexOf('crew_unverified') >= 0) bits.push('Background check needed: ' + alNiLine_(r.crew_unverified));
    var words = alStr_(r.flags).split(',').map(function (f) { return AL_NI_WORDS[f.trim()] && f.trim() !== 'uniform' ? AL_NI_WORDS[f.trim()] : ''; }).filter(String);
    if (words.length) bits.push(words.join(', '));
    if (alStr_(r.score)) bits.push('score ' + alStr_(r.score));
    items.push({
      key: 'ni:' + id, type: 'night',
      fsm: alFsmKey_(r.fsm),
      region: alStr_(r.market),
      when: alIso_(when), when_nice: alNice_(when),
      from: alStr_(r.nm_name),
      about: alStr_(r.account_name),
      summary: bits.join(' - '),
      email: alStr_(r.nm_email), phone: '',
      link: alStr_(r.pdf_url) || 'night-inspections.html',
      ref: id
    });
  });
  return items;
}

// ------------------------------------------------------------ handlers -----
function alList_(d) {
  var sh = alSheet_();
  var map = alStatusMap_(sh);
  var accounts = alAccounts_();
  var idx = null;
  try { idx = afIndex_(); } catch (e) { idx = null; }
  var toClose = [];
  var items = alPostings_(map).concat(alResponses_(map, toClose)).concat(alSupply_(accounts, idx)).concat(alShop_(accounts, idx)).concat(alNight_());
  // Jotform feeds flagged for alerts (client work requests and the like), JotformFeeds.gs
  if (typeof jfAlertItems_ === 'function') { try { items = items.concat(jfAlertItems_(accounts, idx)); } catch (e) { /* feeds unavailable: the rest of the list still renders */ } }
  // Oct 15 2026: one line per FSM for work tickets waiting to be billed (WorkTicketsHub.gs)
  if (typeof wtAlertItems_ === 'function') { try { items = items.concat(wtAlertItems_()); } catch (e) { /* queue unavailable: the rest still renders */ } }
  // Oct 23 2026: Ovation Hub checklists to approve and reports to act on (Ovation.gs)
  if (typeof ovAlertItems_ === 'function') { try { items = items.concat(ovAlertItems_()); } catch (e) { /* Ovation book unavailable: the rest still renders */ } }
  // Dec 3 2026: vendor ledger change requests (LedgerRequests.gs)
  if (typeof lcrAlertItems_ === 'function') { try { items = items.concat(lcrAlertItems_()); } catch (e) { /* ledger book unavailable: the rest still renders */ } }
  // Reassignments made on the hub (Alert Assign tab). Replies follow their posting.
  var asg = {};
  try { asg = afAssignMap_(afTab_(cwSS_(), AF_ASSIGN_TAB, AF_ASSIGN_HEAD)); } catch (e) { asg = {}; }
  items.forEach(function (it) {
    it.auto_fsm = it.fsm || '';
    var a = asg[it.key] || (it.type === 'response' && it.pid ? asg['post:' + it.pid] : null);
    if (a && a.crm_id && idx && idx.byId[a.crm_id]) {
      it.acct_id = a.crm_id; it.acct_name = idx.byId[a.crm_id].name; it.match = 'linked'; it.cands = [];
      if (!a.fsm) it.fsm = idx.byId[a.crm_id].fsm;
    }
    if (a && a.fsm && FSM_ROSTER[a.fsm]) {
      it.fsm = a.fsm; it.assigned = true; it.assigned_by = a.by; it.assigned_nice = alNice_(a.at);
    }
  });
  // Dec 1 2026 (TJ): night recaps, Ovation items and client work requests go to the
  // building's FSM on the Account FSM tab (the CRM export, CRM wins). Night recaps used
  // to carry the FSM who wrote the route, so one FSM got every building on a night
  // manager's route, and blank routes or a blank Ovation property FSM left the alert with
  // nobody. The source's FSM stays (auto_fsm) when the building has no clear CRM match
  // or its CRM FSM has left (AL_FSM_GONE). A hub reassignment still wins.
  items.forEach(function (it) {
    if (!AL_FSM_LOOKUP[it.type] || !idx) return;
    var m = null;
    try { m = afMatch_(it.about, it.region, idx); } catch (e) { m = null; }
    if (m && m.acct && m.acct.past) { it.past_client = true; return; }
    if (it.assigned) return;
    var f = m && m.acct ? alFsmKey_(m.acct.fsm) : '';
    if (!f || AL_FSM_GONE[f]) return;
    it.fsm = f; it.crm_fsm = true;
    if (!it.acct_id) { it.acct_id = m.acct.id; it.acct_name = m.acct.name; it.match = it.match || m.how; }
  });
  items = items.filter(function (it) { return !it.past_client; });  // past clients are ignored (AccountFsm.gs afPastIds_)
  if (toClose.length) { try { alCloseLater_(toClose); } catch (e) { /* hidden anyway while filled; retried next build */ } }
  var out = [];
  items.forEach(function (it) {
    var st = map[it.key];
    delete it._row;
    var reopened = !!it.reopened;
    delete it.reopened;
    if (st && st.status && st.status !== 'Open' && !reopened) {
      if (!alFresh_(st.at, AL_DONE_DAYS)) return; // handled a while ago: gone
      it.status = st.status; it.by = st.by; it.at = alIso_(st.at); it.at_nice = alNice_(st.at);
    } else {
      it.status = ''; it.by = ''; it.at = ''; it.at_nice = '';
    }
    out.push(it);
  });
  out.sort(function (a, b) { return (b.when || '').localeCompare(a.when || ''); });
  return { ok: true, items: out, roster: alRoster_(), statuses: AL_STATUS, days: AL_DAYS,
           accounts_loaded: accounts.length, crm_accounts: idx ? idx.accts.length : 0, generated: alIso_(new Date()) };
}
function alSet_(d) {
  var keys = d.keys || (d.key ? [d.key] : []);
  if (!keys.length) return { ok: false, error: 'Nothing to mark.' };
  var status = alStr_(d.status);
  if (status === 'Open') status = '';
  var by = alStr_(d.by).slice(0, 60) || 'Unknown';
  // status -> every type that uses it. Scheduled, Done and Reviewed belong to more than one type (workreq,
  // workdone, review, ovreport), so a single owner per status silently rejected marks on the other types.
  var valid = {}, owners = {};
  Object.keys(AL_STATUS).forEach(function (t) { AL_STATUS[t].forEach(function (s) { valid[s] = valid[s] || t; owners[s] = owners[s] || {}; owners[s][t] = 1; }); });
  if (status && !valid[status]) return { ok: false, error: 'Unknown status ' + status };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = alSheet_();
    var map = alStatusMap_(sh);
    var now = new Date();
    var saved = [];
    keys.slice(0, 200).forEach(function (k) {
      k = alStr_(k);
      if (!k) return;
      var type = k.indexOf('resp:') === 0 ? 'response' : k.indexOf('sup:') === 0 ? 'supply' : k.indexOf('shop:') === 0 ? 'shop' : k.indexOf('post:') === 0 ? 'posting' : k.indexOf('ni:') === 0 ? 'night' : k.indexOf('ovc:') === 0 ? 'ovcheck' : k.indexOf('ovr:') === 0 ? 'ovreport' : k.indexOf('ovf:') === 0 ? 'ovreported' : k.indexOf('lcr:') === 0 ? 'ledger' : '';
      if (!type && k.indexOf('jf:') === 0) {
        // a Jotform feed item: the status names its type; a reopen keeps the type already on the row
        var rowType = map[k] ? alJfRowType_(sh, map[k].row) : '';
        if (status && owners[status][rowType]) type = rowType;
        else if (status) type = Object.keys(owners[status]).filter(function (t) { return AL_JF_TYPES[t]; })[0] || '';
        else type = AL_JF_TYPES[rowType] ? rowType : 'review';
      }
      if (!type) return;
      if (status && !owners[status][type]) return; // status must fit the item
      var row = map[k] ? map[k].row : alNextRow_(sh);
      sh.getRange(row, 1, 1, AL_HEAD.length).setValues([[k, type, status, status ? by : '', status ? now : '', alStr_(d.summary).slice(0, 200)]]);
      map[k] = { row: row, status: status, by: by, at: now };
      saved.push({ key: k, status: status, by: status ? by : '', at: status ? alIso_(now) : '', at_nice: status ? alNice_(now) : '' });
      if (type === 'shop') { try { alShopSync_(k, status); } catch (e) {} }
      if ((type === 'ovcheck' || type === 'ovreport' || type === 'ovreported') && typeof ovAlertSet_ === 'function') { try { ovAlertSet_(k, status, by); } catch (e) {} }
      if (type === 'ledger' && typeof lcrAlertSet_ === 'function') { try { lcrAlertSet_(k, status, by); } catch (e) {} }
      if (type === 'posting') {
        try { alPostingFilled_(k.slice(5), !!status); } catch (e) {}
        try { saved = saved.concat(status ? alCloseReplies_(sh, map, alRepliesFor_(k.slice(5)), by, now) : alReopenReplies_(sh, map, k.slice(5))); } catch (e) {}
      }
    });
    return { ok: true, saved: saved };
  } finally {
    lock.releaseLock();
  }
}
// Every reply to one posting, newest data straight from the Responses tab.
function alRepliesFor_(pid) {
  var out = [];
  var sh = cwSS_().getSheetByName(RESP_TAB);
  if (!sh) return out;
  alRows_(sh).forEach(function (r) {
    var rid = alStr_(r.response_id);
    if (rid && alStr_(r.posting_id) === pid) out.push({ key: 'resp:' + rid, pid: pid });
  });
  return out;
}
// Close replies as AL_FILL_CLOSE. Replies someone already handled (Responded to,
// Not a fit) are left exactly as they are. New rows go in as one block.
function alCloseReplies_(sh, map, list, by, now) {
  var add = [], addKeys = [], saved = [];
  list.forEach(function (x) {
    var st = map[x.key];
    if (st && st.status && st.status !== 'Open') return;
    var who = x.by || by || 'Unknown';
    var vals = [x.key, 'response', AL_FILL_CLOSE, who, now, 'filled post:' + x.pid];
    if (st && st.row) sh.getRange(st.row, 1, 1, AL_HEAD.length).setValues([vals]);
    else { add.push(vals); addKeys.push(x.key); }
    map[x.key] = { row: st ? st.row : 0, status: AL_FILL_CLOSE, by: who, at: now, summary: vals[5] };
    saved.push({ key: x.key, status: AL_FILL_CLOSE, by: who, at: alIso_(now), at_nice: alNice_(now) });
  });
  if (add.length) {
    var start = sh.getLastRow() + 1;
    sh.getRange(start, 1, add.length, AL_HEAD.length).setValues(add);
    addKeys.forEach(function (k, i) { map[k].row = start + i; });
  }
  return saved;
}
// Undo on a posting: reopen only the replies that its own fill closed.
function alReopenReplies_(sh, map, pid) {
  var saved = [];
  Object.keys(map).forEach(function (k) {
    var st = map[k];
    if (k.indexOf('resp:') !== 0 || st.status !== AL_FILL_CLOSE || st.summary !== 'filled post:' + pid || !st.row) return;
    sh.getRange(st.row, 1, 1, AL_HEAD.length).setValues([[k, 'response', '', '', '', '']]);
    map[k] = { row: st.row, status: '', by: '', at: null, summary: '' };
    saved.push({ key: k, status: '', by: '', at: '', at_nice: '' });
  });
  return saved;
}
// List build found open replies under postings that are filled (on the sheet, the
// Admin Desk, or the hub before this change). Close them now, under the lock, re-reading
// the status tab first so nothing handled a moment ago is overwritten. Credited to
// whoever marked the posting filled in the hub, if anyone did.
function alCloseLater_(list) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var sh = alSheet_();
    var map = alStatusMap_(sh);
    list.forEach(function (x) {
      var ps = map['post:' + x.pid];
      x.by = (ps && ps.status && ps.by) ? ps.by : 'Filled box on the sheet';
    });
    alCloseReplies_(sh, map, list, '', new Date());
  } finally {
    lock.releaseLock();
  }
}
function alJfRowType_(sh, row) { try { return row ? alStr_(sh.getRange(row, 2).getValue()) : ''; } catch (e) { return ''; } }
function alNextRow_(sh) {
  var last = Math.max(sh.getLastRow(), 1);
  var vals = sh.getRange(1, 1, last, 1).getValues();
  for (var i = 1; i < vals.length; i++) if (!alStr_(vals[i][0])) return i + 1;
  return vals.length + 1;
}
// Shop orders already have Order Placed / Picked Up checkboxes on the Orders tab.
// Keep them in step so the sheet still tells the same story as the hub.
function alShopSync_(key, status) {
  var ss = SpreadsheetApp.openById(AL_SHOP_ID);
  var sh = ss.getSheetByName('Orders');
  if (!sh) return;
  var rows = alRows_(sh);
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(alStr_);
  var cPlaced = head.indexOf('Order Placed') + 1, cPicked = head.indexOf('Picked Up') + 1;
  if (!cPlaced || !cPicked) return;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var when = alDate_(r['Date']);
    var k = 'shop:' + (when ? Utilities.formatDate(when, AL_TZ, 'yyyyMMddHHmmss') : 'nodate') + '|' + alStr_(r['Email']).toLowerCase();
    if (k !== key) continue;
    if (status === 'Processed') sh.getRange(r._row, cPlaced).setValue(true);
    if (status === 'Picked up') { sh.getRange(r._row, cPlaced).setValue(true); sh.getRange(r._row, cPicked).setValue(true); }
    return;
  }
}
// Editor helper: run once to create the Alert Status tab ahead of the first hub load.
function alSetupRun() { var sh = alSheet_(); Logger.log('Alert Status tab ready, rows: ' + sh.getLastRow()); }

// Editor helper: summarizes what the hub would receive. Safe to run any time.
function alSelfTest() {
  var r = alList_({});
  var byType = {}, byFsm = {};
  r.items.forEach(function (i) { byType[i.type] = (byType[i.type] || 0) + 1; var k = i.fsm || '(none)'; byFsm[k] = (byFsm[k] || 0) + 1; });
  var sample = r.items.filter(function (i) { return i.type !== 'response'; }).map(function (i) {
    return i.type + ' | fsm=' + i.fsm + ' | ' + i.from + ' | ' + i.about + ' | ' + i.when_nice + ' | ' + i.summary.slice(0, 70);
  });
  var rs = r.items.filter(function (i) { return i.type === 'response'; }).slice(0, 3).map(function (i) {
    return 'response | fsm=' + i.fsm + ' | ' + i.from + ' | ' + i.about + ' | ' + i.when_nice + ' | ' + i.summary + ' | ' + i.link;
  });
  var text = ['items=' + r.items.length, 'accounts_loaded=' + r.accounts_loaded, 'byType=' + JSON.stringify(byType), 'byFsm=' + JSON.stringify(byFsm), '--- non-response items ---'].concat(sample, ['--- responses ---'], rs).join('\n');
  Logger.log(text);
  return text;
}
