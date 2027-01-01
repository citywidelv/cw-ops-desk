/* President's Club and Achievers views for the hub home pages (Ops Hub, Sales Hub).
   Every goal, name, rule and number comes from the store behind the team passcode (club_get, Club.gs).
   This repo is public, so nothing with a dollar figure or a person's result belongs in this file.
   Each hub calls CWClub.init once after unlock, and CWClub.render() when "You are" changes. */
(function(){
"use strict";
var O = null, D = null, state = "wait", view = "card", VKEY = "cwHubView", DKEY = "cwClubCache";
var BASE = "https://citywidelv.github.io/cw-ops-desk/";
var VIEWS = [["card","Scorecard"],["club","President's Club"],["ach","Achievers"]];
var IC = { ok:'<path d="M5 12.5l4.5 4.5L19 7.5"/>', bad:'<path d="M12 7v6M12 16.6v.4"/><circle cx="12" cy="12" r="9"/>', go:'<path d="M5 12h14M13 6l6 6-6 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>', plane:'<path d="M21 4L3 11.2l6.4 2.5L12 20l3-5.2M21 4l-6 10.8M21 4L9.4 13.7"/>', star:'<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>' };
function ic(n, s){ return '<svg width="' + (s || 18) + '" height="' + (s || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[n] + '</svg>'; }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]; }); }
function $m(n){ return "$" + Math.round(n || 0).toLocaleString("en-US"); }
function $k(n){ return n >= 1e6 ? "$" + (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : "$" + Math.round(n / 1000) + "K"; }
function pc(x){ return (x * 100).toFixed(1).replace(/\.0$/, "") + "%"; }
function ls(k, v){ try{ if(v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); }catch(e){} return null; }
function date(s, o){ return new Date(s + "T12:00:00").toLocaleDateString("en-US", o || { month:"long", day:"numeric" }); }
function first(n){ n = String(n); return n.indexOf(" (") > 0 ? n.split(" (")[0] : n.split(" ")[0]; }
function nth(n){ return n + (["th","st","nd","rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || "th"); }

/* ---------- people and race math ---------- */
function person(name){
  name = String(name || "").toLowerCase().trim(); if(!name || !D) return null;
  return D.cfg.people.filter(function(p){ return [p.name].concat(p.also || []).some(function(n){ return n.toLowerCase() === name; }); })[0] || null;
}
function seat(id){ return D.cfg.seats.filter(function(s){ return s.id === id; })[0]; }
function num(p){ return (D.now.by || {})[p.name] || {}; }
function frac(){ var a = new Date(D.cfg.start + "T00:00:00"), b = new Date(D.cfg.end + "T23:59:59"), n = new Date(D.now.asOf + "T23:59:59"); return Math.max(0, Math.min(1, (n - a) / (b - a))); }
function left(){ var n = new Date(D.now.asOf + "T12:00:00"), e = new Date(D.cfg.end + "T12:00:00"); return Math.max(0, Math.round((e - n) / 86400000 / 30.44)); }
function credited(p, s){ var n = num(p), v = +n.v || 0; return s.osCap != null ? v + Math.min(+n.os || 0, s.osCap) : v; }
function race(id){
  var s = seat(id), f = frac();
  var list = D.cfg.people.filter(function(p){ return p.role === id; }).map(function(p){
    var n = num(p), v = credited(p, s), x = { p:p, n:n, v:v };
    x.lowGm = s.gm && n.gm != null && n.gm < s.gm; x.lowRet = s.ret && n.ret != null && n.ret < s.ret;
    var pace = s.goal * f;
    if(v >= s.goal && !x.lowGm && !x.lowRet){ x.t = "Past " + $k(s.goal); x.c = "win"; x.live = true; }
    else if(x.lowGm && v){ x.t = "Margin too low"; x.c = "bad"; }
    else if(x.lowRet && v){ x.t = "Retention too low"; x.c = "bad"; }
    else if(f < .04){ x.t = v ? "On the board" : "Just starting"; x.c = v ? "" : "wait"; x.live = true; }
    else if(v >= pace){ x.t = "On pace"; x.c = ""; x.live = true; }
    else if(v >= pace * .75){ x.t = "Close to pace"; x.c = "wait"; x.live = true; }
    else { x.t = "Behind pace"; x.c = "bad"; }
    return x;
  }).sort(function(a, b){ return b.v - a.v; });
  return { s:s, list:list, f:f };
}
function st(x){ return '<span class="cl-st ' + x.c + '">' + ic(x.c === "bad" ? "bad" : x.c === "wait" ? "clock" : x.c === "win" ? "star" : "ok") + x.t + '</span>'; }
function lanes(R, me){
  var s = R.s, max = Math.max(s.both || s.goal, R.list.length ? R.list[0].v : 0) * 1.02, at = function(v){ return Math.min(100, v / max * 100).toFixed(2) + "%"; };
  var show = R.f >= .04 && R.f < 1, h = '<ol class="cl-lanes"><li class="top" aria-hidden="true"><span></span><div class="cl-ax"><span style="left:' + at(s.goal) + '"><b>' + $k(s.goal) + '</b>' + esc(s.goalTag) + '</span>' + (s.both ? '<span style="left:' + at(s.both) + '"><b>' + $k(s.both) + '</b>' + esc(s.bothTag) + '</span>' : '') + '</div><span></span></li>';
  R.list.forEach(function(x){
    h += '<li class="' + (me && x.p === me ? "me" : "") + '"><span class="cl-who">' + esc(x.p.name) + '<small>' + $m(x.v) + '</small></span><div class="cl-tr" aria-hidden="true">' +
      (x.v ? '<span class="cl-fill" data-w="' + at(x.v) + '"></span>' : '') + '<i class="g" style="left:' + at(s.goal) + '"></i>' + (s.both ? '<i class="g" style="left:' + at(s.both) + '"></i>' : '') +
      (show ? '<i class="pc" style="left:' + at(s.goal * R.f) + '"></i>' : '') + '</div>' + st(x) + '</li>';
  });
  return h + '</ol><div class="cl-key">' + (show ? '<span><i></i>Pace to reach ' + $k(s.goal) + ' by ' + date(D.cfg.end) + '</span>' : '') + '<span>' + esc(s.counts) + '</span></div>';
}
function need(t, v, sub, note, x){ return '<div><dt>' + t + '</dt><dd class="cl-v">' + v + (sub ? ' <small>' + sub + '</small>' : '') + '</dd><dd>' + (x || "") + '</dd><dd class="cl-n">' + note + '</dd></div>'; }
function flag(ok, a, b){ return '<span class="cl-st ' + (ok ? "" : "bad") + '">' + ic(ok ? "ok" : "bad") + (ok ? a : b) + '</span>'; }
function rate(label, val, min){ return val == null ? need(label, "Not posted yet", "", pc(min) + " or better for the year.") : need(label, pc(val), "", pc(min) + " or better for the year.", flag(val >= min, "Holding", "Under the line")); }
function head(h, p){
  return '<div class="cl-head"><div><h2 id="clh">' + h + '</h2><p>' + p + '</p></div><a class="cl-go" href="' + BASE + 'presidents-club.html" target="_blank" rel="noopener"><img src="' + BASE + 'club/vallarta.jpg" alt="" width="64" height="46"><span>See the trip and how to win</span>' + ic("go") + '</a></div>';
}
function posted(){ return D.now.posted ? "Counted through " + date(D.now.asOf) + "." : "Numbers update every morning with the scorecard."; }
function gap(R, i){ var a = R.list[i], b = i ? R.list[i - 1] : R.list[1]; if(!b) return ""; var d = Math.abs(a.v - b.v); return d ? $m(d) + (i ? " behind " : " ahead of ") + first(b.p.name) + ". " : "Level with " + first(b.p.name) + ". "; }

/* ---------- one view per role ---------- */
function racer(me){
  var R = race(me.role), s = R.s, i = R.list.map(function(x){ return x.p; }).indexOf(me), x = R.list[i], n = first(me.name), ml = left(), h, rem = Math.max(0, s.goal - x.v);
  var any = R.list.some(function(y){ return y.v; });
  if(!any) h = n + ", the race just opened"; else if(x.v >= s.goal && i === 0) h = n + ", you're past " + $k(s.goal) + " and in front";
  else if(!x.v) h = n + ", you're not on the board yet"; else h = i === 0 ? n + ", you're in front" : n + ", you're " + nth(i + 1) + " of " + R.list.length;
  var o = head(h, (any && x.v ? gap(R, i) : "") + esc(s.short) + " " + posted());
  o += '<h3>The race</h3>' + lanes(R, me) + '<dl class="cl-need">';
  o += need(esc(s.measure), $m(x.v), "of " + $m(s.goal), rem ? (ml > 0 && D.now.posted ? $m(rem / ml) + " a month from here gets you there." : $m(rem) + " to go.") : s.both && x.v < s.both ? $m(s.both - x.v) + " more reaches the second line." : "Over the line.");
  if(s.minJan){
    o += need("Contracts under the margin line", x.n.low ? $m(x.n.low) : x.v ? "None" : "Not posted yet", "", "OS counts at " + pc(s.minOs) + " or better, janitorial at " + pc(s.minJan) + " or better.", x.n.low ? flag(false, "", "Not counted") : "");
    if(x.n.wait) o += need("Waiting on vendor cost", $m(x.n.wait), "", "Counts once the vendor's cost is in CRM and the margin can be checked.");
    o += need("OS contracts", $m(Math.min(+x.n.os || 0, s.osCap)), "of " + $m(s.osCap) + " that can count", x.n.os > s.osCap ? $m(x.n.os) + " started. The rest has to be janitorial." : "Everything past that has to be janitorial.");
  } else o += rate("Gross margin", x.n.gm, s.gm) + rate("Contract retention", x.n.ret, s.ret);
  o += '</dl>';
  if(me.leads){ var run = R.list.filter(function(y){ return y.live && y.p !== me; }); o += '<p class="cl-n" style="margin-top:12px">' + (any ? "<b>" + run.length + " of your " + (R.list.length - 1) + " sellers " + (run.length === 1 ? "is" : "are") + " in the running.</b> " : "") + 'You race under the same rules they do. There is no separate Sales Manager seat.</p>'; }
  return o;
}
function leadView(me){
  var s = seat(me.role), R = race(s.team), n = first(me.name), mine = R.list.filter(function(x){ return !x.p.mkt || x.p.mkt === (s.mkt || "lv"); }), live = mine.filter(function(x){ return x.live; }), win = R.list.filter(function(x){ return x.c === "win"; }), top = R.list[0];
  var v = D.now[s.key], pct = v == null ? 0 : v / s.goal, ahead = pct >= R.f, who = esc(s.teamWord), early = R.f < .04, money = true, rt = D.now[s.retKey], rOk = rt != null && rt >= s.ret;
  var h = early ? n + ", three things win your seat" : pct >= 1 && win.length && rOk ? n + ", everything is in place" : pct >= 1 ? n + ", your number is there. Now an FSM has to win" : win.length ? n + ", an FSM is past the line" : n + ", three things win your seat";
  var o = head(h, esc(s.short) + " " + posted());
  o += '<dl class="cl-need">' + need("1. " + esc(s.measure), v == null ? "Not posted yet" : money ? $m(v) : Math.round(pct * 100) + "%", money ? "of " + $m(s.goal) : "of plan", v == null || early ? esc(s.note) : money ? (pct < 1 ? $m(Math.max(0, s.goal - v)) + " to go. " : "") + "Pace for today is " + $m(s.goal * R.f) + "." : "Pace for today is " + Math.round(R.f * 100) + "%.", v == null || early ? "" : flag(ahead, pct >= 1 ? "There" : "On pace", "Behind pace"));
  o += need("2. Las Vegas contract retention", rt == null ? "Not posted yet" : pc(rt), "", pc(s.ret) + " or better for the year.", rt == null ? "" : flag(rOk, "Holding", "Under the line"));
  o += need("3. An FSM wins", win.length ? win.map(function(x){ return first(x.p.name); }).join(" and ") + (win.length > 1 ? " are past " : " is past ") + $k(R.s.goal) : "Nobody yet", "", win.length ? "It counts once winners are named in January " + (+D.cfg.year + 1) + "." : top && top.v ? first(top.p.name) + " is closest, " + Math.round(top.v / R.s.goal * 100) + "% of the way to " + $k(R.s.goal) + "." : "The race just opened.", win.length ? flag(true, "In place for now", "") : "") + '</dl>';
  o += '<h3>' + (early ? "Your " + who + " at the start" : live.length ? live.length + " of your " + mine.length + " " + who + (live.length === 1 ? " is" : " are") + " in the running" : "None of your " + who + " are in the running right now") + '</h3>' + lanes(R, null);
  var held = R.list.filter(function(x){ return x.v && (x.lowGm || x.lowRet); });
  if(held.length) o += '<p class="cl-n" style="margin-top:8px">' + held.map(function(x){ return "<b>" + esc(first(x.p.name)) + "</b> is at " + (x.lowGm ? pc(x.n.gm) + " margin and the line is " + pc(R.s.gm) : pc(x.n.ret) + " retention and the line is " + pc(R.s.ret)) + "."; }).join(" ") + ' Sales alone won\'t win a seat under those lines.</p>';
  return o;
}
function coreView(me){
  var s = seat("core"), e = (D.goat || []).filter(function(g){ var w = person(g.name); return w ? w === me : String(g.name).toLowerCase() === me.name.toLowerCase(); }).length, id = O.hub === "sales" ? "se" : "fsm", P = D.now.lvPlan;
  var dl = '<dl class="cl-need">' + need("Your entries", e, "", "One for every G.O.A.T. of the Month win in " + D.cfg.year + '. <a href="https://citywidelv.github.io/#cva">See every winner</a>') +
    need("Las Vegas gross margin", P ? $m(Math.abs(P.ahead)) : "Not posted yet", P ? (P.ahead < 0 ? "behind plan" : "above plan") : "", $m(s.over) + " above plan opens the drawing. " + (P && P.through ? "Through " + date(P.through) + "." : "Updates once each month closes."), P ? flag(P.ahead >= s.over, "There", "Not there yet") : "") +
    need("Gross margin percent", P ? pc(P.pct) : "Not posted yet", P ? "plan " + pc(P.planPct) : "", "It has to finish at or above plan.", P ? flag(P.pct >= P.planPct, "Holding", "Under plan") : "") + '</dl>';
  return head(first(me.name) + (e ? ", your name is in the hat " + (e === 1 ? "once" : e === 2 ? "twice" : e + " times") : ", your way in is the Core Values drawing"), esc(s.short) + " " + posted()) + dl + '<h3>The ' + esc(seat(id).label) + ' race</h3>' + lanes(race(id), null);
}
function teamView(me){ var id = O.hub === "sales" ? "se" : "fsm"; return head(me ? esc(first(me.name)) + ", here's where the race stands" : "Where the race stands", (me ? "The rules don't name a seat for your role. " : "Pick your name at the top to see your own version. ") + esc(seat(id).short) + " " + posted()) + '<h3>The ' + esc(seat(id).label) + ' race</h3>' + lanes(race(id), null); }

/* ---------- contests City Wide Franchise runs. Both stay closed until cfg.programs.<id>.open is true. ---------- */
function program(id, me){
  var P = D.cfg.programs[id], n = me ? (num(me)[id] || {}) : {}, o = "";
  var ms = (P.metrics || []).filter(function(m){ return me && m.roles.indexOf(me.role) >= 0; });
  if(ms.length){
    o += '<dl class="cl-need' + (ms.length === 2 ? " two" : "") + '">' + ms.map(function(m){
      var v = n[m.key], f = m.fmt === "pct" ? pc : $m;
      return need(esc(m.label), v == null ? "Not posted yet" : f(v), "of " + f(m.goal), esc(m.note || ""), v == null ? "" : flag(v >= m.goal * (m.fmt === "pct" ? 1 : frac()), v >= m.goal ? "There" : "On pace", m.fmt === "pct" ? "Under the line" : "Behind pace"));
    }).join("") + '</dl>';
  } else if(P.open) o += '<p class="cl-n" style="margin-top:12px">' + (me ? "This contest has no goal for your role." : "Pick your name at the top to see your progress.") + '</p>';
  if(P.trip) o += '<p class="cl-trip"><b>' + esc(P.trip.place) + '</b>, ' + esc(P.trip.dates) + '. ' + esc(P.trip.who) + '</p>';
  return o;
}
function achView(me){
  var P = D.cfg.programs.ach;
  if(!P.open) return '<div class="cl-empty">' + ic("star", 30) + '<div><h2 id="clh">' + esc(P.title) + '</h2>' + P.wait.map(function(t){ return '<p>' + esc(t) + '</p>'; }).join("") + '</div></div>';
  return '<div class="cl-head"><div><h2 id="clh">' + (me ? esc(first(me.name)) + ", your Achievers progress" : "Achievers progress") + '</h2><p>' + esc(P.short) + ' ' + posted() + '</p></div></div>' + program("ach", me);
}
function corp(me){
  var P = D.cfg.programs.corp; if(!P) return "";
  return P.open ? '<h3>' + esc(P.title.replace(/\.$/, "")) + '</h3><p class="cl-n">' + esc(P.short) + '</p>' + program("corp", me) : '<div class="cl-slots"><p class="cl-slot">' + ic("plane", 22) + '<span><b>' + esc(P.title) + '</b> ' + esc(P.wait[0]) + '</span></p></div>';
}
function plat(me){ var P = D.cfg.programs.platinum; return P && P.open && me && (P.roles || []).indexOf(me.role) >= 0 ? '<p class="cl-slot">' + ic("star", 22) + '<span><b>' + esc(P.title) + '</b> ' + esc(P.short) + ' <a href="https://citywidelv.github.io/">Open the Team Portal</a></span></p>' : ""; }

/* ---------- drawing ---------- */
function render(){
  var c = document.getElementById("clcard"); if(!c) return;
  document.body.setAttribute("data-club", view);
  c.hidden = view === "card"; if(c.hidden) return;
  if(!D){ c.innerHTML = '<h2 id="clh">' + (view === "club" ? "President's Club" : "Achievers") + '</h2><p class="cl-n" role="status">' + (state === "wait" ? "Loading the standings." : "The standings could not be reached. Everything else on this page still works. Reload in a minute.") + '</p>'; return; }
  var me = person(O.me()), h;
  if(view === "ach") h = achView(me);
  else { h = !me ? teamView() : me.role === "core" ? coreView(me) : !seat(me.role) ? teamView(me) : seat(me.role).team ? leadView(me) : racer(me); h += corp(me) + plat(me); }
  c.innerHTML = h;
  requestAnimationFrame(function(){ requestAnimationFrame(function(){ [].forEach.call(c.querySelectorAll("[data-w]"), function(i){ i.style.width = i.getAttribute("data-w"); }); }); });
}
function go(v, focus){
  view = v; ls(VKEY, v);
  VIEWS.forEach(function(x){
    var b = document.getElementById("cl-" + x[0]), on = x[0] === v; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; if(on && focus) b.focus();
    document.querySelector(".cl-bg." + x[0]).classList.toggle("on", on);
  });
  render();
}
function use(d){ if(d && d.cfg && d.now){ D = d; state = "ok"; render(); } }
window.CWClub = {
  render:render, show:go,
  init:function(o){
    if(O) return; O = o;
    var card = document.getElementById("sccard"), v = ls(VKEY);
    card.insertAdjacentHTML("beforebegin", '<div class="cl-band"><span class="cl-bg card"></span><span class="cl-bg club" style="background-image:url(' + BASE + 'club/vallarta.jpg)"></span><span class="cl-bg ach"></span>' +
      '<div class="cl-sel" data-glass="glass" role="tablist" aria-label="Scorecard or contest">' + VIEWS.map(function(x){ return '<button type="button" role="tab" id="cl-' + x[0] + '" aria-controls="' + (x[0] === "card" ? "sccard" : "clcard") + '">' + x[1] + '</button>'; }).join("") + '</div></div>');
    card.insertAdjacentHTML("afterend", '<section class="card cl-card" id="clcard" role="tabpanel" aria-labelledby="clh" hidden></section>');
    var s = document.querySelector(".cl-sel");
    s.addEventListener("click", function(e){ var b = e.target.closest("button"); if(b) go(b.id.slice(3)); });
    s.addEventListener("keydown", function(e){ var i = VIEWS.map(function(x){ return x[0]; }).indexOf(view), d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? 2 : 0; if(d){ e.preventDefault(); go(VIEWS[(i + d) % 3][0], true); } });
    try{ use(JSON.parse(ls(DKEY) || "null")); }catch(e){}
    go(VIEWS.some(function(x){ return x[0] === v; }) ? v : "card");
    var out = document.getElementById("signout"); if(out) out.addEventListener("click", function(){ try{ localStorage.removeItem(DKEY); }catch(x){} });
    O.post({ kind:"club_get" }).then(function(r){
      if(r && r.ok && r.data){ ls(DKEY, JSON.stringify(r.data)); use(r.data); } else if(!D){ state = "fail"; render(); }
    }).catch(function(){ if(!D){ state = "fail"; render(); } });
  }
};
})();
