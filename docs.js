/* Firestone staff documents — e-sign on the iPad. Uses the time clock's kiosk key. */
(function () {
  const CFG = window.TC_CONFIG, ER = window.ER;
  const $ = id => document.getElementById(id);
  const esc = ER.esc;
  const LS = { get(k, d) { try { const v = localStorage.getItem('tc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } } };
  const kioskKey = LS.get('kioskKey', null);
  const deviceLabel = LS.get('device', 'iPad');
  let employees = LS.get('employees', []);
  let S = null;          // session: { emp, pin, data, queue, idx, done:[] }
  let pin = '', pinEmp = null, idle = null;

  const ERR = {
    WRONG_PIN: 'Wrong PIN · PIN incorrecto',
    LOCKED: 'Too many wrong PINs. Wait 15 minutes or tell the owner. · Demasiados intentos. Espere 15 minutos.',
    WEAK_PIN: 'Too easy to guess (like 1111 or 1234). Pick another. · Muy fácil (como 1111 o 1234). Elija otro.',
    SAME_PIN: 'Pick a PIN different from the starting PIN. · Elija un PIN distinto al inicial.',
    PIN_MISMATCH: 'The two PINs did not match. Start again. · Los PIN no coinciden. Empiece de nuevo.',
    EMPLOYEE_NOT_FOUND: 'Name not active. Tell the owner. · Avise al dueño.',
    KIOSK_KEY_INVALID: 'This iPad is not set up. Tell the owner. · Avise al dueño.',
    NEED_CONSENT: 'Please sign the electronic-records consent first. · Firme primero el consentimiento.',
    NOT_READ: 'Please read to the end first. · Lea hasta el final.',
    NEED_NAME: 'Please type your full name. · Escriba su nombre completo.',
    BAD_SIGNATURE: 'Please sign again. · Firme otra vez.',
    MISSING_FIELD: 'Please fill in every required item (marked *). · Complete todo lo marcado con *.',
    CANCELLED: 'The owner cancelled this document. · El dueño canceló este documento.',
    NOT_FOUND: 'Document not found. Tell the owner. · Avise al dueño.',
    BAD_DOCUMENT: 'Document error. Tell the owner. · Avise al dueño.',
    NEED_EMPLOYER_SIGNATURE: 'The owner has not signed this yet. · El dueño aún no lo firmó.'
  };

  async function rpc(fn, args) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', apikey: CFG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CFG.SUPABASE_ANON_KEY },
        body: JSON.stringify(args) });
      const body = await r.json().catch(() => null);
      if (!r.ok) { const e = new Error((body && (body.message || body.hint)) || 'HTTP ' + r.status); e.server = true; throw e; }
      return body;
    } finally { clearTimeout(t); }
  }
  const netErr = 'No internet. Try again in a moment. · Sin internet. Intente de nuevo.';

  /* ---------- views + idle ---------- */
  const VIEWS = ['vSetup', 'vNames', 'vPin', 'vList', 'vDoc', 'vFinish'];
  function show(id) {
    VIEWS.forEach(v => $(v).classList.toggle('hidden', v !== id));
    window.scrollTo(0, 0); poke();
  }
  function poke() {
    clearTimeout(idle);
    const v = VIEWS.find(x => !$(x).classList.contains('hidden'));
    if (v && v !== 'vNames' && v !== 'vSetup') idle = setTimeout(home, v === 'vDoc' ? 10 * 60e3 : 2 * 60e3);
  }
  ['pointerdown', 'keydown', 'scroll'].forEach(ev => window.addEventListener(ev, poke, { passive: true }));
  function home() { S = null; pin = ''; pinEmp = null; $('printArea').innerHTML = ''; show('vNames'); renderNames(); refreshEmployees(); }

  /* ---------- names + PIN ---------- */
  const initials = n => String(n).trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
  function renderNames() {
    const g = $('names');
    if (!employees.length) { g.innerHTML = '<p class="muted">No staff yet. · Sin personal.</p>'; return; }
    g.innerHTML = employees.map((e, i) => `<button class="k-name" data-i="${i}"><span class="k-av">${esc(initials(e.display_name))}</span><span class="k-info"><span class="k-nm">${esc(e.display_name)}</span></span></button>`).join('');
    g.querySelectorAll('button').forEach(b => b.onclick = () => askPin(employees[+b.dataset.i]));
  }
  async function refreshEmployees() {
    try { employees = await rpc('kiosk_employees', { p_kiosk_key: kioskKey }); if (!$('vNames').classList.contains('hidden')) renderNames(); } catch (e) {}
  }
  const PIN_HELP = 'Enter your PIN · Ingrese su PIN';
  function askPin(emp) { pinEmp = emp; pin = ''; chg = null; $('pinTitle').textContent = emp.display_name; $('pinHelp').textContent = PIN_HELP; $('pinErr').textContent = ''; renderPin(); show('vPin'); }
  /* ---------- first time: replace the starting PIN here (no clock-in needed) ---------- */
  let chg = null; // { old, first }
  function weakPin(p) {
    if (!/^\d{4,6}$/.test(p) || /^(\d)\1+$/.test(p)) return true;
    const d = [...p].map(Number);
    return d.every((x, i) => i === 0 || x === d[i - 1] + 1) || d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  }
  function chgStep(help, err) { pin = ''; renderPin(); $('pinHelp').textContent = help; $('pinErr').textContent = err || ''; }
  const CHOOSE = 'First time: choose your own PIN (4–6 digits). You will use it for the time clock too. · Primera vez: elija su propio PIN (4–6 dígitos). También lo usará en el reloj.';
  async function chgNext() {
    if (busy || pin.length < 4) return;
    if (!chg.first) {
      if (weakPin(pin)) return chgStep(CHOOSE, ERR.WEAK_PIN);
      if (pin === chg.old) return chgStep(CHOOSE, ERR.SAME_PIN);
      chg.first = pin;
      return chgStep('Enter the same PIN again to confirm. · Ingrese el mismo PIN otra vez.');
    }
    if (pin !== chg.first) { chg.first = ''; return chgStep(CHOOSE, ERR.PIN_MISMATCH); }
    busy = true; let res;
    try { res = await rpc('kiosk_change_pin', { p_kiosk_key: kioskKey, p_employee_id: pinEmp.id, p_old_pin: chg.old, p_new_pin: pin, p_device: deviceLabel }); }
    catch (e) { busy = false; chg.first = ''; return chgStep(CHOOSE, e.server ? 'Server error: ' + e.message : netErr); }
    busy = false;
    if (!res.ok) {
      if (res.error === 'WRONG_PIN' || res.error === 'LOCKED') { const m = ERR[res.error]; askPin(pinEmp); $('pinErr').textContent = m; return; }
      chg.first = ''; return chgStep(CHOOSE, ERR[res.error] || res.error);
    }
    chg = null; $('pinHelp').textContent = PIN_HELP;
    login(); // pin now holds the new PIN
  }
  function renderPin() { $('pinDots').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join(''); }
  function buildPad() {
    $('pad').innerHTML = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map(k => `<button data-k="${k}" class="${k === 'OK' ? 'primary' : k === '⌫' ? 'k-del' : ''}">${k}</button>`).join('');
    $('pad').querySelectorAll('button').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (k === '⌫') pin = pin.slice(0, -1); else if (k === 'OK') return chg ? chgNext() : login(); else if (pin.length < 6) pin += k;
      renderPin();
    });
  }
  let busy = false;
  async function login() {
    if (busy || pin.length < 4) return; busy = true;
    try {
      const res = await rpc('kiosk_docs_get', { p_kiosk_key: kioskKey, p_employee_id: pinEmp.id, p_pin: pin, p_device: deviceLabel });
      if (!res.ok && res.error === 'MUST_CHANGE_PIN') { chg = { old: pin, first: '' }; chgStep(CHOOSE); return; }
      if (!res.ok) { pin = ''; renderPin(); $('pinErr').textContent = ERR[res.error] || res.error; return; }
      S = { emp: pinEmp, pin, data: res, done: [] };
      renderList();
    } catch (e) { $('pinErr').textContent = e.server ? 'Server error: ' + e.message : netErr; }
    finally { busy = false; }
  }
  async function reload() {
    const res = await rpc('kiosk_docs_get', { p_kiosk_key: kioskKey, p_employee_id: S.emp.id, p_pin: S.pin, p_device: deviceLabel });
    if (!res.ok) throw Object.assign(new Error(ERR[res.error] || res.error), { server: true });
    S.data = res;
  }

  /* ---------- list ---------- */
  function queueOf() {
    const d = S.data, st = d.consent.state;
    const consentDoc = d.pending.find(p => p.is_consent);
    const others = d.pending.filter(p => !p.is_consent);
    if (st === 'signed') return others;
    if (consentDoc && st !== 'withdrawn') return [consentDoc, ...others];
    return [];
  }
  function renderList() {
    const d = S.data, st = d.consent.state, q = queueOf();
    $('listName').textContent = S.emp.display_name;
    let msg = '';
    if (st === 'declined' && !q.length) msg = '<p class="d-note">You chose paper. The owner will give you paper copies. · Usted eligió papel.</p>';
    else if (st === 'declined') msg = '<p class="d-note">Earlier you chose paper. If you changed your mind, you can read the consent again below. · Antes eligió papel.</p>';
    else if (st === 'withdrawn') msg = '<p class="d-note">You chose paper for documents. Ask the owner. · Usted eligió papel. Pregunte al dueño.</p>';
    else if (!q.length) msg = '<p class="d-note ok">Nothing to sign right now. · No hay nada que firmar.</p>';
    else msg = `<p class="d-note">You have <b>${q.length}</b> document(s) to read and sign. Take your time and read each one to the end. · Tiene ${q.length} documento(s). Lea cada uno hasta el final.</p>`;
    $('listMsg').innerHTML = msg;
    $('listPending').innerHTML = q.length ? '<ol class="d-items">' + q.map(p => `<li><span>${esc(p.title)}</span><small>To sign · Por firmar</small></li>`).join('') + '</ol>' : '';
    const signed = d.signed || [];
    $('listSigned').innerHTML = signed.length ? '<h3 class="d-sub">Signed · Firmados</h3><ul class="d-items done">' +
      signed.map(s => `<li><span>✓ ${esc(s.title)}</span><button class="k-link" data-id="${s.signature_id}">Print copy · Imprimir</button></li>`).join('') + '</ul>' : '';
    $('listSigned').querySelectorAll('button[data-id]').forEach(b => b.onclick = () => printCopies([b.dataset.id]));
    $('listStart').classList.toggle('hidden', !q.length);
    show('vList');
  }
  $('listDone').onclick = home;
  $('listStart').onclick = () => { S.queue = queueOf(); S.idx = 0; S.total = S.queue.length; S.base = S.done.length; openDoc(); };

  /* ---------- one document ---------- */
  let doc = null, values = {}, readEnd = false, openedAt = null, observer = null;
  function fieldHtml(f) {
    const req = f.required ? ' <b class="bad">*</b>' : '';
    const id = 'f_' + f.key;
    if (f.type === 'check') return `<label class="d-check"><input type="checkbox" id="${id}"> <span>${esc(f.label)}${req}</span></label>`;
    if (f.type === 'checks') return `<fieldset class="d-fs"><legend>${esc(f.label)}${req}</legend>` + (f.options || []).map((o, i) =>
      `<label class="d-check"><input type="checkbox" name="${id}" value="${esc(o)}"> <span>${esc(o)}</span></label>`).join('') + '</fieldset>';
    if (f.type === 'choice') return `<fieldset class="d-fs"><legend>${esc(f.label)}${req}</legend><div class="d-pills">` + (f.options || []).map(o =>
      `<label class="d-pill"><input type="radio" name="${id}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('') + '</div></fieldset>';
    if (f.type === 'date') { // English month/day/year menus (the iPad's own date picker follows its system language)
      const M = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      const y0 = new Date().getFullYear();
      const opt = (v, t) => `<option value="${v}">${t}</option>`;
      return `<fieldset class="d-fs"><legend>${esc(f.label)}${req}</legend><div class="d-date">` +
        `<select id="${id}_m" aria-label="Month">${opt('', 'Month · Mes')}${M.map((m, i) => opt(String(i + 1).padStart(2, '0'), m)).join('')}</select>` +
        `<select id="${id}_d" aria-label="Day">${opt('', 'Day · Día')}${Array.from({ length: 31 }, (_, i) => opt(String(i + 1).padStart(2, '0'), i + 1)).join('')}</select>` +
        `<select id="${id}_y" aria-label="Year">${opt('', 'Year · Año')}${Array.from({ length: 85 }, (_, i) => opt(y0 - 14 - i, y0 - 14 - i)).join('')}</select>` +
        `</div></fieldset>`;
    }
    const type = { tel: 'tel', email: 'email' }[f.type] || 'text';
    if (f.type === 'textarea') return `<label class="d-lbl">${esc(f.label)}${req}<textarea id="${id}" rows="2"></textarea></label>`;
    return `<label class="d-lbl">${esc(f.label)}${req}<input id="${id}" type="${type}" autocomplete="off"></label>`;
  }
  function readFields() {
    const v = {};
    for (const f of doc.fields || []) {
      const id = 'f_' + f.key;
      if (f.type === 'check') v[f.key] = $(id).checked ? 'yes' : '';
      else if (f.type === 'checks') v[f.key] = [...document.querySelectorAll(`input[name="${id}"]:checked`)].map(x => x.value).join('; ');
      else if (f.type === 'choice') { const c = document.querySelector(`input[name="${id}"]:checked`); v[f.key] = c ? c.value : ''; }
      else if (f.type === 'date') {
        const m = $(id + '_m').value, d = $(id + '_d').value, y = $(id + '_y').value;
        const ok = m && d && y && new Date(+y, +m - 1, +d).getDate() === +d; // rejects e.g. February 31
        v[f.key] = ok ? `${y}-${m}-${d}` : '';
      }
      else v[f.key] = $(id).value.trim();
    }
    return v;
  }
  function openDoc() {
    doc = S.queue[S.idx]; values = {}; readEnd = false; openedAt = new Date().toISOString();
    const n = Math.min(S.done.length - S.base + 1, S.total);
    $('docStep').textContent = `Document ${n} of ${S.total} · Documento ${n} de ${S.total}`;
    $('docTitle').textContent = doc.title;
    $('docBody').innerHTML = ER.fill(doc.body_html, doc, S.data.employee);
    const fs = doc.fields || [];
    $('docFields').innerHTML = fs.length ? '<h3>Please fill in · Complete por favor</h3>' + fs.map(fieldHtml).join('') : '';
    $('docFields').classList.toggle('hidden', !fs.length);
    $('typedName').value = '';
    $('docErr').textContent = '';
    $('docPaper').classList.toggle('hidden', !doc.is_consent);
    $('signLegal').textContent = doc.is_consent
      ? 'By signing, I agree to use electronic records and signatures as described above. · Al firmar, acepto usar documentos y firmas electrónicas.'
      : 'By signing, I confirm I read this whole document, and my electronic signature has the same effect as my handwritten signature. · Al firmar, confirmo que leí todo el documento.';
    setRead(false);
    show('vDoc');
    sig.reset();
    // Same person, same visit: reuse the name and signature drawn on an earlier document.
    // Each document still needs reading to the end and its own Sign tap.
    $('sigReuseNote').classList.toggle('hidden', !S.sigPng);
    if (S.sigPng) { $('typedName').value = S.sigName || ''; setTimeout(() => sig.load(S.sigPng), 30); }
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setRead(true); }, { threshold: 0 });
    observer.observe($('docEnd'));
  }
  function setRead(v) {
    readEnd = readEnd || v;
    $('docSignBtn').disabled = !readEnd;
    $('scrollHint').classList.toggle('hidden', readEnd);
  }
  $('sigClear').onclick = () => { sig.reset(); $('sigReuseNote').classList.add('hidden'); };
  $('docExit').onclick = () => { if (observer) observer.disconnect(); afterDoc(true); };
  $('docPaper').onclick = async () => {
    try {
      const r = await rpc('kiosk_docs_decline', { p_kiosk_key: kioskKey, p_employee_id: S.emp.id, p_pin: S.pin, p_device: deviceLabel });
      if (!r.ok) { $('docErr').textContent = ERR[r.error] || r.error; return; }
      await reload(); finish('paper');
    } catch (e) { $('docErr').textContent = netErr; }
  };
  let signing = false;
  $('docSignBtn').onclick = async () => {
    if (signing) return;
    const err = m => { $('docErr').textContent = m; };
    if (!readEnd) return err(ERR.NOT_READ);
    values = readFields();
    const miss = (doc.fields || []).find(f => f.required && !String(values[f.key] || '').trim());
    if (miss) { err(ERR.MISSING_FIELD); const el = $('f_' + miss.key) || document.querySelector(`[name="f_${miss.key}"]`); if (el) el.scrollIntoView({ block: 'center' }); return; }
    const name = $('typedName').value.trim();
    if (name.length < 2) return err(ERR.NEED_NAME);
    if (!sig.hasInk()) return err('Please sign in the box. · Firme en el cuadro.');
    signing = true; $('docSignBtn').disabled = true; err('');
    try {
      const html = ER.signedHtml(doc, S.data.employee, values);
      const res = await rpc('kiosk_docs_sign', {
        p_kiosk_key: kioskKey, p_employee_id: S.emp.id, p_pin: S.pin, p_assignment_id: doc.assignment_id,
        p_signed_html: html, p_field_values: values, p_typed_name: name, p_signature: sig.png(),
        p_opened_at: openedAt, p_read_to_end: true, p_device: deviceLabel, p_user_agent: navigator.userAgent.slice(0, 300) });
      if (!res.ok) { err((ERR[res.error] || res.error)); return; }
      if (res.signature_id) S.done.push(res.signature_id);
      S.sigPng = sig.png(); S.sigName = name;
      afterDoc(false);
    } catch (e) { err(e.server ? 'Server error: ' + e.message : netErr); }
    finally { signing = false; $('docSignBtn').disabled = !readEnd; }
  };
  async function afterDoc(stopped) {
    try { await reload(); } catch (e) {}
    if (stopped) return S.done.length ? finish('partial') : renderList();
    // a newly signed consent unlocks the rest of the list
    S.queue = queueOf(); S.idx = 0;
    if (S.queue.length) openDoc(); else finish('all');
  }
  function finish(kind) {
    $('finName').textContent = S.emp.display_name;
    $('finMsg').textContent = kind === 'paper' ? 'Paper it is · Papel' : kind === 'all' ? 'All done. Thank you! · ¡Listo, gracias!' : 'Saved. You can finish the rest later. · Guardado. Puede terminar después.';
    $('finSub').textContent = kind === 'paper'
      ? 'The owner will give you the documents on paper. · El dueño le dará los documentos en papel.'
      : 'Your signed documents are saved. You can print or save a copy now, or ask the owner for one any time. · Puede imprimir o guardar una copia, o pedirla al dueño.';
    $('finPrint').classList.toggle('hidden', !S.done.length);
    show('vFinish');
  }
  $('finDone').onclick = home;
  $('finPrint').onclick = () => printCopies(S.done);

  /* ---------- copies ---------- */
  async function printCopies(ids) {
    try {
      const parts = [];
      for (const id of ids) {
        const r = await rpc('kiosk_docs_copy', { p_kiosk_key: kioskKey, p_employee_id: S.emp.id, p_pin: S.pin, p_signature_id: id, p_device: deviceLabel });
        if (r.ok) parts.push(r.signed_html + ER.certificate(r));
      }
      $('printArea').innerHTML = parts.join('<div class="sd-break"></div>');
      setTimeout(() => window.print(), 300);
    } catch (e) { alert(netErr); }
  }

  /* ---------- finger signature ---------- */
  const sig = (function () {
    const c = $('sig'); let ctx, drawing = false, ink = false, last = null;
    function reset() {
      const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
      ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
      ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14202b'; ink = false;
    }
    const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => { e.preventDefault(); c.setPointerCapture(e.pointerId); drawing = true; last = pt(e);
      ctx.beginPath(); ctx.arc(last[0], last[1], 1.2, 0, 7); ctx.fillStyle = '#14202b'; ctx.fill(); ink = true; poke(); });
    c.addEventListener('pointermove', e => { if (!drawing) return; e.preventDefault(); const p = pt(e);
      ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; ink = true; });
    const up = () => { drawing = false; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    window.addEventListener('resize', () => { if (!ink) reset(); });
    function load(src) {
      reset(); const img = new Image();
      img.onload = () => { const r = c.getBoundingClientRect(); ctx.drawImage(img, 0, 0, r.width, r.height); ink = true; };
      img.src = src;
    }
    return { reset, load, hasInk: () => ink, png: () => c.toDataURL('image/png') };
  })();

  /* ---------- start ---------- */
  $('clinic').textContent = CFG.CLINIC_NAME || '';
  $('device').textContent = deviceLabel;
  $('pinCancel').onclick = home;
  buildPad();
  // Coming straight from a clock-in ("Sign now"): skip name + PIN once, within 2 minutes.
  let hand = null;
  try { hand = JSON.parse(sessionStorage.getItem('tc.docsHandoff') || 'null'); sessionStorage.removeItem('tc.docsHandoff'); } catch (e) {}
  if (!kioskKey) show('vSetup');
  else if (hand && Date.now() - hand.at < 120000) { home(); pinEmp = { id: hand.id, display_name: hand.name }; pin = hand.pin; $('pinTitle').textContent = hand.name; show('vPin'); login(); }
  else home();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
