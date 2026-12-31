/* Firestone Time Clock — admin: controlled drug log (view, print, CSV, who has access) */
(function () {
  const A = window.ADMIN, TC = window.TC, { sb, esc, fail } = A, $ = id => document.getElementById(id);
  const n3 = x => x == null || x === '' ? '' : String(Math.round(+x * 1000) / 1000);
  let drugs = [], set = {}, rows = [], inited = false;

  async function load() {
    if (!inited) { const t = TC.laDate(new Date()); $('csdFrom').value = t.slice(0, 8) + '01'; $('csdTo').value = t; inited = true; }
    const [d, s, e] = await Promise.all([sb.from('cs_drugs').select('*').order('name'), sb.from('cs_settings').select('*').eq('id', 1).single(),
      sb.from('employees').select('id,display_name,position,active,cs_access').eq('active', true).order('display_name')]);
    if (d.error) { $('csdBal').innerHTML = '<p class="muted">Run sql/11_cs_log.sql first.</p>'; return; }
    if (s.error) return fail(s.error); if (e.error) return fail(e.error);
    drugs = d.data; set = s.data;
    const last = await Promise.all(drugs.map(x => sb.from('cs_log').select('line_no,balance_after,created_at').eq('drug_id', x.id).order('line_no', { ascending: false }).limit(1)));
    const cnt = await Promise.all(drugs.map(x => sb.from('cs_log').select('counted,balance_after,event_at').eq('drug_id', x.id).eq('kind', 'count').order('line_no', { ascending: false }).limit(1)));
    $('csdBal').innerHTML = '<table><tr><th>Drug</th><th>Schedule</th><th class="num">Balance</th><th>Last line</th><th>Last count</th><th></th></tr>' + drugs.map((x, i) => {
      const l = (last[i].data || [])[0], c = (cnt[i].data || [])[0], diff = c ? +c.counted - +c.balance_after : 0;
      return `<tr><td><b>${esc(x.name)}</b><br><span class="muted" style="font-size:13px">${esc(x.strength)} · ${esc(x.container)}</span></td><td>${x.schedule}</td>
        <td class="num ${l && +l.balance_after < 0 ? 'bad' : ''}">${l ? n3(l.balance_after) + ' ' + x.unit : '<span class="warn">Not started</span>'}</td><td>${l ? `#${l.line_no} · ${A.fmtDT(l.created_at)}` : ''}</td>
        <td>${c ? `${TC.laDate(c.event_at)} ${diff ? `<span class="bad">off by ${n3(diff)}</span>` : '<span class="ok">matched</span>'}` : ''}</td>
        <td class="row"><button data-act="${x.id}" data-on="${x.active ? '' : '1'}">${x.active ? 'Hide' : 'Show again'}</button></td></tr>`; }).join('') + '</table>';
    $('csdBal').querySelectorAll('[data-act]').forEach(b => b.onclick = () => call('admin_cs_drug_active', { p_id: b.dataset.act, p_on: !!b.dataset.on }));
    const cur = $('csdDrug').value;
    $('csdDrug').innerHTML = '<option value="">All drugs</option>' + drugs.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join(''); $('csdDrug').value = cur;
    $('csdStaff').innerHTML = '<table>' + e.data.map(p => `<tr><td>${esc(p.display_name)}</td><td class="muted">${esc(p.position || '')}</td><td class="row"><label><input type="checkbox" data-p="${p.id}" ${p.cs_access ? 'checked' : ''}> Can use the log</label></td></tr>`).join('') + '</table>';
    $('csdStaff').querySelectorAll('input').forEach(c => c.onchange = () => call('admin_cs_access', { p_id: c.dataset.p, p_on: c.checked }));
    $('csdDvms').value = set.dvms.join('\n');
    await table();
  }
  async function call(fn, args) { const { error } = await sb.rpc(fn, args); if (error) fail(error); return load(); }
  $('csdDvmSave').onclick = () => call('admin_cs_dvms', { p_dvms: $('csdDvms').value.split('\n') });
  $('csdAdd').onclick = async () => {
    const v = id => $(id).value.trim();
    const { error } = await sb.rpc('admin_cs_add_drug', { p_name: v('cnName'), p_strength: v('cnStr'), p_schedule: v('cnSch'), p_container: v('cnCon'), p_unit: v('cnUnit') });
    if (error) return fail(error);
    for (const i of ['cnName', 'cnStr', 'cnCon']) $(i).value = ''; load();
  };

  // Lines are always read by drug and line number, so a gap or a late entry can't hide.
  async function fetchRows() {
    const out = [], from = $('csdFrom').value, to = $('csdTo').value;
    for (const d of drugs.filter(x => !$('csdDrug').value || x.id === $('csdDrug').value)) {
      let all = [];
      for (let last = 0; ;) {
        const { data, error } = await sb.from('cs_log').select('*').eq('drug_id', d.id).gt('line_no', last).order('line_no').limit(1000);
        if (error) throw error;
        all = all.concat(data); if (data.length < 1000) break; last = data[data.length - 1].line_no;
      }
      const no = Object.fromEntries(all.map(l => [l.id, l.line_no])), by = {};
      all.forEach(l => { if (l.voids) by[l.voids] = l.line_no; });
      all.forEach(l => { l.d = d; l.voidsLine = no[l.voids]; l.voidedBy = by[l.id]; });
      // a line shows if it happened OR was entered in these dates
      out.push(...all.filter(l => [l.event_at, l.created_at].some(t => { const x = TC.laDate(t); return x >= from && x <= to; })));
    }
    return out;
  }
  const dt = t => `${TC.laDate(t).replace(/^(\d+)-(\d+)-(\d+)$/, '$2/$3/$1')} ${TC.laTime12(t)}`;
  const day = t => dt(t).split(' ')[0];
  const late = l => !['void', 'start'].includes(l.kind) && TC.laDate(l.created_at) !== TC.laDate(l.event_at);
  function cells(l) {
    const u = ['given', 'takehome'].includes(l.kind), c = l.containers ? `${l.containers} container${l.containers > 1 ? 's' : ''}` : '';
    const what = u ? l.patient_name : { start: 'START (from paper log)', received: 'RECEIVED ' + c, wasted: 'WASTED (spill / broken)', count: 'COUNT', adjust: 'ADJUSTED to count', disposed: 'TO REVERSE DISTRIBUTOR ' + c, void: `CANCELS line ${l.voidsLine}` }[l.kind];
    const note = [l.voidedBy && `CANCELLED, see line ${l.voidedBy}`, l.kind === 'takehome' && 'TH (take-home)', l.lot && `Lot ${l.lot}${l.expires ? ' exp ' + l.expires : ''}`,
      l.party && `${l.party} (DEA ${l.party_dea}), ${l.party_address}`, l.invoice_no && `Inv ${l.invoice_no}`, l.witness && `Waste witness: ${l.witness}`, l.kind === 'count' && `Counted ${n3(l.counted)}`,
      l.note, late(l) && `Entered ${dt(l.created_at)}`].filter(Boolean).join(' · ');
    return [l.line_no, day(l.kind === 'void' ? l.created_at : l.event_at), what, l.client_last_name, l.patient_no,
      l.kind === 'received' ? n3(l.qty_in) : ['adjust', 'void', 'start'].includes(l.kind) && +l.delta > 0 ? n3(l.delta) : '',
      l.qty_given != null ? n3(l.qty_given) : ['adjust', 'void', 'disposed'].includes(l.kind) && +l.delta < 0 ? n3(-l.delta) : '', n3(l.qty_wasted), n3(l.balance_after), l.ordered_by, l.given_by, l.recorded_by, note];
  }
  const HEAD = ['#', 'Date', 'Patient name', 'Client last name', 'Patient #', 'In (+)', 'Given / out (−)', 'Wasted (−)', 'Balance', 'Ordered by', 'Given by', 'Recorded by', 'Note'];
  const NUM = [5, 6, 7, 8];
  const html = list => '<table class="a-cs"><thead><tr>' + HEAD.map((h, i) => `<th class="${NUM.includes(i) ? 'num' : ''}">${h}</th>`).join('') + '</tr></thead><tbody>' +
    list.map(l => '<tr>' + cells(l).map((c, i) => `<td class="${NUM.includes(i) ? 'num' : ''} ${l.voidedBy && i > 1 && i < 8 ? 'v' : ''}">${esc(c == null ? '' : c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
  const groups = () => drugs.map(d => [d, rows.filter(l => l.drug_id === d.id)]).filter(g => g[1].length);
  async function table() {
    try { rows = await fetchRows(); } catch (e) { return fail(e); }
    $('csdTable').innerHTML = groups().map(([d, l]) => `<h3>${esc(d.name)} <span class="muted" style="font-weight:500">${d.schedule} · ${esc(d.strength)} · ${d.unit}</span></h3>${html(l)}`).join('') || '<p class="muted">No lines in these dates.</p>';
  }
  $('csdLoad').onclick = table;
  $('csdCsv').onclick = async () => {
    await table();
    const q = v => { v = v == null ? '' : String(v); if (/^[=+@-]/.test(v) && isNaN(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    A.download(`controlled_drug_log_${$('csdFrom').value}_to_${$('csdTo').value}.csv`,
      [['Drug', 'Strength', 'Schedule', 'Unit', ...HEAD].join(','), ...rows.map(l => [l.d.name, l.d.strength, l.d.schedule, l.d.unit, ...cells(l)].map(q).join(','))].join('\n'));
  };
  $('csdPrint').onclick = async () => {
    const w = window.open('', '_blank'); if (!w) return alert('Allow pop-ups for this page, then press Print again.');
    await table();
    const pages = groups().map(([d, l]) => `<section><header><div><b>Firestone Animal Hospital</b><br>${esc(set.registrant)}<br>${esc(set.address)}</div><div style="text-align:right"><b>DEA Registration ${esc(set.dea_no)}</b><br>${esc(set.owner_name)}</div></header>
      <h1>Controlled Substance Log: ${esc(d.name)}</h1><p>${d.schedule} · ${esc(d.strength)} · ${esc(d.container)} · amounts in ${d.unit} · ${$('csdFrom').value} to ${$('csdTo').value}</p>${html(l)}
      <footer>Balance = total ${d.unit} in the safe. Lines can't be edited or deleted; corrections are separate lines. Printed ${dt(new Date())}. Reviewed by ______________________ Date ____________</footer></section>`).join('') || '<p>No lines in these dates.</p>';
    w.document.write(`<!doctype html><title>Controlled Substance Log</title><style>@page{size:letter landscape;margin:10mm}body{font:10px/1.35 Arial,sans-serif;color:#000}section{break-after:page}section:last-child{break-after:auto}
      header{display:flex;justify-content:space-between}h1{font-size:15px;margin:10px 0 2px}p{margin:0 0 6px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #777;padding:3px 4px;text-align:left;vertical-align:top}th{background:#eee}
      .num{text-align:right;white-space:nowrap}.v{text-decoration:line-through}tr{break-inside:avoid}thead{display:table-header-group}footer{margin-top:8px}</style>${pages}`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  };
  window.CS_ADMIN = { load };
})();
