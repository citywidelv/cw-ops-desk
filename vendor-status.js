/* Vendor status dots for vendor replies (Ops Hub Alerts card and responses.html).
   Dec 9 2026, Robert's ask: green = Active, yellow = in process (In Progress, Waiting for
   Account), red = Prospect or Do Not Contact, grey = not in the vendor directory.
   Reads the live directory through vd_list (team passcode, same /exec as the page) AFTER the
   page has painted, keeps only name/email/status in localStorage for 12 hours, then calls
   onReady so the page redraws. Nothing here blocks the first paint.
   Matching: email first, then the company name with LLC/Inc/punctuation removed, then a
   prefix match on names longer than 5 characters. */
(function(){
  var KEY = "cwVendorStatus", TTL = 12 * 3600 * 1000;
  var MAP = null, busy = false, waiters = [];
  var RANK = { green:3, yellow:2, red:1, grey:0 };

  function norm(s){
    return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/).filter(function(w){
        return w && ["llc","inc","corp","corporation","co","company","ltd","the","l","c"].indexOf(w) < 0;
      }).join(" ");
  }
  function level(st){
    st = String(st || "").trim().toLowerCase();
    if(st === "active") return { c:"green", t:"Active vendor" };
    if(st === "in progress" || st === "waiting for account") return { c:"yellow", t:"In process" };
    if(st === "prospect") return { c:"red", t:"Prospect" };
    if(st === "do not contact") return { c:"red", t:"Do not contact" };
    return { c:"grey", t: st ? st.charAt(0).toUpperCase() + st.slice(1) : "Not in directory" };
  }
  function build(list){
    var m = { e:{}, n:{} };
    list.forEach(function(v){
      var lv = level(v.s);
      function put(bag, k){
        if(!k) return;
        if(!bag[k] || RANK[lv.c] > RANK[level(bag[k]).c]) bag[k] = v.s;
      }
      put(m.e, String(v.e || "").trim().toLowerCase());
      put(m.n, norm(v.d)); put(m.n, norm(v.l));
    });
    return m;
  }
  function readCache(){
    try{
      var c = JSON.parse(localStorage.getItem(KEY) || "null");
      if(c && c.at && (Date.now() - c.at) < TTL && c.list) return c.list;
    }catch(e){}
    return null;
  }
  function find(company, email){
    if(!MAP) return null;
    var e = String(email || "").trim().toLowerCase();
    if(e && MAP.e[e]) return MAP.e[e];
    var k = norm(company);
    if(!k) return "";
    if(MAP.n[k]) return MAP.n[k];
    if(k.length > 5){
      var best = null;
      Object.keys(MAP.n).forEach(function(n){
        if(n.length > 5 && (n.indexOf(k) === 0 || k.indexOf(n) === 0)){
          if(best === null || RANK[level(MAP.n[n]).c] > RANK[level(best).c]) best = MAP.n[n];
        }
      });
      if(best !== null) return best;
    }
    return "";
  }

  window.CWVendorStatus = {
    /* Start the directory read. webhook = the page's /exec, pass = CWAuth.get(). */
    load: function(webhook, pass, onReady, force){
      if(onReady && waiters.indexOf(onReady) < 0) waiters.push(onReady);
      var cached = force ? null : readCache();
      if(cached){ MAP = build(cached); var w = waiters; waiters = []; w.forEach(function(f){ try{ f(); }catch(e){} }); return; }
      if(busy || !pass) return;
      busy = true;
      fetch(webhook, { method:"POST", headers:{ "Content-Type":"text/plain" },
        body: JSON.stringify({ kind:"vd_list", passcode:pass }) })
        .then(function(r){ return r.json(); })
        .then(function(r){
          busy = false;
          if(!r || !r.ok || !r.vendors) return;
          var list = r.vendors.map(function(v){
            return { d:v.dba_name || "", l:v.legal_name || "", e:v.email || "", s:v.status || "" };
          });
          try{ localStorage.setItem(KEY, JSON.stringify({ at:Date.now(), list:list })); }catch(e){}
          MAP = build(list);
          var w = waiters; waiters = []; w.forEach(function(f){ try{ f(); }catch(e){} });
        })
        .catch(function(){ busy = false; });
    },
    ready: function(){ return !!MAP; },
    /* Small dot + label. Empty string until the directory has loaded, so nothing flickers wrong. */
    badge: function(company, email){
      if(!MAP) return "";
      var lv = level(find(company, email));
      return '<span class="vstat vs-' + lv.c + '" title="Vendor directory status: ' + lv.t + '"><i></i>' + lv.t + '</span>';
    }
  };

  /* Styles live here so both pages stay in step. */
  var css = ".vstat{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;line-height:1.2;" +
    "color:#2D2A26;white-space:nowrap;vertical-align:middle;margin:3px 0 0}" +
    ".vstat i{display:inline-block;width:10px;height:10px;border-radius:50%;flex:none;box-shadow:0 0 0 2px rgba(0,0,0,.06)}" +
    ".vs-green i{background:#1E9E4A}.vs-yellow i{background:#E5B423}.vs-red i{background:#D22730}.vs-grey i{background:#A6A6A6}" +
    ".vs-grey{color:#636466;font-weight:400}";
  try{ var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); }catch(e){}
})();
