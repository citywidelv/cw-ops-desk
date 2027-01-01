// City Wide Nevada President's Club: turns the morning CRM pulls (club-pull.js) into what club_put saves. Build 2027-01-01.
// Run on the unlocked Ops Hub tab. Names, goals and results come from the passcode store, never from this file.
//   CW_CLUB_NOW(stored, { lv:<pull or null>, nnv:<pull or null> }, lvPlan or null)
//   stored = the data club_get returned ({cfg, now}). A market passed as null, or one that fails a check, keeps its saved numbers.
//   lvPlan = { ahead, pct, planPct, through } for closed months, or null to keep what is saved. Gap only, never plan dollars.
// Returns { now, skipped:[reasons], lines:[one plain line per person] }. now is null when no market passed.
window.CW_CLUB_NOW = function (stored, pulls, lvPlan) {
  var cfg = stored.cfg, old = stored.now || {}, now = JSON.parse(JSON.stringify(old)), skipped = [], lines = [], ok = {};
  now.by = now.by || {}; now.through = now.through || {};
  var who = function (n) { n = String(n).toLowerCase(); return cfg.people.filter(function (p) { return [p.name].concat(p.also || []).some(function (x) { return x.toLowerCase() === n; }); })[0]; };
  var r4 = function (x) { return Math.round(x * 1e4) / 1e4; }, fin = function (x) { return typeof x === 'number' && isFinite(x); };
  ['lv', 'nnv'].forEach(function (m) {
    var p = pulls[m], bad = '';
    if (!p) { skipped.push(m + ': no pull'); return; }
    var F = p.fsms || {}, S = p.sellers || {}, names = Object.keys(F).concat(Object.keys(S));
    if (p.club !== 1 || p.market !== m) bad = 'wrong pull';
    else if (p.start !== cfg.start || !/^\d{4}-\d{2}-\d{2}$/.test(p.asOf) || p.asOf < cfg.start || p.asOf > cfg.end) bad = 'dates outside the contest year';
    else if (now.through[m] && p.asOf < now.through[m]) bad = 'older than what is saved';
    else if (!names.length || names.some(function (n) { return !who(n); })) bad = 'a name is not in the contest list';
    else if (Object.keys(F).some(function (n) { return !(F[n].base > 0); })) bad = 'an FSM has no contracts';
    else if (!p.mk || !(p.mk.base > 0)) bad = 'no contracts';
    if (!bad) {
      var was = 0, is = 0;
      Object.keys(F).forEach(function (n) { is += F[n].job + F[n].con; was += +(old.by && (old.by[who(n).name] || {}).v) || 0; });
      if (was > 20000 && is < was / 2) bad = 'credited OS fell by more than half';
    }
    if (bad) { skipped.push(m + ': ' + bad); return; }
    Object.keys(F).forEach(function (n) { var x = F[n], o = { v: Math.round(x.job + x.con), ret: r4(1 - x.lost / x.base) }; if (x.billed > 0) o.gm = r4(x.gm / x.billed); now.by[who(n).name] = o; });
    Object.keys(S).forEach(function (n) { var x = S[n], o = { v: Math.round(x.jan), os: Math.round(x.os) }; if (x.low) o.low = Math.round(x.low); if (x.wait) o.wait = Math.round(x.wait); now.by[who(n).name] = o; });
    if (m === 'lv') { now.lvGm = Math.round(p.mk.gm + p.mk.contractGm); now.lvRet = r4(1 - p.mk.lost / p.mk.base); }
    now.through[m] = p.asOf; ok[m] = 1;
  });
  if (lvPlan) {
    if (fin(lvPlan.ahead) && fin(lvPlan.pct) && fin(lvPlan.planPct) && lvPlan.pct > .2 && lvPlan.pct < .6 && lvPlan.planPct > .2 && lvPlan.planPct < .6 && Math.abs(lvPlan.ahead) < 1e6 && /^\d{4}-\d{2}-\d{2}$/.test(lvPlan.through || ''))
      now.lvPlan = { ahead: Math.round(lvPlan.ahead), pct: r4(lvPlan.pct), planPct: r4(lvPlan.planPct), through: lvPlan.through };
    else { skipped.push('lvPlan: numbers look wrong'); }
  }
  if (!ok.lv && !ok.nnv) return { now: null, skipped: skipped, lines: lines };
  now.posted = true;
  // one date on the page: the older of the two markets, so it never claims a day one market is missing
  now.asOf = [now.through.lv, now.through.nnv].filter(Boolean).sort()[0];
  Object.keys(now.by).forEach(function (n) { var x = now.by[n]; lines.push(n + ' ' + x.v + (x.os != null ? ', OS contracts ' + x.os : '') + (x.gm != null ? ', margin ' + (x.gm * 100).toFixed(1) : '') + (x.ret != null ? ', retention ' + (x.ret * 100).toFixed(1) : '') + (x.low ? ', under the margin line ' + x.low : '') + (x.wait ? ', waiting on cost ' + x.wait : '')); });
  return { now: now, skipped: skipped, lines: lines };
};
