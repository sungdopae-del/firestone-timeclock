/* Firestone Time Clock — kiosk (iPad) */
(function () {
  const CFG = window.TC_CONFIG;
  const TC = window.TC;
  const $ = id => document.getElementById(id);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('tc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('tc.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  const LABEL = {
    in:         ['Clock In', 'Entrada'],
    meal_start: ['Start Meal', 'Inicio de comida'],
    meal_end:   ['End Meal', 'Fin de comida'],
    out:        ['Clock Out', 'Salida']
  };
  const DONE = {
    in: ['Clocked in', 'Entrada registrada'],
    meal_start: ['Meal started', 'Comida iniciada'],
    meal_end: ['Meal ended', 'Comida terminada'],
    out: ['Clocked out', 'Salida registrada']
  };
  const ERR = {
    WRONG_PIN: 'Wrong PIN · PIN incorrecto',
    LOCKED: 'Too many wrong PINs. Wait 15 minutes or tell the owner. · Demasiados intentos. Espere 15 minutos o avise al dueño.',
    WRONG_ORDER: 'That step does not match your last punch. · Ese paso no coincide con su último registro.',
    EMPLOYEE_NOT_FOUND: 'Name not active. Tell the owner. · Nombre no activo. Avise al dueño.',
    KIOSK_KEY_INVALID: 'This iPad is not set up. Tell the owner. · Este iPad no está configurado.',
    NEED_COMMENT: 'Please write what is wrong. · Escriba qué está mal.',
    BAD_SIGNATURE: 'Please sign again. · Firme otra vez.',
    NO_REQUEST: 'This review was closed. · Esta revisión fue cerrada.',
    WEAK_PIN: 'Too easy to guess (like 1111 or 1234). Pick another. · Muy fácil (como 1111 o 1234). Elija otro.',
    SAME_PIN: 'Pick a PIN different from the starting PIN. · Elija un PIN distinto al inicial.',
    PIN_MISMATCH: 'The two PINs did not match. Start again. · Los PIN no coinciden. Empiece de nuevo.'
  };

  let kioskKey = LS.get('kioskKey', null);
  let deviceLabel = LS.get('device', 'iPad');
  let employees = LS.get('employees', []);  // cached for offline use
  let online = navigator.onLine;
  let sel = null;       // { emp, kind }
  let pin = '';
  let chg = null;       // first-time PIN change: { old, first }
  let idleTimer = null;

  /* ---------- server calls (plain fetch to Supabase RPC) ---------- */
  async function rpc(fn, args) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_ANON_KEY,
                   Authorization: 'Bearer ' + CFG.SUPABASE_ANON_KEY },
        body: JSON.stringify(args)
      });
      const body = await r.json().catch(() => null);
      if (!r.ok) {
        const msg = (body && (body.message || body.hint)) || ('HTTP ' + r.status);
        const e = new Error(msg); e.server = true; throw e;
      }
      return body;
    } finally { clearTimeout(t); }
  }
  function setOnline(v) {
    online = v;
    $('net').textContent = v ? 'Online' : 'Offline · Sin internet';
    $('net').classList.toggle('off', !v);
  }

  /* ---------- offline queue ---------- */
  function queue() { return LS.get('queue', []); }
  function saveQueue(q) { LS.set('queue', q); renderQueueNote(); }
  function rejected() { return LS.get('rejected', []); }
  function renderQueueNote() {
    const q = queue().length, r = rejected().length;
    const n = $('queueNote');
    const msgs = [];
    if (q) msgs.push(`${q} punch(es) saved on this iPad, waiting for internet. · ${q} registro(s) guardado(s), esperando internet.`);
    if (r) msgs.push(`${r} offline punch(es) were refused by the server (e.g. wrong PIN). Owner: check the admin page. · Avise al dueño.`);
    n.textContent = msgs.join('  ');
    n.classList.toggle('hidden', !msgs.length);
  }
  let syncing = false;
  async function syncQueue() {
    if (syncing) return; syncing = true;
    try {
      let q = queue();
      while (q.length) {
        const item = q[0];
        let res;
        try {
          res = await rpc('kiosk_punch', {
            p_kiosk_key: kioskKey, p_employee_id: item.employee_id, p_pin: item.pin,
            p_kind: item.kind, p_client_id: item.client_id, p_client_time: item.client_time,
            p_device: deviceLabel, p_queued: true
          });
          setOnline(true);
        } catch (e) {
          if (e.server) { res = { ok: false, error: e.message }; } else { setOnline(false); break; }
        }
        if (!res.ok) {
          const r = rejected();
          r.push({ name: item.name, kind: item.kind, client_time: item.client_time, error: res.error, at: new Date().toISOString() });
          LS.set('rejected', r);
        }
        q = queue().filter(x => x.client_id !== item.client_id);
        saveQueue(q);
      }
    } finally { syncing = false; }
  }

  const svg = d => `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    in: svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>'),
    meal_start: svg('<path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z"/><path d="M6 2v3M10 2v3M14 2v3"/>'),
    meal_end: svg('<path d="M20 6L9 17l-5-5"/>'),
    out: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>')
  };

  /* ---------- views ---------- */
  function show(id) {
    for (const v of ['vSetup', 'vNames', 'vAction', 'vPin', 'vDone', 'vReview', 'vCash']) $(v).classList.toggle('hidden', v !== id);
    clearTimeout(idleTimer);
    if (id === 'vAction' || id === 'vPin') idleTimer = setTimeout(home, 30000);
    if (id === 'vReview') idleTimer = setTimeout(home, 120000);
    if (id === 'vCash') idleTimer = setTimeout(home, 180000);
  }
  function statusOf(emp) {
    if (!emp.last_kind || emp.last_kind === 'out') return 'out';
    // An open shift older than 16 h counts as a forgotten clock-out (same rule as server)
    if (emp.last_at && Date.now() - new Date(emp.last_at) > 16 * 3600e3) return 'out';
    return emp.last_kind === 'meal_start' ? 'meal' : 'in';
  }
  function allowed(emp) {
    if (!online) return ['in', 'meal_start', 'meal_end', 'out'];
    const s = statusOf(emp);
    return s === 'out' ? ['in'] : s === 'meal' ? ['meal_end'] : ['meal_start', 'out'];
  }
  function badge(emp, withTime = true) {
    if (!online) return '<span class="k-badge"><i></i>Offline</span>';
    const s = statusOf(emp);
    const since = withTime && emp.last_at && s !== 'out' ? `<span class="k-since">since ${TC.laTime12(emp.last_at)}</span>` : '';
    if (s === 'in') {
      // Shared screen: only how long this shift has been going (work time, finished meals taken out)
      const w = emp.shift_start ? (Date.now() - new Date(emp.shift_start)) / 3600e3 - (emp.meal_minutes || 0) / 60 : null;
      const dur = withTime && w != null && w >= 0 && w < 24 ? `<span class="k-since">${TC.hm(w)}</span>` : since;
      return `<span class="k-badge in"><i></i>Working · Trabajando</span>${dur}`;
    }
    if (s === 'meal') return `<span class="k-badge meal"><i></i>On meal · En comida</span>${since}`;
    return '<span class="k-badge"><i></i>Out · Fuera</span>';
  }
  function initials(n) { return String(n).trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase(); }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function renderNames() {
    const g = $('names');
    if (!employees.length) { g.innerHTML = '<p class="muted">No staff yet. The owner adds names on the admin page.</p>'; return; }
    g.innerHTML = employees.map((e, i) =>
      `<button class="k-name s-${online ? statusOf(e) : 'off'}" data-i="${i}"><span class="k-av">${esc(initials(e.display_name))}</span><span class="k-info"><span class="k-nm">${esc(e.display_name)}</span><span class="k-st">${badge(e)}</span></span></button>`).join('');
    g.querySelectorAll('button').forEach(b => b.onclick = () => pickEmp(employees[+b.dataset.i]));
  }
  async function refreshEmployees() {
    if (!kioskKey) return;
    try {
      const list = await rpc('kiosk_employees', { p_kiosk_key: kioskKey });
      employees = list; LS.set('employees', list); setOnline(true);
    } catch (e) {
      if (e.server && /KIOSK_KEY_INVALID/.test(e.message)) { kioskKey = null; LS.set('kioskKey', null); show('vSetup'); return; }
      if (!e.server) setOnline(false);
    }
    if (!$('vNames').classList.contains('hidden')) renderNames();
  }
  function home() { sel = null; pin = ''; chg = null; show('vNames'); renderNames(); if (window.CASH) window.CASH.refresh(); }
  // shared with cash.js (cash drawer count)
  window.KIOSK = { rpc, show, home, esc, key: () => kioskKey, device: () => deviceLabel, employees: () => employees,
                   online: () => online, ERR, weakPin: p => weakPin(p),
                   poke: ms => { clearTimeout(idleTimer); idleTimer = setTimeout(home, typeof ms === 'number' ? ms : 180000); } };

  function pickEmp(emp) {
    sel = { emp };
    $('actName').textContent = emp.display_name;
    const s = statusOf(emp);
    $('actStatus').innerHTML = online ? `<div class="k-st">${badge(emp)}</div>`
      : 'Offline: choose carefully. Your punch is saved on this iPad and sent later. · Sin internet: se enviará después.';
    const ok = allowed(emp);
    $('actions').innerHTML = ['in', 'meal_start', 'meal_end', 'out'].map(k =>
      `<button class="k-act ${k}" data-k="${k}" ${ok.includes(k) ? '' : 'disabled'}>${ICON[k]}<span>${LABEL[k][0]}<small>${LABEL[k][1]}</small></span></button>`).join('');
    $('actions').querySelectorAll('button').forEach(b => b.onclick = () => pickKind(b.dataset.k));
    show('vAction');
  }
  function pickKind(kind) {
    sel.kind = kind; pin = ''; chg = null;
    $('pinHelp').textContent = 'Enter your PIN · Ingrese su PIN';
    $('pinTitle').innerHTML = `${esc(sel.emp.display_name)}<span class="k-pin-kind ${kind}">${LABEL[kind][0]} · ${LABEL[kind][1]}</span>`;
    $('pinErr').textContent = '';
    renderPin(); show('vPin');
  }
  function renderPin() {
    const n = Math.max(4, pin.length);
    $('pinDots').innerHTML = Array.from({ length: n }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join('');
  }
  function buildPad() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    $('pad').innerHTML = keys.map(k => `<button data-k="${k}" class="${k === 'OK' ? 'primary' : k === '⌫' ? 'k-del' : ''}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('');
    $('pad').querySelectorAll('button').forEach(b => b.onclick = () => {
      clearTimeout(idleTimer); idleTimer = setTimeout(home, 30000);
      const k = b.dataset.k;
      if (k === '⌫') pin = pin.slice(0, -1);
      else if (k === 'OK') return chg ? chgNext() : submit();
      else if (pin.length < 6) pin += k;
      renderPin();
    });
  }

  let submitting = false;
  async function submit() {
    if (submitting || pin.length < 4) return;
    submitting = true;
    const item = {
      client_id: (crypto.randomUUID ? crypto.randomUUID() : uuid4()),
      employee_id: sel.emp.id, name: sel.emp.display_name, pin, kind: sel.kind,
      client_time: new Date().toISOString()
    };
    try {
      let res;
      try {
        res = await rpc('kiosk_punch', {
          p_kiosk_key: kioskKey, p_employee_id: item.employee_id, p_pin: item.pin,
          p_kind: item.kind, p_client_id: item.client_id, p_client_time: item.client_time, p_device: deviceLabel
        });
        setOnline(true);
      } catch (e) {
        if (e.server) { $('pinErr').textContent = 'Server error: ' + e.message; return; }
        // No internet: keep it on the iPad
        setOnline(false);
        const q = queue(); q.push(item); saveQueue(q);
        done(item.kind, item.client_time, true);
        return;
      }
      if (!res.ok) {
        pin = ''; renderPin();
        if (res.error === 'MUST_CHANGE_PIN') { startChange(item.pin); return; }
        let m = ERR[res.error] || res.error;
        if (res.error === 'WRONG_PIN' && res.tries_left != null) m += ` (${res.tries_left} left)`;
        $('pinErr').textContent = m;
        if (res.error === 'WRONG_ORDER') { refreshEmployees(); setTimeout(home, 3500); }
        return;
      }
      // update local status right away
      sel.emp.last_kind = item.kind; sel.emp.last_at = res.punched_at;
      if (item.kind === 'in') { sel.emp.shift_start = res.punched_at; sel.emp.meal_minutes = 0; }
      LS.set('employees', employees);
      done(item.kind, res.punched_at, false);
      refreshEmployees();
      const who = sel.emp;
      showMyHours(who, item.pin, item.kind, res.punched_at);
      checkReview(who, item.pin).then(shown => { if (!shown && item.kind === 'in') checkDocs(who, item.pin); });
    } finally { submitting = false; }
  }
  /* ---------- first clock-in: replace the starting PIN ---------- */
  function weakPin(p) {
    if (!/^\d{4,6}$/.test(p) || /^(\d)\1+$/.test(p)) return true;
    const d = [...p].map(Number);
    return d.every((x, i) => i === 0 || x === d[i - 1] + 1) || d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  }
  function chgStep(help, err) {
    pin = ''; renderPin();
    $('pinTitle').innerHTML = `${esc(sel.emp.display_name)}<span class="k-pin-kind new">New PIN · PIN nuevo</span>`;
    $('pinHelp').textContent = help;
    $('pinErr').textContent = err || '';
  }
  function startChange(oldPin) {
    chg = { old: oldPin, first: '' };
    chgStep('First time: choose your own PIN (4–6 digits). · Primera vez: elija su propio PIN (4–6 dígitos).');
  }
  async function chgNext() {
    if (submitting || pin.length < 4) return;
    if (!chg.first) {
      if (weakPin(pin)) return chgStep($('pinHelp').textContent, ERR.WEAK_PIN);
      if (pin === chg.old) return chgStep($('pinHelp').textContent, ERR.SAME_PIN);
      chg.first = pin;
      return chgStep('Enter the same PIN again to confirm. · Ingrese el mismo PIN otra vez.');
    }
    if (pin !== chg.first) { chg.first = ''; return chgStep('Choose your own PIN (4–6 digits). · Elija su propio PIN (4–6 dígitos).', ERR.PIN_MISMATCH); }
    submitting = true;
    let res;
    try {
      res = await rpc('kiosk_change_pin', { p_kiosk_key: kioskKey, p_employee_id: sel.emp.id, p_old_pin: chg.old, p_new_pin: pin, p_device: deviceLabel });
    } catch (e) {
      submitting = false;
      chg.first = '';
      return chgStep('Choose your own PIN (4–6 digits). · Elija su propio PIN (4–6 dígitos).',
        e.server ? 'Server error: ' + e.message : 'No internet. Try again in a moment. · Sin internet. Intente de nuevo.');
    }
    submitting = false;
    if (!res.ok) {
      if (res.error === 'WRONG_PIN' || res.error === 'LOCKED') { const m = ERR[res.error]; pickKind(sel.kind); $('pinErr').textContent = m; return; }
      chg.first = '';
      return chgStep('Choose your own PIN (4–6 digits). · Elija su propio PIN (4–6 dígitos).', ERR[res.error] || res.error);
    }
    // PIN saved: now record the punch they came for, with the new PIN
    chg = null;
    submit();
  }

  function done(kind, at, offline) {
    $('doneMsg').innerHTML = `<div class="k-check">${offline ? '!' : '✓'}</div><div class="k-done-name">${esc(sel.emp.display_name)}</div><div>${DONE[kind][0]} · ${DONE[kind][1]}</div><div class="k-done-time">${TC.laTime12(at)}</div>`;
    $('doneSub').textContent = offline ? 'Saved on this iPad (no internet). It will be sent automatically. · Guardado en el iPad, se enviará automáticamente.' : '';
    $('doneMsg').className = 'k-done ' + (offline ? 'warn' : 'ok');
    $('doneDocs').classList.add('hidden');
    $('doneHours').innerHTML = '';
    if (!offline && kind === 'in') $('doneHours').innerHTML = mealLine(new Date(+new Date(at) + 5 * 3600e3));
    show('vDone');
    clearTimeout(doneTimer);
    doneTimer = setTimeout(home, offline ? 5000 : 3000);
  }
  let doneTimer = null;

  /* ---------- my hours: shown only to the person who just entered their PIN ---------- */
  function mealLine(by) {
    return `<div class="k-meal-by">🍽 If you work more than 5 hours, start your meal by <b>${TC.laTime12(by)}</b><br><span>Si trabaja más de 5 horas, empiece su comida antes de las <b>${TC.laTime12(by)}</b></span></div>`;
  }
  async function showMyHours(emp, empPin, kind, at) {
    const now = new Date();
    const per = TC.payPeriod(TC.laDate(now));
    let res;
    try { res = await rpc('kiosk_my_hours', { p_kiosk_key: kioskKey, p_employee_id: emp.id, p_pin: empPin,
                                             p_from: TC.addDays(per.start, -1), p_to: per.end, p_device: deviceLabel }); }
    catch (e) { return; }
    if (!res || !res.ok || !sel || sel.emp !== emp || $('vDone').classList.contains('hidden')) return;
    const h = TC.myHours(res.punches || [], now, per);
    const md = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
    $('doneHours').innerHTML =
      `<div class="k-hours">
        <div><span>Today · Hoy</span><b>${TC.hm(h.today)}</b></div>
        <div><span>Pay period ${md(per.start)}–${md(per.end)} · Periodo</span><b>${TC.hm(h.period)}</b></div>
        <div class="${h.ot > 0 ? 'ot' : ''}"><span>Overtime · Horas extra</span><b>${TC.hm(h.ot)}</b></div>
      </div>` +
      (h.mealBy && kind !== 'out' ? mealLine(h.mealBy) : '') +
      `<div class="k-hours-note">Estimate. Final hours are on your pay stub. · Estimado. Las horas finales están en su talón de pago.</div>`;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(home, 9000);
  }

  /* ---------- review & sign hours (before payroll) ---------- */
  let review = null;   // { emp, pin, req, status }
  async function checkReview(emp, empPin) {
    let res;
    try { res = await rpc('kiosk_review_get', { p_kiosk_key: kioskKey, p_employee_id: emp.id, p_pin: empPin, p_device: deviceLabel }); }
    catch (e) { return false; }
    if (!res || !res.ok || !res.pending) return false;
    if (!sel || sel.emp !== emp || $('vDone').classList.contains('hidden')) return false; // moved on already
    clearTimeout(doneTimer);
    review = { emp, pin: empPin, req: res, status: null };
    setTimeout(() => openReview(), 1800);
    return true;
  }

  /* ---------- documents waiting: offer them right after clocking in (never blocks the punch) ---------- */
  async function checkDocs(emp, empPin) {
    let res;
    try { res = await rpc('kiosk_docs_get', { p_kiosk_key: kioskKey, p_employee_id: emp.id, p_pin: empPin, p_device: deviceLabel }); }
    catch (e) { return; }
    if (!res || !res.ok || !res.pending || !res.pending.length) return;
    if (['declined', 'withdrawn'].includes(res.consent && res.consent.state)) return; // chose paper
    if (!sel || sel.emp !== emp || $('vDone').classList.contains('hidden')) return;
    clearTimeout(doneTimer);
    const n = res.pending.length;
    $('doneDocs').innerHTML = `<p><b>You have ${n} document${n > 1 ? 's' : ''} to sign.</b> You are on the clock while you read and sign.<br>Tiene ${n} documento${n > 1 ? 's' : ''} por firmar. Se le paga el tiempo que use.</p>` +
      '<div class="k-docs-actions"><button class="primary" id="docsNow">Sign now · Firmar ahora</button><button id="docsLater">Later · Después</button></div>';
    $('doneDocs').classList.remove('hidden');
    $('docsLater').onclick = () => { $('doneDocs').classList.add('hidden'); home(); };
    $('docsNow').onclick = () => {
      try { sessionStorage.setItem('tc.docsHandoff', JSON.stringify({ id: emp.id, name: emp.display_name, pin: empPin, at: Date.now() })); } catch (e) {}
      location.href = 'docs.html';
    };
    doneTimer = setTimeout(() => { $('doneDocs').classList.add('hidden'); home(); }, 30000);
  }
  const md = d => { const [y, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function openReview() {
    const r = review.req;
    const rows = TC.dailyRows(r.punches).rows.filter(x => x.date >= r.period_start && x.date <= r.period_end);
    const total = rows.reduce((a, x) => a + x.worked, 0);
    $('rvPeriod').innerHTML = `<b>${esc(review.emp.display_name)}</b> · ${md(r.period_start)} – ${md(r.period_end)}${r.note ? ' · ' + esc(r.note) : ''}`;
    const fmt = d => d ? TC.laTime12(d) : '—';
    const lines = rows.map(x => {
      const dow = DOW[new Date(x.date + 'T12:00:00').getDay()];
      return { html: `<tr><td>${dow} ${md(x.date)}</td><td>${fmt(x.firstIn)}</td><td>${x.lastOut ? fmt(x.lastOut) : '<span class="bad">missing</span>'}</td><td class="num">${x.mealMinutes} min</td><td class="num"><b>${x.open ? '—' : x.worked.toFixed(2)}</b></td></tr>`,
               text: `${x.date}  in ${fmt(x.firstIn)}  out ${x.lastOut ? fmt(x.lastOut) : 'missing'}  meal ${x.mealMinutes} min  hours ${x.open ? '-' : x.worked.toFixed(2)}` };
    });
    $('rvTable').innerHTML = '<tr><th>Day · Día</th><th>In · Entrada</th><th>Out · Salida</th><th class="num">Meal · Comida</th><th class="num">Hours · Horas</th></tr>' +
      (lines.map(l => l.html).join('') || '<tr><td colspan="5" class="muted">No hours in this period · Sin horas en este periodo</td></tr>') +
      `<tr class="k-rv-total"><td colspan="4">Total</td><td class="num">${total.toFixed(2)} h</td></tr>`;
    review.summary = `Period ${r.period_start} to ${r.period_end}\n` + lines.map(l => l.text).join('\n') + `\nTotal ${total.toFixed(2)} h`;
    review.status = null;
    $('rvAgree').classList.remove('on'); $('rvDisagree').classList.remove('on');
    $('rvComment').value = ''; $('rvComment').classList.add('hidden'); $('rvErr').textContent = '';
    show('vReview');
    sig.reset();
  }
  function pickStatus(s) {
    review.status = s;
    $('rvAgree').classList.toggle('on', s === 'agree');
    $('rvDisagree').classList.toggle('on', s === 'disagree');
    $('rvComment').classList.toggle('hidden', s !== 'disagree');
    if (s === 'disagree') $('rvComment').focus();
    $('rvErr').textContent = '';
  }
  $('rvAgree').onclick = () => pickStatus('agree');
  $('rvDisagree').onclick = () => pickStatus('disagree');
  $('rvLater').onclick = () => { review = null; home(); };
  $('rvClear').onclick = () => sig.reset();
  let sending = false;
  $('rvSend').onclick = async () => {
    if (sending || !review) return;
    if (!review.status) { $('rvErr').textContent = 'Choose Correct or Something is wrong. · Elija Correcto o Hay un error.'; return; }
    if (review.status === 'disagree' && $('rvComment').value.trim().length < 3) { $('rvErr').textContent = 'Please write what is wrong. · Escriba qué está mal.'; return; }
    if (!sig.hasInk()) { $('rvErr').textContent = 'Please sign in the box. · Por favor firme en el cuadro.'; return; }
    sending = true; $('rvSend').disabled = true;
    try {
      const res = await rpc('kiosk_review_sign', {
        p_kiosk_key: kioskKey, p_employee_id: review.emp.id, p_pin: review.pin, p_request_id: review.req.request_id,
        p_status: review.status, p_comment: $('rvComment').value.trim() || null, p_signature: sig.png(),
        p_summary: review.summary, p_device: deviceLabel });
      if (!res.ok) { $('rvErr').textContent = ERR[res.error] || res.error; return; }
      $('doneMsg').innerHTML = `<div class="k-check">✓</div><div class="k-done-name">${esc(review.emp.display_name)}</div><div>Thank you · Gracias</div>`;
      $('doneSub').textContent = review.status === 'agree' ? 'Your hours are confirmed. · Sus horas están confirmadas.' : 'The owner will review your note. · El dueño revisará su nota.';
      $('doneMsg').className = 'k-done ok';
      review = null; show('vDone'); clearTimeout(doneTimer); doneTimer = setTimeout(home, 3500);
    } catch (e) {
      $('rvErr').textContent = 'No internet. Try again later. · Sin internet. Intente más tarde.';
    } finally { sending = false; $('rvSend').disabled = false; }
  };

  /* finger signature pad */
  const sig = (function () {
    const c = $('rvSig'); let ctx, drawing = false, ink = false, last = null;
    function reset() {
      const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
      ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
      ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14202b';
      ink = false;
    }
    const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => { e.preventDefault(); c.setPointerCapture(e.pointerId); drawing = true; last = pt(e);
      ctx.beginPath(); ctx.arc(last[0], last[1], 1.2, 0, 7); ctx.fillStyle = '#14202b'; ctx.fill(); ink = true;
      clearTimeout(idleTimer); idleTimer = setTimeout(home, 120000); });
    c.addEventListener('pointermove', e => { if (!drawing) return; e.preventDefault(); const p = pt(e);
      ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; ink = true; });
    const up = () => { drawing = false; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    return { reset, hasInk: () => ink, png: () => c.toDataURL('image/png') };
  })();
  function uuid4() {
    const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  /* ---------- setup ---------- */
  $('setupBtn').onclick = async () => {
    const k = $('setupKey').value.trim(), d = $('setupDevice').value.trim() || 'iPad';
    $('setupErr').textContent = '';
    try {
      const list = await rpc('kiosk_employees', { p_kiosk_key: k });
      kioskKey = k; deviceLabel = d; employees = list;
      if (!LS.set('kioskKey', k)) { $('setupErr').textContent = 'This browser cannot save settings (private mode?).'; return; }
      LS.set('device', d); LS.set('employees', list);
      $('device').textContent = d; home();
    } catch (e) {
      $('setupErr').textContent = e.server ? 'Wrong kiosk key.' : 'No internet connection.';
    }
  };
  $('actCancel').onclick = home;
  $('pinCancel').onclick = home;

  /* ---------- clock + start ---------- */
  function tick() {
    const n = new Date();
    $('clock').textContent = n.toLocaleTimeString('en-US', { timeZone: TC.TZ, hour: 'numeric', minute: '2-digit' });
    $('today').textContent = n.toLocaleDateString('en-US', { timeZone: TC.TZ, weekday: 'long', month: 'long', day: 'numeric' });
    if (n.getSeconds() === 0 && !$('vNames').classList.contains('hidden')) renderNames();
  }
  $('clinic').textContent = CFG.CLINIC_NAME || '';
  $('device').textContent = deviceLabel;
  buildPad(); tick(); setInterval(tick, 1000);
  window.addEventListener('online', () => { setOnline(true); syncQueue(); refreshEmployees(); });
  window.addEventListener('offline', () => setOnline(false));
  setOnline(online);
  renderQueueNote();
  if (!kioskKey) show('vSetup'); else { home(); refreshEmployees(); syncQueue(); }
  setInterval(() => { syncQueue(); refreshEmployees(); }, 30000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
