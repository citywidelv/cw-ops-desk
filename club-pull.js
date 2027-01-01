// City Wide Nevada President's Club pull, year to date. Build 2027-01-01.
// Run on a signed-in tab at https://gocitywide.crm.dynamics.com/api/data/v9.2/WhoAmI, one market per CRM user.
// sales-pull.js runs this by itself every morning with everyone on the sales list, and the server (Club.gs) keeps each person's
// numbers by their role. READ ONLY. Send ONE javascript call:
//   window.CLUBCFG = { market:'lv', start:'2027-01-01', asOf:'2027-01-31', fsms:[CRM names], sellers:[CRM names], minOs:.35, minJan:.32 };
// followed by this whole file. The result is JSON in window.name and on the page between SCSTART and SCEND.
// No goals, names or results live in this file (public repo).
//
// What counts (2027 President's Club, How to Earn a Trip):
//   Credited OS = work orders completed in the year whose quote the FSM owns (not the FSM on the account), plus OS contracts
//     that FSM sold and started this year, one contract month at a time once that month is over (first month by days).
//     National account (NBD) quotes are left out.
//   Gross margin = billed less vendor cost on that credited work. In house lines with no cost count at 35%, as on the scorecard.
//     $0 lines are visits a contract already pays for, so they are left out.
//   Market extra charge margin = the same on every completed work order in the market, plus the FSM OS contracts above (cgm).
//   Contract revenue retention = monthly value of contracts running on the first day of the year, less those cancelled since,
//     over that first value. Every lost account counts. By FSM on the contract, and for the market.
//   New business started = monthly contracts starting this year, by the seller who owns the quote, at the monthly price.
//     A contract counts only at the margin line for its kind. A cancelled one drops out. One with no vendor cost in CRM yet waits.
await (async () => {
  const C = window.CLUBCFG, B = '/api/data/v9.2/', FV = '@OData.Community.Display.V1.FormattedValue', MONTHLY = 122190001, CANCELLED = /cancel/i;
  const H = { 'Accept':'application/json', 'OData-MaxVersion':'4.0', 'OData-Version':'4.0', 'Prefer':'odata.include-annotations="*",odata.maxpagesize=5000' };
  const one = async u => { const j = await (await fetch(u, { headers:H, credentials:'include' })).json(); if (j.error) throw new Error(j.error.message); return j; };
  const all = async p => { let out = [], u = B + p; while (u) { const j = await one(u); out = out.concat(j.value); u = j['@odata.nextLink']; } return out; };
  const some = async (set, sel, key, ids) => { const o = {}; ids = [...new Set(ids.filter(Boolean))]; for (let i = 0; i < ids.length; i += 40) (await all(`${set}?$select=${sel}&$filter=` + ids.slice(i, i + 40).map(x => `${key} eq ${x}`).join(' or '))).forEach(x => o[x[key]] = x); return o; };
  const day = s => String(s || '').slice(0, 10), loc = s => new Date(s + 'T00:00:00'), pad = n => String(n).padStart(2, '0');
  const from = loc(C.start).toISOString(), to = new Date(loc(C.asOf).getTime() + 864e5).toISOString(), r = Math.round;
  const me = await one(B + `systemusers(${(await one(B + 'WhoAmI')).UserId})?$select=fullname`);

  // ---- one-time work, year to date
  const when = p => `${p}msdyn_completedon ge ${from} and ${p}msdyn_completedon lt ${to}`, done = p => `(${p}msdyn_systemstatus eq 690970003 or ${p}msdyn_systemstatus eq 690970004)`;
  const WO = await all(`msdyn_workorders?$select=msdyn_subtotalamount,_cwm_originatingquote_value&$filter=${when('')} and ${done('')}`);
  const SV = await all(`msdyn_workorderservices?$select=msdyn_totalamount,msdyn_totalcost,_msdyn_workorder_value&$filter=${when('msdyn_workorder/')} and ${done('msdyn_workorder/')}`);
  const WQ = await some('quotes', 'quoteid,_ownerid_value,cwm_nbdquote', 'quoteid', WO.map(w => w._cwm_originatingquote_value));
  const F = {}; C.fsms.forEach(n => F[n] = { job:0, con:0, billed:0, gm:0, cgm:0, base:0, lost:0 });
  const mk = { billed:0, gm:0, base:0, lost:0, contractGm:0 }, whose = {};
  WO.forEach(w => { const q = WQ[w._cwm_originatingquote_value]; if (!q || q.cwm_nbdquote) return; const o = F[q['_ownerid_value' + FV]]; if (!o) return; whose[w.msdyn_workorderid] = o; if (w.msdyn_subtotalamount > 0) o.job += w.msdyn_subtotalamount; });
  SV.forEach(l => { const a = l.msdyn_totalamount || 0, c = l.msdyn_totalcost || 0; if (a <= 0) return; const g = c > 0 ? a - c : a * .35; mk.billed += a; mk.gm += g; const o = whose[l._msdyn_workorder_value]; if (o) { o.billed += a; o.gm += g; } });

  // ---- contracts
  const AG = await all('cwm_agreementheaders?$select=cwm_agreementstartdate,cwm_agreementenddate,cwm_totalagreementprice,cwm_totalagreementcost,cwm_lastagreementprice,cwm_invoicefrequency,statuscode,_cwm_fsm_value,_cwm_quote_value,_cwm_accountname_value&$filter=cwm_invoicefrequency eq ' + MONTHLY);
  const fresh = AG.filter(a => day(a.cwm_agreementstartdate) >= C.start && day(a.cwm_agreementstartdate) <= C.asOf);
  const AQ = await some('quotes', 'quoteid,_ownerid_value,cwm_quotetype,cwm_nbdquote', 'quoteid', fresh.map(a => a._cwm_quote_value));
  const gone = a => CANCELLED.test(a['statuscode' + FV] || ''), S = {}, started = []; C.sellers.forEach(n => S[n] = { jan:0, os:0, low:0, wait:0 });
  AG.forEach(a => {                                                         // retention
    const s = day(a.cwm_agreementstartdate), e = day(a.cwm_agreementenddate); if (!s || s >= C.start) return;
    if (gone(a) && (!e || e < C.start)) return;
    const st = a['statuscode' + FV] || ''; if (!gone(a) && !/active|hold/i.test(st)) return;
    const v = a.cwm_totalagreementprice || a.cwm_lastagreementprice || 0, lost = gone(a) && e <= C.asOf ? v : 0, o = F[a['_cwm_fsm_value' + FV]];
    mk.base += v; mk.lost += lost; if (o) { o.base += v; o.lost += lost; }
  });
  const months = (s, e) => { let n = 0, d = loc(s); for (let y = d.getFullYear(), m = d.getMonth(); ; m++) { const a = new Date(y, m, 1), z = new Date(y, m + 1, 0), k = z.getFullYear() + '-' + pad(z.getMonth() + 1) + '-' + pad(z.getDate()); if (k > C.asOf) return n; const b = a < d ? d.getDate() : 1, x = e && e < k ? (loc(e) < a ? 0 : loc(e).getDate()) : z.getDate(); if (x < b) { if (e && loc(e) < a) return n; continue; } n += (x - b + 1) / z.getDate(); } };
  fresh.forEach(a => {
    const q = AQ[a._cwm_quote_value]; if (!q || q.cwm_nbdquote || !/active|hold|cancel|pending|setup/i.test(a['statuscode' + FV] || '')) return;
    const n = q['_ownerid_value' + FV], os = q.cwm_quotetype === 2, price = a.cwm_totalagreementprice || a.cwm_lastagreementprice || 0, cost = a.cwm_totalagreementcost || 0;
    if (!price) return;
    const gm = cost > 0 ? (price - cost) / price : null, s = day(a.cwm_agreementstartdate);
    if (F[n] && os) { const b = price * months(s, gone(a) ? day(a.cwm_agreementenddate) : ''), g = b * (gm == null ? .35 : gm); F[n].con += b; F[n].billed += b; F[n].gm += g; F[n].cgm += g; mk.contractGm += g; }
    if (S[n] && !gone(a)) { const ok = gm != null && gm >= (os ? C.minOs : C.minJan) - 1e-9; S[n][gm == null ? 'wait' : ok ? (os ? 'os' : 'jan') : 'low'] += price; }
    if (F[n] && os || S[n]) started.push([n, String(a['_cwm_accountname_value' + FV] || '').slice(0, 48), s, r(price), gm == null ? 'no cost' : r(gm * 1000) / 10 + '%', os ? 'OS' : 'JS', gone(a) ? 'cancelled' : '']);
  });
  const fix = o => { for (const k in o) o[k] = r(o[k]); return o; }; Object.values(F).forEach(fix); Object.values(S).forEach(fix); fix(mk);
  const out = { club:1, market:C.market, start:C.start, asOf:C.asOf, pulled:new Date().toISOString(), crmUser:me.fullname, fsms:F, sellers:S, mk, started };
  window.name = JSON.stringify(out);
  document.body.innerHTML = ''; const el = document.createElement('article'); el.style.whiteSpace = 'pre-wrap'; el.textContent = 'SCSTART' + JSON.stringify(out) + 'SCEND'; document.body.appendChild(el);
  return 'user ' + me.fullname + ' | work orders ' + WO.length + ' | lines ' + SV.length + ' | contracts ' + AG.length + ' | started ' + started.length;
})();
