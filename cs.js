/* Firestone — controlled drug log (cs.html). Same kiosk key and PINs as the time clock. Needs internet to save. */
(function () {
  const CFG = window.TC_CONFIG, TC = window.TC;
  const $ = id => document.getElementById(id);
  const V = $('v');
  const ls = (k, d) => { try { const v = localStorage.getItem('tc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const put = (k, v) => { try { localStorage.setItem('tc.' + k, JSON.stringify(v)); } catch (e) {} };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n3 = x => String(Math.round(+x * 1000) / 1000);
  const uuid = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
  const LOCK_MS = 300000;

  const ERR = {
    WRONG_PIN: 'Wrong PIN. · PIN incorrecto.', LOCKED: 'Too many wrong PINs. Wait 15 minutes. · Demasiados intentos. Espere 15 minutos.',
    KIOSK_KEY_INVALID: 'This device is not set up. · Este dispositivo no está configurado.',
    EMPLOYEE_NOT_FOUND: 'Name not active. Tell Dr. Pae. · Nombre no activo.',
    MUST_CHANGE_PIN: 'You still have the starting PIN. Clock in once to choose your own PIN first. · Primero marque su entrada para elegir su PIN.',
    OWNER_PIN_NOT_SET: 'Dr. Pae has no PIN yet. Admin page → Cash drawer → Make setup code, then set it on the tablet under Cash drawer count.',
    NO_CS_ACCESS: 'You are not on the controlled drug list. Ask Dr. Pae. · No está en la lista. Pregunte al Dr. Pae.',
    NOT_STARTED: 'This drug has no starting balance yet. Dr. Pae must enter it first. · Falta el saldo inicial (Dr. Pae).',
    ALREADY_STARTED: 'This drug already has a starting balance.',
    OWNER_ONLY: 'Only Dr. Pae can do this. · Solo el Dr. Pae.',
    BEFORE_START: 'That time is before the online log started. It belongs on the paper log. · Es antes del registro en línea: use el papel.',
    FUTURE: 'The time is in the future. · La hora es futura.',
    NO_DRUG: 'Choose a drug. · Elija un medicamento.', SAME_DRUG_TWICE: 'The same drug is listed twice.',
    NEED_PATIENT: 'Fill in patient name, last name and patient #. · Llene nombre, apellido y número del paciente.',
    NEED_DVM: 'Choose the veterinarian who ordered it. · Elija el veterinario.', NEED_GIVER: 'Choose who gave it. · Elija quién lo administró.',
    BAD_AMOUNT: 'Check the amounts. · Revise las cantidades.', BAD_DATA: 'Something was typed wrong. Check the numbers and dates. · Revise los números y fechas.',
    NEED_WITNESS: 'Wasted drug needs a second person’s PIN, or write why nobody was there. · Se necesita un testigo o una razón.',
    SAME_WITNESS: 'The witness must be someone else. · El testigo debe ser otra persona.',
    WITNESS_WRONG_PIN: 'Witness: wrong PIN. · Testigo: PIN incorrecto.', WITNESS_LOCKED: 'Witness: too many wrong PINs. Wait 15 minutes.',
    WITNESS_MUST_CHANGE_PIN: 'The witness still has the starting PIN and must clock in once first.', WITNESS_EMPLOYEE_NOT_FOUND: 'Witness not active.',
    WITNESS_OWNER_PIN_NOT_SET: 'Dr. Pae has no PIN yet.',
    NEED_REASON: 'Write why the line is wrong. · Escriba por qué está mal.', NEED_NOTE: 'Write what happened. · Escriba qué pasó.',
    NEED_PARTY: 'Fill in the company, its DEA number and address (they are on the invoice).', NEED_LOT: 'Fill in the number of containers and the lot number.',
    ALREADY_VOIDED: 'That line was already cancelled.', CANT_VOID: 'That line can’t be cancelled.', NOT_YOURS: 'Only the person who wrote it, or Dr. Pae, can correct it.'
  };
  const KIND = { start: 'Starting balance', received: 'Received', given: 'Given', takehome: 'Take-home', wasted: 'Wasted', count: 'Count', adjust: 'Balance adjusted', disposed: 'Sent for disposal', void: 'Cancelled line' };

  let key = ls('kioskKey', null), device = ls('device', 'iPad');
  let me = null;      // { id (null = Dr. Pae), pin }
  let H = null;       // home data after sign-in
  let timer = null, dirty = false;

  async function rpc(fn, args) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CFG.SUPABASE_ANON_KEY }, body: JSON.stringify(args) });
      const b = await r.json().catch(() => null);
      if (!r.ok) throw Object.assign(new Error((b && b.message) || 'HTTP ' + r.status), { server: true });
      return b;
    } finally { clearTimeout(t); }
  }
  const auth = () => ({ p_kiosk_key: key, p_employee_id: me.id, p_pin: me.pin, p_device: device });
  const netMsg = e => e.server ? 'Server error: ' + e.message
    : 'NOT SAVED: no internet. Try Save again. If it stays down, write it on paper and enter it here later. · NO SE GUARDÓ: sin internet. Intente otra vez o anótelo en papel.';

  function touch() { clearTimeout(timer); if (me) timer = setTimeout(lock, LOCK_MS); }
  for (const ev of ['pointerdown', 'keydown', 'input']) document.addEventListener(ev, touch, true);
  function lock() { me = null; H = null; dirty = false; clearTimeout(timer); $('lock').classList.add('hidden'); $('who').textContent = 'Registro de medicamentos controlados'; names(); }
  $('lock').onclick = () => { if (!dirty || confirm('Leave without saving? · ¿Salir sin guardar?')) lock(); };
  window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

  /* ---------- device setup, names, PIN ---------- */
  function setup(msg) {
    V.innerHTML = `<div class="k-panel"><h2>Set up this device</h2><p class="muted">Owner only. Enter the kiosk key from the admin page (Settings). Once per device.</p>
      <p><input id="sk" type="password" placeholder="Kiosk key" autocomplete="off" style="width:100%"></p><p><input id="sd" placeholder="Device name (e.g. Surgery tablet)" style="width:100%"></p>
      <p class="cs-err" id="err">${esc(msg || '')}</p><button class="primary" id="go" style="color:#fff">Save</button></div>`;
    $('go').onclick = async () => {
      try {
        const k = $('sk').value.trim(), r = await rpc('kiosk_cs_names', { p_kiosk_key: k });
        if (!r.ok) { $('err').textContent = 'Wrong kiosk key.'; return; }
        key = k; device = $('sd').value.trim() || 'Device'; put('kioskKey', key); put('device', device); names();
      } catch (e) { $('err').textContent = e.server ? netMsg(e) : 'No internet.'; }
    };
  }
  async function names() {
    if (!key) return setup();
    V.innerHTML = '<p class="muted">Loading…</p>';
    let r; try { r = await rpc('kiosk_cs_names', { p_kiosk_key: key }); }
    catch (e) { V.innerHTML = `<div class="cs-card"><p class="cs-err">${esc(e.server ? netMsg(e) : 'No internet. Write it on paper and enter it here later. · Sin internet: anótelo en papel.')}</p><button class="primary" id="again">Try again</button></div>`; $('again').onclick = names; return; }
    if (me) return;
    if (!r.ok) return setup(ERR[r.error]);
    V.innerHTML = `<h1 class="k-h">Tap your name <span>· Toque su nombre</span></h1><div class="k-grid">${r.names.map((p, i) =>
      `<button class="k-name" data-i="${i}"><span class="k-av">${esc(p.name.replace(/,.*/, '').split(/\s+/).map(w => w[0]).slice(0, 2).join(''))}</span><span class="k-nm">${esc(p.name)}</span></button>`).join('')}</div>
      <p class="muted" style="margin-top:18px;font-size:14px">Only people allowed to handle controlled drugs are listed here.</p>`;
    V.querySelectorAll('.k-name').forEach(b => b.onclick = () => pinPad(r.names[+b.dataset.i]));
  }
  function pinPad(p) {
    let pin = '', busy = false;
    V.innerHTML = `<div class="k-panel"><h2>${esc(p.name)}</h2><div class="muted">Enter your PIN · Ingrese su PIN</div><div class="k-pin" id="dots"></div><div class="cs-err" id="err"></div>
      <div class="k-pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map(k => `<button data-k="${k}" class="${k === 'OK' ? 'primary' : k === '⌫' ? 'k-del' : ''}">${k}</button>`).join('')}</div>
      <p><button id="back">Cancel · Cancelar</button></p></div>`;
    const dots = () => { $('dots').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join(''); };
    dots(); $('back').onclick = names;
    V.querySelectorAll('.k-pad button').forEach(b => b.onclick = async () => {
      if (busy) return; const k = b.dataset.k;
      if (k === '⌫') pin = pin.slice(0, -1); else if (k !== 'OK') { if (pin.length < 6) pin += k; }
      else if (pin.length >= 4) {
        busy = true; me = { id: p.id, pin };
        const er = await load(); busy = false;
        if (!er) { $('lock').classList.remove('hidden'); $('who').textContent = H.name; touch(); return home(); }
        me = null; pin = ''; $('err').textContent = er;
      }
      dots();
    });
  }
  async function load() {
    try { const r = await rpc('kiosk_cs_home', auth()); if (!r.ok) return ERR[r.error] || r.error; H = r; return null; } catch (e) { return netMsg(e); }
  }

  /* ---------- home ---------- */
  const started = () => H.drugs.filter(d => d.balance != null);
  const ask = () => !dirty || confirm('Leave without saving? · ¿Salir sin guardar?');
  function home() {
    dirty = false;
    const any = started().length;
    V.innerHTML = `<button class="primary cs-big" id="use" ${any ? '' : 'disabled'}>＋ Log a use<small>Registrar uso</small></button>
      <div class="cs-more">
        <button data-k="received" ${any ? '' : 'disabled'}>Received<small>Recibido</small></button>
        <button data-k="count" ${any ? '' : 'disabled'}>Count<small>Conteo</small></button>
        <button data-k="wasted" ${any ? '' : 'disabled'}>Spill / broken<small>Derrame / roto</small></button>
        ${H.owner ? `<button data-k="adjust" ${any ? '' : 'disabled'}>Adjust balance<small>Dr. Pae only</small></button><button data-k="disposed" ${any ? '' : 'disabled'}>Disposal<small>Dr. Pae only</small></button>` : ''}
      </div>
      <h2 class="cs-h">In the safe <span class="muted">· En la caja fuerte</span></h2>
      <div class="cs-drugs">${H.drugs.map((d, i) => `<button class="cs-drug" data-i="${i}"><span><b>${esc(d.name)}</b><small>${esc(d.schedule)} · ${esc(d.strength)}</small></span>
        <span class="cs-bal ${d.balance < 0 ? 'bad' : ''}">${d.balance == null ? `<small class="warn">${H.owner ? 'Enter starting balance' : 'Not started'}</small>` : `${n3(d.balance)} <small>${d.unit}</small>`}</span></button>`).join('')}</div>`;
    $('use').onclick = () => form('given');
    V.querySelectorAll('.cs-more button').forEach(b => b.onclick = () => form(b.dataset.k));
    V.querySelectorAll('.cs-drug').forEach(b => b.onclick = () => { const d = H.drugs[+b.dataset.i]; if (d.balance != null) lines(d); else if (H.owner) form('start', { drugs: [d.id] }); });
  }

  /* ---------- entry form (all kinds) ---------- */
  const TITLE = { given: ['Log a use', 'Registrar uso'], received: ['Received a delivery', 'Entrega recibida'], count: ['Count the safe', 'Contar la caja fuerte'],
    wasted: ['Spill or broken vial', 'Derrame o frasco roto'], adjust: ['Adjust the balance', ''], disposed: ['Sent to reverse distributor', ''], start: ['Starting balance', ''] };
  const HINT = { count: 'Measure what is really in the safe (opened + sealed). The balance does not change; a difference goes to Dr. Pae.',
    adjust: 'Enter what is really in the safe and why. The difference is written as its own line.',
    start: 'Enter the last balance on this drug’s paper log, after counting that it matches. The paper log stops at this line; keep the paper pages.' };
  const localNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TC.TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return [`${p.year}-${p.month}-${p.day}`, `${p.hour}:${p.minute}`]; };
  // hospital (Pacific) wall time -> exact time, whatever timezone this device is in
  function toISO(d, t) {
    const want = Date.parse(`${d}T${t}:00Z`); if (isNaN(want)) return null;
    let x = want;
    for (let i = 0; i < 2; i++) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TC.TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(x)).map(q => [q.type, q.value]));
      x += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
    }
    return new Date(x).toISOString();
  }

  // pre: { drugs: [ids], patient, old (line being replaced), reason }
  function form(kind, pre = {}) {
    const isUse = kind === 'given', old = pre.old, id = uuid();   // one id per form: pressing Save twice can't double it
    let picked = (pre.drugs || []).slice(), changedTime = !!old;
    const [d0, t0] = old ? [TC.laDate(old.event_at), new Date(old.event_at).toLocaleTimeString('en-GB', { timeZone: TC.TZ, hour: '2-digit', minute: '2-digit' })] : localNow();
    const list = kind === 'start' ? H.drugs.filter(d => d.balance == null) : started();
    const opt = (arr, sel) => arr.map(p => `<option value="${esc(p.id === null ? 'owner' : p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    const w = old || {}, giver = old ? (old.given_by_id || null) : me.id;
    V.innerHTML = `<div class="cs-card"><h2>${TITLE[kind][0]}${TITLE[kind][1] ? ` <span class="k-es" style="font-size:17px">· ${TITLE[kind][1]}</span>` : ''}</h2>
      ${old ? `<div class="cs-warn">Replaces line ${old.line_no} (cancelled when you save). Reason: ${esc(pre.reason)}</div>` : ''}
      ${HINT[kind] ? `<p class="muted" style="margin:6px 0 0">${HINT[kind]}</p>` : ''}
      ${isUse ? `${!old && H.patients.length ? `<div class="cs-chips" id="recent">${H.patients.map((p, i) => `<button data-i="${i}">${esc(p.name)} ${esc(p.last)} · ${esc(p.no)}</button>`).join('')}</div>` : ''}
        <div class="cs-f"><label>Patient name · Paciente<input id="pn" autocomplete="off" autocapitalize="words" value="${esc(w.patient_name)}"></label>
        <label>Last name · Apellido<input id="pl" autocomplete="off" autocapitalize="words" value="${esc(w.client_last_name)}"></label>
        <label class="wide">Patient # · Número<input id="pc" autocomplete="off" value="${esc(w.patient_no)}"></label></div>` : ''}
      ${kind === 'received' || kind === 'disposed' ? `<div class="cs-f"><label class="wide">${kind === 'received' ? 'Supplier' : 'Reverse distributor'}<input id="py" value="${kind === 'received' ? 'Midwest Veterinary Supply' : ''}"></label>
        <label>Their DEA number<input id="pd" autocapitalize="characters" value="${kind === 'received' ? 'RM0178675' : ''}"></label><label>Invoice / form #<input id="pi"></label></div>
        <div style="margin-top:12px"><label>Their address (on the invoice)<input id="pa" value="${kind === 'received' ? esc(ls('csAddr', '')) : ''}"></label></div>` : ''}
      <h3 class="cs-h" style="margin-top:20px">Drug <span class="muted">· Medicamento</span></h3>
      <div class="cs-chips" id="chips">${list.map(d => `<button data-id="${d.id}">${esc(d.name.replace(/ \(.*/, ''))}</button>`).join('')}</div><div id="rows"></div>
      ${isUse ? `<div class="cs-chips"><button id="th" class="${w.kind === 'takehome' ? 'on' : ''}">Take-home (sent home with the client)</button></div><div class="cs-warn ${w.kind === 'takehome' ? '' : 'hidden'}" id="thw">Take-home controlled drugs also need a prescription label and a CURES report within 7 days.</div>
        <div class="cs-f two"><label>Ordered by (DVM)<select id="ob">${H.dvms.map(x => `<option ${x === w.ordered_by ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
        <label>Given by · Administrado por<select id="gb">${opt(H.givers, giver)}</select></label></div>` : ''}
      <div class="cs-f two hidden" id="wit"><label>Waste witness · Testigo<select id="ws"><option value="">Nobody was there</option>${opt(H.staff.filter(p => p.id !== me.id))}</select></label>
        <label id="wpL" class="hidden">Witness PIN · PIN del testigo<input id="wp" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>
        <label id="wnL">Why no witness? · ¿Por qué?<input id="wn"></label></div>
      <div class="cs-f two"><label>Date · Fecha<input id="ed" type="date" value="${d0}"></label><label>Time · Hora<input id="et" type="time" value="${t0}"></label></div>
      <div style="margin-top:12px"><label>${kind === 'adjust' || kind === 'wasted' ? 'What happened? (required)' : 'Note (optional) · Nota'}<input id="nt" value="${esc(w.note)}"></label></div>
      <div class="cs-err" id="err"></div><div class="cs-acts"><button id="cx">Cancel</button><button class="primary" id="sv">Save · Guardar</button></div></div>`;
    window.scrollTo(0, 0);
    let take = w.kind === 'takehome'; const val = {};
    if (old) val[old.drug_id] = { a: n3(old.qty_given), w: +old.qty_wasted ? n3(old.qty_wasted) : '' };
    const field = (d, f, label, attrs = 'inputmode="decimal"') => `<label>${label}<input data-d="${d.id}" data-f="${f}" ${attrs} value="${esc((val[d.id] || {})[f])}" autocomplete="off"></label>`;
    function rows() {
      $('chips').querySelectorAll('button').forEach(b => b.classList.toggle('on', picked.includes(b.dataset.id)));
      $('rows').innerHTML = picked.map(pid => { const d = H.drugs.find(x => x.id === pid), u = d.unit;
        const f = isUse ? `<div class="cs-f two">${field(d, 'a', `Given (${u}) · Dado`)}${take ? '' : field(d, 'w', `Wasted (${u}) · Desechado`)}</div>`
          : kind === 'received' ? `<div class="cs-f">${field(d, 'n', 'Containers', 'inputmode="numeric"')}${field(d, 'a', `Total ${u} received`)}${field(d, 'l', 'Lot #', '')}${field(d, 'x', 'Expires', 'type="date"')}</div>`
          : kind === 'disposed' ? `<div class="cs-f two">${field(d, 'n', 'Containers', 'inputmode="numeric"')}${field(d, 'a', `Total ${u} sent`)}</div>`
          : `<div class="cs-f two">${field(d, 'a', kind === 'wasted' ? `Lost (${u})` : `In the safe now (${u})`)}</div>`;
        return `<div class="cs-line"><div class="cs-line-h"><b>${esc(d.name)} <span class="muted" style="font-weight:500">${esc(d.strength)}</span></b><button data-rm="${d.id}">Remove</button></div>${f}<div class="cs-after" data-after="${d.id}"></div></div>`; }).join('');
      $('rows').querySelectorAll('input').forEach(i => i.oninput = () => { (val[i.dataset.d] = val[i.dataset.d] || {})[i.dataset.f] = i.value; dirty = true; after(); });
      $('rows').querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { picked = picked.filter(x => x !== b.dataset.rm); rows(); });
      after();
    }
    const num = s => { s = String(s == null ? '' : s).trim().replace(',', '.'); return s === '' ? null : /^\d*\.?\d+$|^\d+\.$/.test(s) ? +s : NaN; };
    function after() {
      let waste = kind === 'wasted';
      for (const pid of picked) {
        const d = H.drugs.find(x => x.id === pid), v = val[pid] || {}, a = num(v.a), ww = take ? 0 : num(v.w) || 0;
        if (isUse && ww > 0) waste = true;
        const base = (d.balance || 0) - (old && old.drug_id === pid ? +old.delta : 0);
        const el = V.querySelector(`[data-after="${pid}"]`);
        if (kind === 'start') { el.textContent = ''; continue; }
        const nb = a == null || isNaN(a) ? base : isUse ? base - a - ww : kind === 'received' ? base + a : ['wasted', 'disposed'].includes(kind) ? base - a : base;
        el.innerHTML = kind === 'count' || kind === 'adjust' ? `Log says ${n3(d.balance)} ${d.unit}${a != null && !isNaN(a) ? ` · difference <b>${n3(a - d.balance)}</b>` : ''}`
          : `Balance ${n3(base)} → <b class="${nb < 0 ? 'bad' : ''}">${n3(nb)} ${d.unit}</b>${nb < 0 ? ' <span class="bad">More than the log shows. Check the amount.</span>' : ''}`;
      }
      $('wit').classList.toggle('hidden', !waste); return waste;
    }
    $('chips').querySelectorAll('button').forEach(b => b.onclick = () => {
      if (old) return;   // a replacement is for that one drug
      const x = b.dataset.id; dirty = true; picked = picked.includes(x) ? picked.filter(y => y !== x) : picked.concat(x); rows();
      const i = V.querySelector(`input[data-d="${x}"]`); if (i) i.focus();
    });
    if (isUse) {
      const rc = $('recent'); if (rc) rc.querySelectorAll('button').forEach(b => b.onclick = () => { const p = H.patients[+b.dataset.i]; $('pn').value = p.name; $('pl').value = p.last; $('pc').value = p.no; dirty = true; });
      $('th').onclick = () => { take = !take; $('th').classList.toggle('on', take); $('thw').classList.toggle('hidden', !take); rows(); };
    }
    $('ws').onchange = () => { $('wpL').classList.toggle('hidden', !$('ws').value); $('wnL').classList.toggle('hidden', !!$('ws').value); };
    for (const i of ['ed', 'et']) $(i).onchange = () => { changedTime = true; };
    V.querySelectorAll('.cs-card > .cs-f input, .cs-card > div > label input').forEach(i => i.addEventListener('input', () => { dirty = true; }));
    rows();
    $('cx').onclick = () => { if (ask()) home(); };
    let busy = false;
    $('sv').onclick = async () => {
      if (busy) return; const E = m => { $('err').textContent = m; };
      E('');
      if (!picked.length) return E(ERR.NO_DRUG);
      const k = isUse && take ? 'takehome' : kind, ln = [];
      for (const pid of picked) {
        const v = val[pid] || {}, a = num(v.a), ww = take ? null : num(v.w), c = num(v.n);
        if (a == null || isNaN(a) || (ww != null && isNaN(ww)) || (c != null && !Number.isInteger(c))) return E(ERR.BAD_AMOUNT);
        const o = { drug_id: pid };
        if (isUse) { o.given = a; if (ww) o.wasted = ww; } else if (kind === 'wasted') o.wasted = a;
        else if (kind === 'received' || kind === 'disposed') { o.in = a; if (c) o.containers = c; if (v.l) o.lot = v.l; if (v.x) o.expires = v.x; } else o.counted = a;
        ln.push(o);
      }
      const p = { kind: k, lines: ln, note: $('nt').value };
      if (changedTime) { p.event_at = toISO($('ed').value, $('et').value); if (!p.event_at) return E(ERR.BAD_DATA); }
      if (isUse) Object.assign(p, { patient_name: $('pn').value, client_last_name: $('pl').value, patient_no: $('pc').value, ordered_by: $('ob').value, given_by_id: $('gb').value === 'owner' ? null : $('gb').value });
      if ($('py')) Object.assign(p, { party: $('py').value, party_dea: $('pd').value, party_address: $('pa').value, invoice_no: $('pi').value });
      if (after()) { if ($('ws').value) Object.assign(p, { witness: $('ws').value, witness_pin: $('wp').value }); else p.no_witness_note = $('wn').value; }
      if (old) Object.assign(p, { void_id: old.id, reason: pre.reason });
      const low = [...V.querySelectorAll('.cs-after b.bad')].length;
      if (low && !confirm('This is more than the log says is in the safe. Save anyway? Dr. Pae will be told.')) return;
      busy = true; $('sv').disabled = true;
      try {
        const r = await rpc('kiosk_cs_submit', Object.assign(auth(), { p_client_id: id, p_data: p }));
        if (!r.ok) return E(ERR[r.error] || r.error);
        if (kind === 'received') put('csAddr', p.party_address);
        await saved(r.saved);
      } catch (e) { E(netMsg(e)); }
      finally { busy = false; if ($('sv')) $('sv').disabled = false; }
    };
  }
  async function saved(list) {
    dirty = false;
    V.innerHTML = `<div class="k-panel"><div class="k-check">✓</div><h2>Saved · Guardado</h2><ul class="cs-saved">${list.map(s => `<li><b>${esc(s.drug)}</b><br>${KIND[s.kind]} · line ${s.line} · balance <b>${n3(s.balance)} ${s.unit}</b>${s.diff ? `<br><span class="bad">Count is off by ${n3(s.diff)} ${s.unit}. Tell Dr. Pae today.</span>` : ''}</li>`).join('')}</ul>
      <button class="primary" id="ok" style="color:#fff">Done</button> <button id="out">Lock · Salir</button></div>`;
    $('ok').disabled = true; $('out').onclick = lock;
    const er = await load(); if (!me || !$('ok')) return;
    $('ok').disabled = false; $('ok').onclick = er ? lock : home;
  }

  /* ---------- one drug's log ---------- */
  const when = l => `${TC.laDate(l.event_at).slice(5).replace('-', '/')} ${TC.laTime12(l.event_at)}`;
  const late = l => !['void', 'start'].includes(l.kind) && new Date(l.created_at) - new Date(l.event_at) > 3600e3;
  function describe(l) {
    const by = `Recorded by ${esc(l.recorded_by)}${late(l) ? ` · entered ${TC.laDate(l.created_at).slice(5).replace('-', '/')} ${TC.laTime12(l.created_at)}` : ''}`;
    const head = ['given', 'takehome'].includes(l.kind) ? `${esc(l.patient_name)} ${esc(l.client_last_name)} · #${esc(l.patient_no)}${l.kind === 'takehome' ? ' · TAKE-HOME' : ''}`
      : l.kind === 'void' ? `Cancels line ${l.voids_line}` : l.kind === 'received' ? `Received ${l.containers} · Lot ${esc(l.lot)}` : KIND[l.kind];
    const sub = [l.given_by && `Given by ${esc(l.given_by)}, ordered by ${esc(l.ordered_by)}`, +l.qty_wasted > 0 && `Wasted ${n3(l.qty_wasted)}${l.witness ? `, witness ${esc(l.witness)}` : ''}`,
      l.kind === 'count' && `Counted ${n3(l.counted)}`, l.party && `${esc(l.party)}${l.invoice_no ? ' · Inv ' + esc(l.invoice_no) : ''}`, l.note && esc(l.note), by].filter(Boolean);
    return `<b class="what">${head}</b>${l.voided_by_line ? ` <span class="bad">cancelled, see line ${l.voided_by_line}</span>` : ''}<small>${when(l)}</small>${sub.map(s => `<small>${s}</small>`).join('')}`;
  }
  async function lines(d) {
    let all = [];
    V.innerHTML = `<div class="cs-card"><div class="cs-line-h"><h2>${esc(d.name)}</h2></div><p class="muted" style="margin:0 0 12px">${esc(d.schedule)} · ${esc(d.strength)} · Balance <b>${n3(d.balance)} ${d.unit}</b></p><div id="ents"><p class="muted">Loading…</p></div>
      <p><button id="more" class="hidden">Older lines</button></p><div class="cs-acts"><button id="bk">← Back</button><button class="primary" id="us">＋ Log a use</button></div></div>`;
    $('bk').onclick = home; $('us').onclick = () => form('given', { drugs: [d.id] });
    async function page() {
      try {
        const r = await rpc('kiosk_cs_lines', Object.assign(auth(), { p_drug_id: d.id, p_before: all.length ? all[all.length - 1].line_no : null }));
        if (!$('ents')) return; if (!r.ok) { $('ents').textContent = ERR[r.error] || r.error; return; }
        all = all.concat(r.lines);
        $('ents').innerHTML = all.map((l, i) => `<div class="cs-ent ${l.voided_by_line ? 'voided' : ''}"><span class="no">${l.line_no}</span><div>${describe(l)}${l.can_void ? `<button data-i="${i}">Correct this line</button>` : ''}</div>
          <div class="amt">${+l.delta ? (+l.delta > 0 ? '+' : '−') + n3(Math.abs(l.delta)) : ''}<small>${n3(l.balance_after)} ${d.unit}</small></div></div>`).join('');
        $('ents').querySelectorAll('button').forEach(b => b.onclick = () => correct(d, all[+b.dataset.i]));
        $('more').classList.toggle('hidden', all[all.length - 1].line_no <= 1);
      } catch (e) { if ($('ents')) $('ents').textContent = e.server ? netMsg(e) : 'No internet.'; }
    }
    $('more').onclick = page; page();
  }
  function correct(d, l) {
    const use = ['given', 'takehome'].includes(l.kind), id = uuid();
    V.innerHTML = `<div class="cs-card"><h2>Correct line ${l.line_no}</h2><div class="cs-ent" style="margin:10px 0"><span></span><div>${describe(l)}</div><div class="amt">${n3(l.delta)} ${d.unit}</div></div>
      <p class="muted">Nothing is erased. The old line stays, crossed out, with your reason.</p><label>Why is it wrong? · ¿Por qué está mal?<input id="rs" placeholder="e.g. typed 0.5 instead of 0.3"></label>
      <div class="cs-err" id="err"></div><div class="cs-acts" style="flex-wrap:wrap"><button id="bk">Back</button><button id="cn">Only cancel the line</button>${use ? '<button class="primary" id="fx">Enter it again correctly</button>' : ''}</div></div>`;
    const ok = () => { const r = $('rs').value.trim(); if (r.length < 5) { $('err').textContent = ERR.NEED_REASON; return null; } return r; };
    $('bk').onclick = () => lines(d);
    if (use) $('fx').onclick = () => { const r = ok(); if (r) form('given', { drugs: [d.id], old: l, reason: r }); };
    $('cn').onclick = async () => { const r = ok(); if (!r) return; $('cn').disabled = true;
      try { const x = await rpc('kiosk_cs_submit', Object.assign(auth(), { p_client_id: id, p_data: { kind: 'void', void_id: l.id, reason: r } }));
        if (x.ok) return saved(x.saved); $('err').textContent = ERR[x.error] || x.error; } catch (e) { $('err').textContent = netMsg(e); }
      $('cn').disabled = false; };
  }

  names();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
