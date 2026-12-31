// City Wide Nevada: Proposed Work and Service Calls calendars for the Ops Hub. Build 2026-12-31 (Robert Krause's spec).
// Read only. Run on a signed-in Las Vegas CRM tab at https://gocitywide.crm.dynamics.com/api/data/v9.2/WhoAmI after setting:
//   window.CALCFG = { mStart:'2026-12-01', asOf:'2026-12-30', fsms:[...], lead:'...', holidays:[...], off:{name:[dates]},
//     pd:['175684',...],   quote numbers that have a PandaDoc proposal
//     skip:['...'],        account name patterns that never count
//     natl:['...'],        national accounts whose jobs arrive with a PO
//     ov:{'179257':{k:'N'},'178959':{amt:1214.29}} }   hand corrections: k = P, S or N; amt = dollar amount
// Everything uses the quote's Created On date in Las Vegas time. A quote is Proposed (P), a Service Call (S) or neither (N).
// The result goes to window.name as JSON, which survives the move to the Ops Hub, where it is posted with sc_put.
await (async () => {
const C = window.CALCFG;
const FV = '@OData.Community.Display.V1.FormattedValue';
const H = { Accept: 'application/json', Prefer: 'odata.include-annotations="*",odata.maxpagesize=5000' };
const all = async p => { let o = [], u = '/api/data/v9.2/' + p; while (u) { const r = await fetch(u, { headers: H, credentials: 'include' }); const j = await r.json(); if (j.error) throw new Error(j.error.message); o = o.concat(j.value); u = j['@odata.nextLink']; } return o; };
const cl = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 400);
const laDay = s => new Date(s).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
const add = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = k => new Date(k + 'T12:00:00Z').getUTCDay();
const work = k => dow(k) % 6 !== 0 && !(C.holidays || []).includes(k);
// weekend and holiday quotes count on the next workday, or the last workday of the month when none is left
const shift = k => { const m = k.slice(0, 7); let d = k; while (d.slice(0, 7) === m && !work(d)) d = add(d, 1); if (d.slice(0, 7) === m) return d; d = k; while (!work(d)) d = add(d, -1); return d; };

const me = await fetch('/api/data/v9.2/WhoAmI', { headers: H }).then(r => r.json());
const crmUser = (await all(`systemusers?$select=fullname&$filter=systemuserid eq ${me.UserId}`))[0].fullname;
const us = await all('systemusers?$select=fullname,systemuserid&$filter=' + C.fsms.map(n => `fullname eq '${n.replace(/'/g, "''")}'`).join(' or '));
const missing = C.fsms.filter(n => !us.some(u => u.fullname === n)); if (missing.length) throw new Error('not found in CRM: ' + missing.join(', '));
// a day of slack each side, then the exact Las Vegas day decides
const own = p => '(' + us.map(u => `${p}_ownerid_value eq ${u.systemuserid}`).join(' or ') + ')';
const rng = p => `${p}createdon ge ${C.mStart}T00:00:00Z and ${p}createdon lt ${add(C.asOf, 2)}T00:00:00Z and `;
const Q = (await all('quotes?$select=quotenumber,name,createdon,totalamount,statecode,cwm_quotetype,cwm_nbdquote,cwm_po,_ownerid_value,_customerid_value&$orderby=createdon&$filter=' + rng('') + own('')))
  .filter(q => { const d = laDay(q.createdon); return d >= C.mStart && d <= C.asOf; });
const D = await all('quotedetails?$select=productname,extendedamount,cwm_invoicedescription,_productid_value,_cwm_independentcontractor_value,_quoteid_value&$filter=' + rng('quoteid/') + own('quoteid/'));
const L = {}; D.forEach(l => (L[l._quoteid_value] = L[l._quoteid_value] || []).push({ p: cl(l.productname || l['_productid_value' + FV]), ic: cl(l['_cwm_independentcontractor_value' + FV]), d: cl(l.cwm_invoicedescription), a: l.extendedamount || 0 }));

const month = new Date(C.mStart + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const RECUR = new RegExp('\\b(monthly|weekly|bi-?weekly|quarterly|semi-?annual|annual|recurring|preventative maintenance|preventive maintenance|in-contract|mat program|month of|times? per week)\\b|\\b(' + month + '|' + month.slice(0, 3) + ')\\b(?!\\.?\\s*\\d)', 'i');
const PROBLEM = /clog|leak|repair|emergenc|diagnos|service call|\bnot (heat|cool|work)|broken|biohazard|feces|auger|toilet|urinal|hot water|electrical|hvac|plumb/i;
const PITCH = /strip (&|and)? ?wax|\bwax|scrub|\bbuff|burnish|refinish|carpet|upholster|clean furniture|deep[- ]clean|detail clean restroom|(power|pressure)[- ]?wash|(wash|clean)\w* windows|windows? (wash|clean)|\bpaint|landscap\w* (upgrade|install|enhance)|mulch|plant (install|replac)|tree (trim|remov)|sealcoat|striping|grout|polish/i;
const hits = (list, s) => (list || []).some(x => s.toLowerCase().includes(x.toLowerCase()));

const seen = [], items = [], review = [], skipped = {};
Q.forEach(q => {
  const no = (q.quotenumber.match(/\d{5,}/) || [''])[0], acct = cl(q['_customerid_value' + FV]), fsm = q['_ownerid_value' + FV];
  const ls = L[q.quoteid] || [], ov = (C.ov || {})[no] || {}, amt = ov.amt != null ? ov.amt : Math.round((q.totalamount || 0) * 100) / 100;
  // the quote name often repeats the account or is only a time stamp; fall back to the service line
  let nm = cl(q.name).split(acct).join(' ').replace(/\b\d{2}-\d{2}-\d{4}( \d{1,2}:\d{2})?/g, ' ').replace(/PO ?#?\d+/gi, ' ').replace(/^[\s,\-–|:]+|[\s,\-–|:]+$/g, '').replace(/\s+/g, ' ');
  const main = ls.slice().sort((a, b) => b.a - a.a)[0] || { p: '', d: '' };
  if (nm.length < 4 || acct.toLowerCase().startsWith(nm.toLowerCase()) || nm.toLowerCase().startsWith(acct.toLowerCase().slice(0, 18))) nm = main.d || main.p || cl(q.name);
  const text = [nm].concat(ls.map(l => l.p + ' ' + l.d)).join(' ; ');
  const hasPd = (C.pd || []).includes(no), po = cl(q.cwm_po).replace(/[^A-Za-z0-9#]/g, '');
  const paid = ls.filter(l => l.a > 0), supply = l => /consumable supplies/i.test(l.p), inh = l => /^in house$/i.test(l.ic);
  const dup = amt > 5 && seen.find(s => s.acct === acct && s.amt === amt && (s.pd || hasPd || s.lost));
  let k, why;
  if (hits(C.skip, acct)) { k = 'N'; why = 'account never counts'; }
  else if (ov.k) { k = ov.k; why = 'set by hand'; }
  else if (dup) { k = 'N'; why = 'copy of ' + dup.no; }
  else if (hasPd) { k = 'P'; why = 'PandaDoc'; }
  else if (amt <= 5) { k = 'N'; why = '$0 to $5'; }
  else if (q.cwm_quotetype !== 2) { k = 'N'; why = 'recurring contract'; }
  else if (paid.length && paid.every(supply)) { k = 'N'; why = 'supply order'; }
  else if (RECUR.test(text)) { k = 'N'; why = 'recurring'; }
  // Robert Krause, Dec 31 2026: jobs that fall in our lap count as service calls, in house handyman included
  else if (po && (q.cwm_nbdquote || hits(C.natl, acct))) { k = 'S'; why = 'national account with a PO'; }
  else if (paid.length && paid.every(l => inh(l) || supply(l))) { k = 'S'; why = 'in house'; }
  else if (PROBLEM.test(text)) { k = 'S'; why = 'problem or request'; }
  else if (PITCH.test(text)) { k = 'P'; why = 'optional work, no PandaDoc'; review.push([no, fsm, acct, cl(nm, 80), amt, k, why]); }
  else { k = 'S'; why = 'best guess'; review.push([no, fsm, acct, cl(nm, 80), amt, k, why]); }
  if (!dup) seen.push({ no, acct, amt, pd: hasPd, lost: q['statecode' + FV] === 'Closed' });
  if (k === 'N') { skipped[why.replace(/ of \d+/, '')] = (skipped[why.replace(/ of \d+/, '')] || 0) + 1; return; }
  const made = laDay(q.createdon);
  items.push([shift(made), k, fsm, cl(acct, 60), cl(nm, 90), amt, no, made, why]);
});
const out = { mStart: C.mStart, asOf: C.asOf, pulled: new Date().toISOString(), crmUser, fsms: C.fsms, lead: C.lead, holidays: (C.holidays || []).filter(h => h.slice(0, 7) === C.mStart.slice(0, 7)), off: C.off || {}, items, review, skipped, pd: C.pd || [], docs: C.docs || [], ov: C.ov || {} };
window.name = JSON.stringify(out);
document.body.innerHTML = ''; const a = document.createElement('article'); a.style.whiteSpace = 'pre-wrap';
a.textContent = ['ITEMS'].concat(items.map(i => [i[1], i[0].slice(5), i[2].split(' ')[0], i[3], i[4], i[5], i[6]].join(' | ')), 'REVIEW', ...review.map(r => r.join(' | ')), 'SKIPPED', JSON.stringify(skipped)).join('\n').replace(/=/g, '~'); document.body.appendChild(a);
return 'user ' + crmUser + ' | quotes ' + Q.length + ' | lines ' + D.length + ' | proposed ' + items.filter(i => i[1] === 'P').length + ' | service ' + items.filter(i => i[1] === 'S').length + ' | review ' + review.length;
})();
