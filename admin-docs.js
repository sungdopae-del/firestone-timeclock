/* Owner admin — staff documents e-signed on the iPad */
(function () {
  const A = window.ADMIN, ER = window.ER, sb = A.sb, esc = A.esc;
  const $ = id => document.getElementById(id);
  let T = [], AS = [], SG = [], EV = [];          // templates, assignments, signatures (light), events
  const TO_CONFIRM = /\[TO CONFIRM/i;
  const tById = id => T.find(t => t.id === id);
  const empById = id => A.employees().find(e => e.id === id) || { display_name: '?' };
  const when = d => d ? A.fmtDT(d) : '';

  // Signed HTML came from the iPad: show it only after removing anything active.
  function clean(html) {
    const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    doc.querySelectorAll('script,iframe,object,embed,link,style,meta,form,input,button,textarea,select').forEach(n => n.remove());
    doc.querySelectorAll('*').forEach(n => [...n.attributes].forEach(a => {
      const v = a.value.trim().toLowerCase();
      if (/^on/i.test(a.name) || ((a.name === 'href' || a.name === 'src') && !(v.startsWith('data:image/png;base64,') || v.startsWith('https://'))))
        n.removeAttribute(a.name);
    }));
    return doc.body.firstChild.innerHTML;
  }

  async function load() {
    const [t, a, s, e] = await Promise.all([
      sb.from('doc_templates').select('*').order('sort_order').order('version', { ascending: false }),
      sb.from('doc_assignments').select('id,employee_id,template_id,created_at,employer_signed_at').order('created_at'),
      sb.from('doc_signatures').select('id,assignment_id,employee_id,template_id,typed_name,signed_at,device_label,record_sha256,field_values').order('signed_at'),
      sb.from('esign_events').select('*').order('created_at')
    ]);
    const err = t.error || a.error || s.error || e.error;
    if (err) return A.fail(err);
    T = t.data; AS = a.data; SG = s.data; EV = e.data;
    if (!T.length && window.ESIGN_TEMPLATES && !load.seeding) { load.seeding = true; await seed(); return load(); }
    renderStatus(); renderSigned(); renderTemplates();
  }

  // First visit: publish the starter documents (version 1) through the normal publish function.
  async function seed() {
    for (const t of window.ESIGN_TEMPLATES) {
      const { error } = await sb.rpc('admin_publish_template', { p_code: t.code, p_lang: 'en', p_title: t.title, p_body_html: t.body.trim(),
        p_fields: t.fields || [], p_employer_fields: t.employerFields || [], p_needs_employer_signature: !!t.employerSig,
        p_is_consent: !!t.consent, p_sort_order: t.sort });
      if (error) { A.fail(error); return; }
    }
  }

  function consentState(empId) {
    const evs = [];
    SG.forEach(s => { const t = tById(s.template_id); if (s.employee_id === empId && t && t.is_consent) evs.push({ at: s.signed_at, st: 'signed' }); });
    EV.forEach(e => { if (e.employee_id === empId && e.kind !== 'assignment_cancelled') evs.push({ at: e.created_at, st: e.kind === 'consent_declined' ? 'declined' : 'withdrawn' }); });
    evs.sort((x, y) => new Date(y.at) - new Date(x.at));
    return evs[0] || { st: 'none' };
  }
  const cancelled = id => EV.some(e => e.kind === 'assignment_cancelled' && e.assignment_id === id);
  const signedOf = id => SG.find(s => s.assignment_id === id);

  /* ---------- status by employee ---------- */
  function renderStatus() {
    const codes = [...new Set(T.filter(t => t.active).map(t => t.code))];
    const emps = A.employees().filter(e => e.active);
    if (!emps.length) { $('dxStatus').innerHTML = '<p class="muted">Add employees first (Employees tab).</p>'; return; }
    const head = '<tr><th>Employee</th><th>E-sign consent</th>' + codes.map(c => `<th>${esc(c)}</th>`).join('') + '<th></th></tr>';
    const rows = emps.map(e => {
      const cs = consentState(e.id);
      const csTxt = { signed: '<span class="ok">✓ Agreed</span>', declined: '<span class="warn">Chose paper</span>', withdrawn: '<span class="warn">Withdrew (paper)</span>', none: '<span class="muted">—</span>' }[cs.st];
      const cells = codes.map(code => {
        const mine = AS.filter(a => a.employee_id === e.id && tById(a.template_id) && tById(a.template_id).code === code && !cancelled(a.id));
        const s = mine.map(a => signedOf(a.id)).filter(Boolean).pop();
        if (s) return `<td><button class="k-link" data-view="${s.id}">✓ ${esc(new Date(s.signed_at).toLocaleDateString('en-US', { timeZone: ER.TZ }))}</button></td>`;
        const p = mine.find(a => !signedOf(a.id));
        if (p) return `<td><span class="warn">Waiting</span> <button class="k-link" data-cancel="${p.id}" title="Cancel">✕</button></td>`;
        return '<td class="muted">—</td>';
      }).join('');
      return `<tr><td>${esc(e.display_name)}</td><td>${csTxt}${cs.st === 'signed' ? ` <button class="k-link" data-withdraw="${e.id}" title="Employee asked for paper from now on">record withdrawal</button>` : ''}</td>${cells}
        <td><button class="primary" data-send="${e.id}">Send documents</button></td></tr>`;
    }).join('');
    const hourly = emps.filter(e => e.pay_type !== 'salary_exempt' && !/^test\b/i.test(e.display_name));
    $('dxStatus').innerHTML = (hourly.length > 1 ? `<p><button class="primary" id="dxSendAll">Send to all hourly staff (${hourly.length})</button> <span class="muted">Position and pay come from each employee's record.</span></p>` : '') +
      `<div style="overflow-x:auto"><table>${head}${rows}</table></div>`;
    if ($('dxSendAll')) $('dxSendAll').onclick = () => openSend(null, hourly);
    $('dxStatus').querySelectorAll('[data-send]').forEach(b => b.onclick = () => openSend(empById(b.dataset.send)));
    $('dxStatus').querySelectorAll('[data-view]').forEach(b => b.onclick = () => openView(b.dataset.view));
    $('dxStatus').querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      const r = prompt('Cancel this document for this employee? Write a short reason (kept on record):');
      if (!r) return;
      const { error } = await sb.rpc('admin_cancel_assignment', { p_assignment_id: b.dataset.cancel, p_reason: r });
      if (error) return A.fail(error); load();
    });
    $('dxStatus').querySelectorAll('[data-withdraw]').forEach(b => b.onclick = async () => {
      const n = prompt('The employee withdrew consent to electronic documents. From now on use paper for them. Note (how they told you):');
      if (n === null) return;
      const { error } = await sb.rpc('admin_record_withdrawal', { p_employee_id: b.dataset.withdraw, p_note: n });
      if (error) return A.fail(error); load();
    });
  }

  /* ---------- send documents ---------- */
  let sending = null;
  // Offer / notice values that differ per employee, taken from the Employees record.
  const PER_EMP_KEYS = ['position', 'pay_rate', 'classification', 'rate_by', 'ot_rate'];
  const money = n => '$' + Number(n).toFixed(2);
  function fromRecord(emp) {
    const v = { position: emp.position || '' };
    if (emp.pay_type === 'salary_exempt') {
      v.classification = 'Exempt (salaried)'; v.rate_by = 'Salary';
    } else {
      v.classification = 'Non-exempt (hourly, overtime eligible)'; v.rate_by = 'Hour';
      if (emp.pay_rate != null) {
        v.pay_rate = money(emp.pay_rate) + ' per hour';
        v.ot_rate = money(emp.pay_rate * 1.5) + ' per hour (1.5x); double time ' + money(emp.pay_rate * 2) + ' per hour (2x)';
      }
    }
    return v;
  }
  const busyFor = (emp, tid) => AS.some(a => a.employee_id === emp.id && a.template_id === tid && !cancelled(a.id) && !signedOf(a.id));
  const doneFor = (emp, code) => AS.some(a => a.employee_id === emp.id && tById(a.template_id).code === code && signedOf(a.id));
  function openSend(emp, group) {
    sending = group ? { emp: null, group } : { emp };
    $('dxSendTitle').textContent = group ? `Send documents to all hourly staff (${group.length})` : 'Send documents to ' + emp.display_name;
    const active = T.filter(t => t.active).sort((a, b) => b.is_consent - a.is_consent || a.sort_order - b.sort_order);
    const busy = tid => group ? group.every(e => busyFor(e, tid)) : busyFor(emp, tid);
    const done = code => group ? group.every(e => doneFor(e, code)) : doneFor(emp, code);
    $('dxSendDocs').innerHTML = '<p class="muted" style="margin-top:0">Choose documents:</p>' + active.map(t => {
      const blocked = TO_CONFIRM.test(t.body_html), waiting = busy(t.id), signed = done(t.code);
      const note = blocked ? '<span class="flag">has [TO CONFIRM]: edit it first</span>' : waiting ? '<span class="muted">already waiting</span>' : signed ? '<span class="muted">signed before (send again only if needed)</span>' : (group ? '<span class="muted">skipped for anyone who already has it</span>' : '');
      const on = !blocked && !waiting && !signed;
      return `<label class="d-inline"><input type="checkbox" data-t="${t.id}" ${on ? 'checked' : ''} ${blocked || waiting ? 'disabled' : ''}> ${esc(t.title)} <small class="muted">v${t.version}</small> ${note}</label>`;
    }).join('');
    $('dxSendDocs').querySelectorAll('input').forEach(i => i.onchange = renderOfferFields);
    $('dxSendErr').textContent = '';
    renderOfferFields();
    $('dxSend').showModal();
    setTimeout(() => ownSig.reset(), 50);
  }
  // Hospital-wide values (same for every employee) are remembered on this computer after a send.
  const SHARED_KEYS = ['start_date', 'letter_date', 'schedule', 'expected_hours', 'written_agreement', 'allowances', 'phone', 'payday', 'pay_schedule', 'wc_carrier', 'wc_address', 'wc_phone', 'wc_policy', 'sick_leave', 'disaster', 'benefits'];
  function chosen() { return [...$('dxSendDocs').querySelectorAll('input:checked')].map(i => tById(i.dataset.t)); }
  function renderOfferFields() {
    const ts = chosen();
    const fields = []; ts.forEach(t => (t.employer_fields || []).forEach(f => { if (!fields.find(x => x.key === f.key)) fields.push(f); }));
    const emp = sending.emp, group = sending.group;
    const keep = {}; $('dxOffer').querySelectorAll('[data-k]').forEach(i => { keep[i.dataset.k] = i.value; });
    let shared = {}; try { shared = JSON.parse(localStorage.getItem('tc.sendShared') || '{}'); } catch (e) {}
    SHARED_KEYS.forEach(k => { if (keep[k] == null && shared[k]) keep[k] = shared[k]; });
    if (!shared.written_agreement && keep.written_agreement == null) keep.written_agreement = 'Yes, the Offer Letter, and it contains all rates and bases of pay';
    if (!shared.phone && keep.phone == null) keep.phone = '(562) 928-1341'; // hospital main line
    if (!shared.sick_leave && keep.sick_leave == null) keep.sick_leave = 'Employer provides no less than 40 hours (or 5 days) of paid sick leave at the beginning of each 12-month period'; // owner chose front-load 12/5
    const rec = emp ? fromRecord(emp) : {};
    const shown = group ? fields.filter(f => !PER_EMP_KEYS.includes(f.key)) : fields;
    const perNote = group && fields.some(f => PER_EMP_KEYS.includes(f.key))
      ? '<p class="muted">Position, pay rate, overtime rate and classification are filled in from each employee\'s record: ' +
        group.map(e => { const r = fromRecord(e); return esc(e.display_name) + ' (' + esc(r.position || 'no position') + ', ' + esc(r.pay_rate || 'no pay rate') + ')'; }).join('; ') + '.</p>' : '';
    $('dxOffer').innerHTML = fields.length ? '<h4>Details' + (emp ? ' for ' + esc(emp.display_name) : ' (same for everyone)') + '</h4>' + perNote + shown.map(f => {
      const v = keep[f.key] != null ? keep[f.key] : (rec[f.key] != null && rec[f.key] !== '' ? rec[f.key] : (f.fromEmployee && emp ? (emp[f.fromEmployee] || '') : (f.default || '')));
      const inp = f.type === 'choice'
        ? `<select data-k="${f.key}"><option value=""></option>${f.options.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : `<input data-k="${f.key}" value="${esc(v)}">`;
      return `<label>${esc(f.label)} *</label>${inp}`;
    }).join('') : '';
    const needSig = ts.some(t => t.needs_employer_signature);
    $('dxEmpSig').classList.toggle('hidden', !needSig);
    let saved = null; try { saved = localStorage.getItem('tc.ownerSig'); } catch (e) {}
    $('dxSigReuse').classList.toggle('hidden', !saved);
    if (needSig) setTimeout(() => { if (!ownSig.hasInk()) ownSig.reset(); }, 30);
  }
  $('dxSendCancel').onclick = () => $('dxSend').close();
  $('dxSigClear').onclick = () => ownSig.reset();
  $('dxSigReuse').onclick = () => { try { ownSig.load(localStorage.getItem('tc.ownerSig')); } catch (e) {} };
  $('dxSendGo').onclick = async () => {
    const ts = chosen(); const err = m => { $('dxSendErr').textContent = m; };
    if (!ts.length) return err('Choose at least one document.');
    const vals = {}; $('dxOffer').querySelectorAll('[data-k]').forEach(i => { vals[i.dataset.k] = i.value.trim(); });
    try { const sh = {}; SHARED_KEYS.forEach(k => { if (vals[k]) sh[k] = vals[k]; }); localStorage.setItem('tc.sendShared', JSON.stringify(sh)); } catch (e) {}
    const empty = Object.entries(vals).find(([k, v]) => !v);
    if (empty) return err('Fill in every offer detail.');
    const needSig = ts.some(t => t.needs_employer_signature);
    if (needSig && !ownSig.hasInk()) return err('Sign as the employer in the box.');
    const png = needSig ? ownSig.png() : null;
    if (png && $('dxSigSave').checked) { try { localStorage.setItem('tc.ownerSig', png); } catch (e) {} }
    const targets = sending.group || [sending.emp];
    if (sending.group) {
      const perNeeded = ts.some(t => (t.employer_fields || []).some(f => PER_EMP_KEYS.includes(f.key)));
      const missing = perNeeded ? targets.filter(e => { const r = fromRecord(e); return !r.position || !r.pay_rate; }) : [];
      if (missing.length) return err('Add position and pay rate in the Employees tab first: ' + missing.map(e => e.display_name).join(', '));
    }
    $('dxSendGo').disabled = true;
    let sent = 0;
    try {
      for (const e of targets) {
        const rec = sending.group ? fromRecord(e) : {};
        for (const t of ts) {
          if (sending.group && (busyFor(e, t.id) || doneFor(e, t.code))) continue;
          const ev = {}; (t.employer_fields || []).forEach(f => { ev[f.key] = rec[f.key] != null && sending.group ? rec[f.key] : vals[f.key]; });
          const { error } = await sb.rpc('admin_assign_doc', { p_employee_id: e.id, p_template_id: t.id,
            p_employer_values: ev, p_employer_signature: t.needs_employer_signature ? png : null, p_employer_signer: 'Sung-Do Pae, DVM, President' });
          if (error) { err(e.display_name + ' / ' + t.title + ': ' + error.message + (sent ? ` (${sent} sent before this)` : '')); await load(); return; }
          sent++;
        }
      }
      $('dxSend').close(); load();
    } finally { $('dxSendGo').disabled = false; }
  };

  /* ---------- signed records ---------- */
  function renderSigned() {
    if (!SG.length) { $('dxSigned').innerHTML = '<p class="muted">Nothing signed yet.</p>'; return; }
    $('dxSigned').innerHTML = '<table><tr><th>Signed</th><th>Employee</th><th>Document</th><th>Typed name</th><th>iPad</th><th></th></tr>' +
      SG.slice().reverse().map(s => { const t = tById(s.template_id) || {};
        return `<tr><td>${when(s.signed_at)}</td><td>${esc(empById(s.employee_id).display_name)}</td><td>${esc(t.title)} <small class="muted">v${t.version}</small></td><td>${esc(s.typed_name)}</td><td>${esc(s.device_label)}</td><td><button data-view="${s.id}">View / print</button></td></tr>`; }).join('') + '</table>';
    $('dxSigned').querySelectorAll('[data-view]').forEach(b => b.onclick = () => openView(b.dataset.view));
  }
  async function fullSig(id) {
    const { data, error } = await sb.from('doc_signatures').select('*').eq('id', id).single();
    if (error) throw error;
    const c = data.consent_signature_id && SG.find(s => s.id === data.consent_signature_id);
    return Object.assign(data, { consent_at: c ? c.signed_at : null });
  }
  const recordHtml = s => clean(s.signed_html) + ER.certificate(s);
  let viewing = null;
  async function openView(id) {
    try {
      const s = await fullSig(id); viewing = s;
      $('dxViewTitle').textContent = `${empById(s.employee_id).display_name} · ${(tById(s.template_id) || {}).title || ''}`;
      $('dxVerifyMsg').textContent = '';
      $('dxViewBody').innerHTML = recordHtml(s);
      $('dxView').showModal();
    } catch (e) { A.fail(e); }
  }
  $('dxViewClose').onclick = () => $('dxView').close();
  $('dxPrint').onclick = () => { $('printArea').innerHTML = recordHtml(viewing); $('dxView').close(); setTimeout(() => window.print(), 200); };
  $('dxVerify').onclick = async () => {
    const { data, error } = await sb.rpc('admin_verify_signature', { p_id: viewing.id });
    if (error) return A.fail(error);
    const local = await ER.sha256(viewing.signed_html);
    const ok = data.ok && local === viewing.signed_html_sha256;
    $('dxVerifyMsg').innerHTML = ok ? '<span class="ok">✓ Unchanged since signing. Fingerprint matches.</span>' : '<span class="bad">✗ Fingerprint does NOT match. Keep this record and tell your IT helper.</span>';
  };

  /* ---------- templates ---------- */
  function renderTemplates() {
    const latest = {}; T.forEach(t => { const k = t.code + '/' + t.lang; if (!latest[k] || t.version > latest[k].version) latest[k] = t; });
    const list = Object.values(latest).sort((a, b) => a.sort_order - b.sort_order);
    $('dxTemplates').innerHTML = '<table><tr><th>Document</th><th>Version</th><th>Status</th><th></th></tr>' + list.map(t => {
      const tc = (t.body_html.match(/\[TO CONFIRM[^\]]*\]/gi) || []);
      return `<tr><td>${esc(t.title)} <small class="muted">${esc(t.code)} · ${esc(t.lang)}</small>${tc.length ? '<div class="a-note">' + tc.map(x => `<span class="flag">${esc(x)}</span>`).join(' ') + '</div>' : ''}</td>
        <td>v${t.version} <small class="muted">${when(t.created_at)}</small></td><td>${t.active ? (tc.length ? '<span class="warn">Needs [TO CONFIRM]</span>' : '<span class="ok">Ready</span>') : '<span class="muted">Off</span>'}</td>
        <td class="row"><button data-prev="${t.id}">Preview</button><button data-edit="${t.id}">Edit → new version</button><button data-act="${t.id}">${t.active ? 'Turn off' : 'Turn on'}</button></td></tr>`;
    }).join('') + '</table>';
    $('dxTemplates').querySelectorAll('[data-prev]').forEach(b => b.onclick = () => preview(tById(b.dataset.prev)));
    $('dxTemplates').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEdit(tById(b.dataset.edit)));
    $('dxTemplates').querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const t = tById(b.dataset.act);
      const { error } = await sb.rpc('admin_set_template_active', { p_id: t.id, p_active: !t.active });
      if (error) return A.fail(error); load();
    });
  }
  const sampleEmp = { display_name: 'Sample Employee', legal_name: 'Sample Employee' };
  function sampleDoc(t) {
    const ev = {}; (t.employer_fields || []).forEach(f => { ev[f.key] = f.default || '(' + f.label + ')'; });
    return Object.assign({}, t, { employer_values: ev });
  }
  function preview(t) {
    viewing = null;
    $('dxViewTitle').textContent = 'Preview: ' + t.title + ' v' + t.version;
    $('dxVerifyMsg').textContent = 'This is how the iPad shows it (with sample values).';
    $('dxViewBody').innerHTML = ER.signedHtml(sampleDoc(t), sampleEmp, {});
    $('dxVerify').classList.add('hidden'); $('dxPrint').classList.add('hidden');
    $('dxView').showModal();
    $('dxView').addEventListener('close', () => { $('dxVerify').classList.remove('hidden'); $('dxPrint').classList.remove('hidden'); }, { once: true });
  }
  let editing = null;
  function openEdit(t) {
    editing = t;
    $('dxEditTitle').textContent = `Edit ${t.title} (now v${t.version} → will become v${t.version + 1})`;
    $('dxETitle').value = t.title; $('dxEBody').value = t.body_html;
    $('dxEFields').value = JSON.stringify(t.fields, null, 1); $('dxEEFields').value = JSON.stringify(t.employer_fields, null, 1);
    $('dxEditErr').textContent = ''; $('dxEditPrev').innerHTML = '';
    $('dxEdit').showModal();
  }
  function editedDoc() {
    return Object.assign({}, editing, { title: $('dxETitle').value.trim(), body_html: $('dxEBody').value,
      fields: JSON.parse($('dxEFields').value || '[]'), employer_fields: JSON.parse($('dxEEFields').value || '[]') });
  }
  $('dxEditCancel').onclick = () => $('dxEdit').close();
  $('dxEditPreview').onclick = () => { try { $('dxEditPrev').innerHTML = ER.signedHtml(sampleDoc(editedDoc()), sampleEmp, {}); } catch (e) { $('dxEditErr').textContent = 'Fields JSON error: ' + e.message; } };
  $('dxEditSave').onclick = async () => {
    let d; try { d = editedDoc(); } catch (e) { $('dxEditErr').textContent = 'Fields JSON error: ' + e.message; return; }
    if (!confirm(`Publish ${d.title} as version ${editing.version + 1}? Already-sent copies keep the old text.`)) return;
    const { error } = await sb.rpc('admin_publish_template', { p_code: editing.code, p_lang: editing.lang, p_title: d.title, p_body_html: d.body_html,
      p_fields: d.fields, p_employer_fields: d.employer_fields, p_needs_employer_signature: editing.needs_employer_signature,
      p_is_consent: editing.is_consent, p_sort_order: editing.sort_order });
    if (error) { $('dxEditErr').textContent = error.message; return; }
    $('dxEdit').close(); load();
  };

  /* ---------- export everything (ZIP) ---------- */
  const csv = rows => rows.map(r => r.map(v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
  const safe = s => String(s).replace(/[^A-Za-z0-9 _.-]+/g, '').trim().replace(/\s+/g, '_') || 'x';
  $('dxExport').onclick = async () => {
    const msg = m => { $('dxExportMsg').textContent = m; };
    try {
      msg('Preparing…');
      const css = await fetch('esign.css').then(r => r.text()).catch(() => '');
      const { data, error } = await sb.from('doc_signatures').select('*').order('signed_at');
      if (error) throw error;
      const zip = new JSZip(); const stamp = new Date().toISOString().slice(0, 10);
      const idx = [['signed_at_utc', 'signed_at_pacific', 'employee', 'document', 'code', 'version', 'typed_name', 'device', 'record_sha256', 'signed_html_sha256', 'file']];
      const info = [];
      for (const s of data) {
        const t = tById(s.template_id) || {}, e = empById(s.employee_id);
        const c = s.consent_signature_id && data.find(x => x.id === s.consent_signature_id);
        s.consent_at = c ? c.signed_at : null;
        const file = `${safe(e.display_name)}/${s.signed_at.slice(0, 10)}_${safe(t.code)}_v${t.version}_${s.id.slice(0, 8)}.html`;
        zip.file(file, `<!doctype html><html><head><meta charset="utf-8"><title>${esc(t.title)} - ${esc(e.display_name)}</title><style>body{max-width:800px;margin:24px auto;padding:0 16px}${css}</style></head><body>${clean(s.signed_html)}${ER.certificate(s)}</body></html>`);
        idx.push([s.signed_at, ER.when(s.signed_at), e.display_name, t.title, t.code, t.version, s.typed_name, s.device_label, s.record_sha256, s.signed_html_sha256, file]);
        if (t.code === 'INFO') info.push(Object.assign({ employee: e.display_name, signed_at: s.signed_at }, s.field_values));
      }
      zip.file('index.csv', csv(idx));
      if (info.length) { const keys = [...new Set(info.flatMap(Object.keys))]; zip.file('employee_info_and_emergency_contacts.csv', csv([keys, ...info.map(r => keys.map(k => r[k]))])); }
      zip.file('records.json', JSON.stringify({ exported_at: new Date().toISOString(), signatures: data,
        assignments: AS, events: EV, templates: T }, null, 1));
      zip.file('README.txt', 'Firestone Animal Hospital - signed staff documents export.\r\nEach .html file is one signed record (open in a browser, print to PDF). index.csv lists them with SHA-256 fingerprints. records.json is the full database copy, including document versions.\r\n');
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `firestone_signed_documents_${stamp}.zip`;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      msg(`${data.length} record(s) exported.`);
    } catch (e) { msg(''); A.fail(e); }
  };

  /* ---------- owner signature pad ---------- */
  const ownSig = (function () {
    const c = $('dxSig'); let ctx, drawing = false, ink = false, last = null;
    function reset() {
      const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
      ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14202b'; ink = false;
    }
    function load(png) {
      if (!png) return; reset(); const img = new Image();
      img.onload = () => { const r = c.getBoundingClientRect(); ctx.drawImage(img, 0, 0, r.width, r.height); ink = true; }; img.src = png;
    }
    const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => { e.preventDefault(); c.setPointerCapture(e.pointerId); drawing = true; last = pt(e); ink = true; });
    c.addEventListener('pointermove', e => { if (!drawing) return; const p = pt(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; });
    c.addEventListener('pointerup', () => { drawing = false; });
    return { reset, load, hasInk: () => ink, png: () => c.toDataURL('image/png') };
  })();

  window.DOCS_ADMIN = { load };
})();
