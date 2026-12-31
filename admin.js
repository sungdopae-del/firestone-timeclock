/* Firestone Time Clock — owner admin page */
(function () {
  const CFG = window.TC_CONFIG, TC = window.TC;
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KIND = { in: 'Clock In', meal_start: 'Start Meal', meal_end: 'End Meal', out: 'Clock Out' };
  const DOC_TYPES = ['I-9', 'W-4', 'DE 4', 'LC 2810.5 Notice', 'Offer Letter / At-Will', 'Handbook Acknowledgment',
    'Confidentiality Agreement', 'Emergency Contact', 'Direct Deposit', 'Pamphlet Receipt', 'License / VACSP',
    'Training Record', 'Other'];
  let employees = [];
  let user = null;

  function fail(e) { alert((e && (e.message || e.error_description)) || String(e)); }
  function fmtDT(d) { return d ? `${TC.laDate(d)} ${TC.laTime12(d)}` : ''; }
  function download(name, text) {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function todayLA() { return TC.laDate(new Date()); }
  // shared with admin-docs.js (staff document e-sign tab)
  window.ADMIN = { sb, esc, fail, fmtDT, download, employees: () => employees };

  /* ---------- auth ---------- */
  async function boot() {
    const { data } = await sb.auth.getSession();
    user = data.session && data.session.user;
    if (!user) { $('login').classList.remove('hidden'); $('app').classList.add('hidden'); return; }
    const { data: isAdm, error } = await sb.rpc('is_admin');
    if (error || !isAdm) {
      $('login').classList.remove('hidden'); $('app').classList.add('hidden');
      $('loginErr').textContent = 'This account is not an owner/admin account.';
      await sb.auth.signOut(); return;
    }
    $('login').classList.add('hidden'); $('app').classList.remove('hidden');
    $('who').textContent = user.email; $('userBox').classList.remove('hidden');
    await loadEmployees();
    $('wk').value = TC.weekStart(todayLA());
    $('exFrom').value = TC.weekStart(todayLA()); $('exTo').value = todayLA();
    $('rvFrom').value = TC.addDays(TC.weekStart(todayLA()), -7); $('rvTo').value = TC.addDays(TC.weekStart(todayLA()), -1);
    loadSheet();
  }
  $('loginBtn').onclick = async () => {
    $('loginErr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
    if (error) { $('loginErr').textContent = error.message; return; }
    boot();
  };
  $('password').addEventListener('keydown', e => { if (e.key === 'Enter') $('loginBtn').click(); });
  $('logout').onclick = async () => { await sb.auth.signOut(); location.reload(); };

  /* ---------- tabs ---------- */
  $('nav').querySelectorAll('button').forEach(b => b.onclick = () => {
    $('nav').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    for (const t of ['tSheet', 'tEmp', 'tDocs', 'tReview', 'tCash', 'tCs', 'tExport', 'tSettings']) $(t).classList.toggle('hidden', t !== b.dataset.t);
    if (b.dataset.t === 'tDocs' && window.DOCS_ADMIN) window.DOCS_ADMIN.load();
    if (b.dataset.t === 'tEmp') renderEmployees();
    if (b.dataset.t === 'tExport') loadWeekly();
    if (b.dataset.t === 'tReview') loadReviews();
    if (b.dataset.t === 'tSettings') loadSettings();
    if (b.dataset.t === 'tCash' && window.CASH_ADMIN) window.CASH_ADMIN.load();
    if (b.dataset.t === 'tCs' && window.CS_ADMIN) window.CS_ADMIN.load();
  });

  /* ---------- employees ---------- */
  async function loadEmployees() {
    const { data, error } = await sb.from('employees')
      .select('id,display_name,legal_name,position,pay_type,pay_rate,hired_on,active,notes,must_change_pin,created_at').order('display_name');
    if (error) return fail(error);
    employees = data;
    const opts = employees.map(e => `<option value="${e.id}">${esc(e.display_name)}${e.active ? '' : ' (inactive)'}</option>`).join('');
    $('wkEmp').innerHTML = '<option value="">All</option>' + opts;
    $('xEmp').innerHTML = employees.filter(e => e.active).map(e => `<option value="${e.id}">${esc(e.display_name)}</option>`).join('');
  }
  function renderEmployees() {
    $('empTable').innerHTML = '<tr><th>Name</th><th>Legal name</th><th>Position</th><th>Pay</th><th>Hired</th><th>Status</th><th></th></tr>' +
      employees.map(e => `<tr><td>${esc(e.display_name)}</td><td>${esc(e.legal_name)}</td><td>${esc(e.position)}</td>
        <td>${esc(e.pay_type)}${e.pay_rate != null ? ' · $' + Number(e.pay_rate).toFixed(2) : ''}</td><td>${esc(e.hired_on)}</td><td>${e.active ? 'Active' : '<span class="muted">Inactive</span>'}${e.must_change_pin ? '<br><span class="muted">Starting PIN, not changed yet</span>' : ''}</td>
        <td class="row"><button data-a="edit" data-id="${e.id}">Edit</button><button data-a="pin" data-id="${e.id}">Reset PIN</button><button data-a="docs" data-id="${e.id}">Documents</button></td></tr>`).join('');
    $('empTable').querySelectorAll('button').forEach(b => b.onclick = () => {
      const e = employees.find(x => x.id === b.dataset.id);
      if (b.dataset.a === 'edit') openEmp(e);
      if (b.dataset.a === 'pin') resetPin(e);
      if (b.dataset.a === 'docs') openDocs(e);
    });
  }
  let editing = null;
  function openEmp(e) {
    editing = e || null;
    $('dEmpTitle').textContent = e ? 'Edit ' + e.display_name : 'Add employee';
    $('fName').value = e ? e.display_name : ''; $('fPin').value = '0000';
    $('fRate').value = e && e.pay_rate != null ? e.pay_rate : '';
    $('fLegal').value = e ? e.legal_name || '' : ''; $('fPos').value = e ? e.position || '' : '';
    $('fPay').value = e ? e.pay_type || '' : ''; $('fHired').value = e ? e.hired_on || '' : '';
    $('fNotes').value = e ? e.notes || '' : ''; $('fActive').checked = e ? e.active : true;
    $('fPin').classList.toggle('hidden', !!e); $('fPinLabel').classList.toggle('hidden', !!e);
    $('fEditOnly').classList.toggle('hidden', !e);
    $('fErr').textContent = ''; $('dEmp').showModal();
  }
  $('empAdd').onclick = () => openEmp(null);
  $('fCancel').onclick = () => $('dEmp').close();
  $('fSave').onclick = async () => {
    const name = $('fName').value.trim();
    if (!name) { $('fErr').textContent = 'Name is required.'; return; }
    const n = v => v.trim() || null;
    let r;
    if (!editing) {
      if (!/^\d{4,6}$/.test($('fPin').value)) { $('fErr').textContent = 'PIN must be 4–6 digits.'; return; }
      r = await sb.rpc('admin_add_employee', { p_display_name: name, p_pin: $('fPin').value,
        p_legal_name: n($('fLegal').value), p_position: n($('fPos').value), p_pay_type: $('fPay').value || null,
        p_hired_on: $('fHired').value || null });
    } else {
      r = await sb.rpc('admin_update_employee', { p_id: editing.id, p_display_name: name,
        p_legal_name: n($('fLegal').value), p_position: n($('fPos').value), p_pay_type: $('fPay').value || null,
        p_hired_on: $('fHired').value || null, p_active: $('fActive').checked, p_notes: n($('fNotes').value) });
    }
    if (r.error) { $('fErr').textContent = r.error.message; return; }
    const rateTxt = $('fRate').value.trim();
    const rate = rateTxt === '' ? null : Number(rateTxt);
    const id = editing ? editing.id : r.data;
    if ((rate === null && editing && editing.pay_rate != null) || (rate !== null && rate !== (editing ? Number(editing.pay_rate) : null))) {
      if (rate !== null && !(rate >= 0 && rate < 10000)) { $('fErr').textContent = 'Pay rate must be a number like 20.50'; return; }
      const r2 = await sb.rpc('admin_set_pay_rate', { p_id: id, p_rate: rate });
      if (r2.error) { $('fErr').textContent = r2.error.message; return; }
    }
    $('dEmp').close(); await loadEmployees(); renderEmployees();
  };
  async function resetPin(e) {
    const p = prompt(`Starting PIN for ${e.display_name} (4–6 digits). They will be asked to choose their own PIN at their next clock-in.`, '0000');
    if (p == null) return;
    if (!/^\d{4,6}$/.test(p)) return alert('PIN must be 4–6 digits.');
    const { error } = await sb.rpc('admin_set_pin', { p_id: e.id, p_pin: p });
    if (error) return fail(error);
    alert('PIN reset. ' + e.display_name + ' will choose a new PIN at the next clock-in.');
    await loadEmployees(); renderEmployees();
  }

  /* ---------- documents ---------- */
  let docsEmp = null;
  $('docType').innerHTML = DOC_TYPES.map(t => `<option>${t}</option>`).join('');
  async function openDocs(e) {
    docsEmp = e; $('docsCard').classList.remove('hidden');
    $('docsTitle').textContent = 'Documents — ' + e.display_name;
    const { data, error } = await sb.from('employee_documents').select('*').eq('employee_id', e.id).order('uploaded_at', { ascending: false });
    if (error) return fail(error);
    $('docsTable').innerHTML = '<tr><th>Type</th><th>Signed</th><th>Uploaded</th><th>File</th><th>SHA-256</th><th>Note</th></tr>' +
      (data.length ? data.map(d => `<tr><td>${esc(d.doc_type)}</td><td>${esc(d.signed_on)}</td><td>${fmtDT(d.uploaded_at)}</td>
        <td><button data-p="${esc(d.storage_path)}">Open</button> <span class="muted">${esc(d.title)}</span></td>
        <td><code style="font-size:11px">${esc(d.sha256.slice(0, 16))}…</code></td><td>${esc(d.notes)}</td></tr>`).join('')
        : '<tr><td colspan="6" class="muted">No documents yet.</td></tr>');
    $('docsTable').querySelectorAll('button[data-p]').forEach(b => b.onclick = async () => {
      const w = window.open('', '_blank');
      const { data, error } = await sb.storage.from('employee-docs').createSignedUrl(b.dataset.p, 120);
      if (error) { if (w) w.close(); return fail(error); }
      if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
    });
    $('docsCard').scrollIntoView({ behavior: 'smooth' });
  }
  $('docUpload').onclick = async () => {
    const f = $('docFile').files[0];
    if (!docsEmp || !f) return alert('Choose a file.');
    const buf = await f.arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
    const type = $('docType').value;
    const safe = f.name.replace(/[^A-Za-z0-9._-]/g, '_');
    const path = `${docsEmp.id}/${type.replace(/[^A-Za-z0-9-]/g, '_')}/${Date.now()}_${safe}`;
    const up = await sb.storage.from('employee-docs').upload(path, f, { upsert: false, contentType: f.type || 'application/octet-stream' });
    if (up.error) return fail(up.error);
    const { error } = await sb.from('employee_documents').insert({
      employee_id: docsEmp.id, doc_type: type, title: f.name, storage_path: path, sha256: hash,
      file_size: f.size, mime_type: f.type || null, signed_on: $('docSigned').value || null,
      notes: $('docNote').value.trim() || null, uploaded_by: user.id });
    if (error) return fail(error);
    $('docFile').value = ''; $('docNote').value = '';
    openDocs(docsEmp);
  };

  /* ---------- timesheet ---------- */
  $('wkPrev').onclick = () => { $('wk').value = TC.addDays(TC.weekStart($('wk').value), -7); loadSheet(); };
  $('wkNext').onclick = () => { $('wk').value = TC.addDays(TC.weekStart($('wk').value), 7); loadSheet(); };
  $('wkLoad').onclick = () => { $('wk').value = TC.weekStart($('wk').value); loadSheet(); };

  async function fetchPunches(fromDate, toDate, empId) {
    // a few hours of padding on both sides so overnight shifts pair correctly
    const from = new Date(TC.laToDate(fromDate, '00:00') - 12 * 3600e3).toISOString();
    const to = new Date(+TC.laToDate(TC.addDays(toDate, 1), '00:00') + 12 * 3600e3).toISOString();
    let q = sb.from('effective_punches').select('*').gte('punched_at', from).lt('punched_at', to).order('punched_at');
    if (empId) q = q.eq('employee_id', empId);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  }
  function inRange(d, a, b) { return d >= a && d <= b; }

  async function loadSheet() {
    const start = TC.weekStart($('wk').value || todayLA()), end = TC.addDays(start, 6);
    let punches;
    try { punches = await fetchPunches(start, end, $('wkEmp').value); } catch (e) { return fail(e); }
    const byEmp = new Map();
    for (const p of punches) { if (!byEmp.has(p.employee_id)) byEmp.set(p.employee_id, []); byEmp.get(p.employee_id).push(p); }
    const list = employees.filter(e => (!$('wkEmp').value || e.id === $('wkEmp').value) && (e.active || byEmp.has(e.id)));
    let html = `<p class="a-range"><b>${start}</b> (Sun) to <b>${end}</b> (Sat)</p>`;
    for (const e of list) {
      const ps = byEmp.get(e.id) || [];
      const { rows, orphanFlags } = TC.dailyRows(ps);
      const days = rows.filter(r => inRange(r.date, start, end));
      const tot = days.reduce((a, r) => a + r.worked, 0);
      html += `<div class="card"><div class="a-emp-head"><h3>${esc(e.display_name)}</h3><span class="a-hours${tot > 40 ? ' over' : ''}">${tot.toFixed(2)} h this week${tot > 40 ? ' · over 40 h, weekly OT likely' : ''}</span></div>`;
      html += '<table><tr><th>Date</th><th>First in</th><th>Last out</th><th class="num">Meal min</th><th class="num">Hours</th><th class="num">Reg</th><th class="num">OT 1.5x</th><th class="num">DT 2x</th><th>Flags</th></tr>';
      html += days.map(r => `<tr><td>${r.date}</td><td>${TC.laTime12(r.firstIn)}</td><td>${r.lastOut ? TC.laTime12(r.lastOut) : '<span class="bad">—</span>'}</td>
        <td class="num">${r.mealMinutes}</td><td class="num">${r.worked.toFixed(2)}</td><td class="num">${r.reg.toFixed(2)}</td>
        <td class="num">${r.ot.toFixed(2)}</td><td class="num">${r.dt.toFixed(2)}</td>
        <td>${r.flags.map(f => `<div class="flag">⚠ ${esc(f)}</div>`).join('')}</td></tr>`).join('') ||
        '<tr><td colspan="9" class="muted">No punches.</td></tr>';
      html += '</table>';
      if (orphanFlags.length) html += orphanFlags.map(f => `<div class="flag">⚠ ${esc(f)}</div>`).join('');
      const weekPs = ps.filter(p => inRange(TC.laDate(p.punched_at), start, end));
      if (weekPs.length) {
        html += `<details><summary>Punches (${weekPs.length}) — view or fix</summary><table class="a-punch"><colgroup><col class="c-when"><col class="c-type"><col class="c-src"><col><col class="c-act"></colgroup>
          <tr><th>When</th><th>Type</th><th>Source</th><th>Notes</th><th></th></tr>` +
          weekPs.map(p => `<tr><td>${fmtDT(p.punched_at)}${p.corrected && p.original_punched_at !== p.punched_at ? `<div class="muted" style="font-size:12px">was ${fmtDT(p.original_punched_at)}</div>` : ''}</td>
            <td>${p.voided ? `<span class="tag void">${KIND[p.kind]}</span>` : KIND[p.kind]}</td>
            <td>${esc(p.source)}${p.corrected ? ' <span class="tag fix">corrected</span>' : ''}</td>
            <td style="font-size:13px">${esc(p.correction_notes)}</td>
            <td class="row"><button data-a="retime" data-id="${p.id}">Change time</button>
              <button data-a="${p.voided ? 'restore' : 'void'}" data-id="${p.id}">${p.voided ? 'Restore' : 'Void'}</button></td></tr>`).join('') +
          '</table></details>';
      }
      html += '</div>';
    }
    $('sheet').innerHTML = html;
    loadRejects();
    $('sheet').querySelectorAll('button[data-a]').forEach(b => b.onclick = () => {
      const p = punches.find(x => x.id === b.dataset.id);
      openFix(b.dataset.a, p);
    });
  }

  async function loadRejects() {
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    const { data, error } = await sb.from('punch_rejections').select('*').gte('received_at', since).order('received_at', { ascending: false });
    if (error) { $('rejects').innerHTML = ''; return; }
    const names = Object.fromEntries(employees.map(e => [e.id, e.display_name]));
    const why = { WRONG_PIN: 'wrong PIN', LOCKED: 'PIN locked', EMPLOYEE_NOT_FOUND: 'employee inactive', BAD_IPAD_CLOCK: 'iPad clock was wrong' };
    $('rejects').innerHTML = data.length ? `<div class="card a-reject">
      <b class="warn">Offline punches the server refused (last 14 days)</b>
      <p class="muted" style="font-size:13px;margin:4px 0">These were tapped while the iPad had no internet, then refused when it reconnected. If the person really punched then, confirm with them and use “Add missing punch”.</p>
      <table><tr><th>Employee</th><th>Punch</th><th>iPad time</th><th>Why refused</th></tr>` +
      data.map(r => `<tr><td>${esc(names[r.employee_id] || '?')}</td><td>${KIND[r.kind] || esc(r.kind)}</td><td>${fmtDT(r.client_time)}</td><td>${esc(why[r.error] || r.error)}</td></tr>`).join('') +
      '</table></div>' : '';
  }

  /* ---------- corrections ---------- */
  let fix = null;
  function openFix(action, p) {
    fix = { action, p };
    $('dFixTitle').textContent = action === 'add' ? 'Add a missing punch'
      : `${action === 'retime' ? 'Change time of' : action === 'void' ? 'Void' : 'Restore'} ${p.display_name}'s ${KIND[p.kind]} (${fmtDT(p.punched_at)})`;
    $('xEmpRow').classList.toggle('hidden', action !== 'add');
    $('xTimeRow').classList.toggle('hidden', !(action === 'add' || action === 'retime'));
    const base = p ? p.punched_at : new Date();
    $('xDate').value = TC.laDate(base); $('xTime').value = TC.laTime(base);
    if (action === 'add' && $('wkEmp').value) $('xEmp').value = $('wkEmp').value;
    $('xReason').value = ''; $('xErr').textContent = '';
    $('dFix').showModal();
  }
  $('addPunchBtn').onclick = () => openFix('add', null);
  $('xCancel').onclick = () => $('dFix').close();
  $('xSave').onclick = async () => {
    const reason = $('xReason').value.trim();
    if (reason.length < 5) { $('xErr').textContent = 'Please write a reason (at least 5 characters).'; return; }
    let r;
    const when = () => TC.laToDate($('xDate').value, $('xTime').value).toISOString();
    if (fix.action === 'add') {
      if (!$('xDate').value || !$('xTime').value) { $('xErr').textContent = 'Date and time are required.'; return; }
      r = await sb.rpc('admin_add_punch', { p_employee_id: $('xEmp').value, p_kind: $('xKind').value, p_time: when(), p_reason: reason });
    } else {
      r = await sb.rpc('admin_correct_punch', { p_punch_id: fix.p.id, p_action: fix.action,
        p_new_time: fix.action === 'retime' ? when() : null, p_reason: reason });
    }
    if (r.error) { $('xErr').textContent = r.error.message; return; }
    $('dFix').close(); loadSheet();
  };

  /* ---------- export ---------- */
  $('exRaw').onclick = async () => {
    const { data, error } = await sb.rpc('punch_export_csv', { p_from: $('exFrom').value, p_to: $('exTo').value });
    if (error) return fail(error);
    download(`punches_${$('exFrom').value}_to_${$('exTo').value}.csv`, data);
  };
  $('exDaily').onclick = async () => {
    const a = $('exFrom').value, b = $('exTo').value;
    let punches; try { punches = await fetchPunches(a, b, ''); } catch (e) { return fail(e); }
    const out = [];
    for (const e of employees) {
      const ps = punches.filter(p => p.employee_id === e.id);
      if (!ps.length) continue;
      const { rows, orphanFlags } = TC.dailyRows(ps);
      for (const r of rows.filter(r => inRange(r.date, a, b))) {
        out.push([e.display_name, e.legal_name || '', e.id, r.date, TC.laTime(r.firstIn), r.lastOut ? TC.laTime(r.lastOut) : 'MISSING',
          r.mealMinutes, r.worked.toFixed(2), r.reg.toFixed(2), r.ot.toFixed(2), r.dt.toFixed(2), r.flags.concat(orphanFlags).join('; ')]);
      }
    }
    download(`daily_summary_${a}_to_${b}.csv`, TC.toCsv(
      ['employee', 'legal_name', 'employee_id', 'date', 'first_in', 'last_out', 'meal_minutes', 'hours_worked',
       'regular_est', 'ot_1_5x_daily_est', 'dt_2x_daily_est', 'flags'], out));
  };
  /* ---------- sign-off (staff confirm hours) ---------- */
  $('rvCreate').onclick = async () => {
    $('rvErr').textContent = '';
    const a = $('rvFrom').value, b = $('rvTo').value;
    if (!a || !b || b < a) { $('rvErr').textContent = 'Pick a valid From and To date.'; return; }
    const { error } = await sb.rpc('admin_create_review_request', { p_start: a, p_end: b, p_note: $('rvNote').value.trim() || null });
    if (error) { $('rvErr').textContent = error.message; return; }
    $('rvNote').value = '';
    loadReviews();
  };
  let signoffs = [];
  async function loadReviews() {
    const [{ data: reqs, error: e1 }, { data: sos, error: e2 }] = await Promise.all([
      sb.from('review_requests').select('*').order('created_at', { ascending: false }).limit(12),
      sb.from('timesheet_signoffs').select('id,request_id,employee_id,status,comment,signed_at,device_label,snapshot_sha256').order('signed_at')
    ]);
    if (e1 || e2) return fail(e1 || e2);
    signoffs = sos;
    const names = Object.fromEntries(employees.map(e => [e.id, e.display_name]));
    $('rvList').innerHTML = reqs.length ? reqs.map(r => {
      const mine = sos.filter(x => x.request_id === r.id);
      const signedIds = new Set(mine.map(x => x.employee_id));
      const open = Date.now() - new Date(r.created_at) < 21 * 864e5;
      const waiting = employees.filter(e => e.active && !signedIds.has(e.id));
      const nAgree = mine.filter(x => x.status === 'agree').length, nDis = mine.length - nAgree;
      return `<div class="card"><div class="a-emp-head"><h3>${String(r.period_start).slice(0, 10)} → ${String(r.period_end).slice(0, 10)}</h3>
        <span class="a-hours">${nAgree} confirmed${nDis ? ` · <span class="warn">${nDis} disagree</span>` : ''} · ${waiting.length} waiting${open ? '' : ' (closed)'}</span></div>
        <p class="muted a-note" style="margin:0 0 8px">Sent ${fmtDT(r.created_at)}${r.note ? ' · Note: ' + esc(r.note) : ''}${open ? ' · Open on the iPad for 21 days' : ''}</p>
        <table><tr><th>Employee</th><th>Answer</th><th>Comment</th><th>Signed</th><th></th></tr>` +
        mine.map(x => `<tr><td>${esc(names[x.employee_id] || x.employee_id)}</td>
          <td>${x.status === 'agree' ? '<span class="tag" style="background:var(--ok-soft);color:var(--ok)">✓ Correct</span>' : '<span class="tag fix">⚠ Something is wrong</span>'}</td>
          <td style="white-space:normal">${esc(x.comment)}</td><td>${fmtDT(x.signed_at)}</td>
          <td class="row"><button data-sig="${x.id}">View signature</button></td></tr>`).join('') +
        waiting.map(e => `<tr><td>${esc(e.display_name)}</td><td><span class="tag">Waiting</span></td><td></td><td></td><td></td></tr>`).join('') +
        '</table></div>';
    }).join('') : '<div class="card muted">No requests yet.</div>';
    $('rvList').querySelectorAll('button[data-sig]').forEach(b => b.onclick = () => openSig(b.dataset.sig));
  }
  async function openSig(id) {
    const { data, error } = await sb.from('timesheet_signoffs').select('*').eq('id', id).single();
    if (error) return fail(error);
    const name = (employees.find(e => e.id === data.employee_id) || {}).display_name || '';
    $('dSigTitle').textContent = `${name} — signed ${fmtDT(data.signed_at)}`;
    $('dSigBody').innerHTML = `<p><b>${data.status === 'agree' ? '✓ Correct' : '⚠ Something is wrong'}</b>${data.comment ? ': ' + esc(data.comment) : ''}</p>
      <img src="${esc(data.signature_png)}" alt="signature" style="width:100%;border:1px solid var(--line);border-radius:10px;background:#fff">
      <label>What they saw</label><pre style="white-space:pre-wrap;font-size:13px;background:var(--soft);padding:10px;border-radius:10px">${esc(data.shown_summary)}</pre>
      <p class="muted" style="font-size:12px;word-break:break-all">Device: ${esc(data.device_label)} · SHA-256: ${esc(data.snapshot_sha256)}</p>`;
    $('dSig').showModal();
  }
  $('dSigClose').onclick = () => $('dSig').close();

  async function loadWeekly() {
    const { data, error } = await sb.from('weekly_exports').select('id,period_start,period_end,row_count,sha256,created_at').order('period_start', { ascending: false });
    if (error) return fail(error);
    $('weeklyTable').innerHTML = '<tr><th>Week</th><th class="num">Punches</th><th>Saved</th><th></th></tr>' +
      (data.length ? data.map(w => `<tr><td>${w.period_start} – ${w.period_end}</td><td class="num">${w.row_count}</td><td>${fmtDT(w.created_at)}</td>
        <td><button data-id="${w.id}" data-n="punches_${w.period_start}_to_${w.period_end}.csv">Download</button></td></tr>`).join('')
        : '<tr><td colspan="4" class="muted">None yet. The first one appears the Monday after the first full week.</td></tr>');
    $('weeklyTable').querySelectorAll('button').forEach(b => b.onclick = async () => {
      const { data, error } = await sb.from('weekly_exports').select('csv').eq('id', b.dataset.id).single();
      if (error) return fail(error);
      download(b.dataset.n, data.csv);
    });
  }

  /* ---------- settings ---------- */
  $('kSave').onclick = async () => {
    const k = $('kKey').value;
    if (k.length < 8) return alert('Use at least 8 characters.');
    const { error } = await sb.rpc('admin_set_kiosk_key', { p_key: k });
    if (error) return fail(error);
    $('kKey').value = ''; alert('Kiosk key saved. Enter it once on each iPad.');
  };
  async function loadSettings() {
    const names = Object.fromEntries(employees.map(e => [e.id, e.display_name]));
    const bk = await sb.from('backup_runs').select('*').order('at', { ascending: false }).limit(7);
    $('bkTable').innerHTML = '<tr><th>When</th><th>Result</th></tr>' + (bk.error ? '<tr><td colspan="2" class="muted">Not set up yet.</td></tr>' :
      (bk.data.map(r => `<tr><td>${fmtDT(r.at)}</td><td class="${/^OK/.test(r.status) ? 'ok' : 'warn'}" style="white-space:normal">${esc(r.status)}</td></tr>`).join('') ||
        '<tr><td colspan="2" class="muted">No backups yet.</td></tr>'));
    const pa = await sb.from('pin_attempts').select('*').eq('ok', false).order('attempted_at', { ascending: false }).limit(50);
    if (pa.error) return fail(pa.error);
    $('pinTable').innerHTML = '<tr><th>When</th><th>Employee</th><th>Device</th></tr>' +
      (pa.data.map(a => `<tr><td>${fmtDT(a.attempted_at)}</td><td>${esc(names[a.employee_id])}</td><td>${esc(a.device_label)}</td></tr>`).join('') ||
        '<tr><td colspan="3" class="muted">None.</td></tr>');
    const al = await sb.from('audit_log').select('*').order('at', { ascending: false }).limit(100);
    if (al.error) return fail(al.error);
    $('auditTable').innerHTML = '<tr><th>When</th><th>What</th><th>Details</th></tr>' +
      al.data.map(a => `<tr><td>${fmtDT(a.at)}</td><td>${esc(a.table_name)} ${esc(a.action)}</td>
        <td style="font-size:12px"><code>${esc(JSON.stringify(a.new_data))}</code></td></tr>`).join('');
  }

  boot();
})();
