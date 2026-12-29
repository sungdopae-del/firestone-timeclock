/* Firestone Time Clock — cash drawer count (kiosk). Uses window.KIOSK from kiosk.js. */
(function () {
  const K = window.KIOSK, TC = window.TC;
  const $ = id => document.getElementById(id);
  const esc = K.esc;
  const BILLS = ['100', '50', '20', '10', '5', '1'];
  const KEYS = ['1', '5', '10', '20', '50', '100'];
  const money = n => '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');
  const money2 = n => '$' + (Math.round(n * 100) / 100).toFixed(2);
  const ERR = Object.assign({}, K.ERR, {
    MUST_CHANGE_PIN: 'You still have the starting PIN. Clock in once to choose your own PIN first. · Primero marque su entrada para elegir su PIN.',
    BAD_COUNTS: 'Check the numbers. · Revise los números.',
    NEED_SALES: 'Enter the cash total from Cornerstone. · Ingrese el total en efectivo de Cornerstone.',
    NEED_PAID_OUT_NOTE: 'Write what the cash was paid out for. · Escriba para qué se usó el efectivo.',
    NEED_KEEP: 'Choose what stays in the drawer. · Elija lo que queda en la caja.',
    KEEP_TOO_MUCH: 'You cannot keep more bills than you counted. · No puede dejar más billetes de los contados.',
    SWAP_NOT_EQUAL: 'Both sides must be the same amount. · Ambos lados deben sumar lo mismo.',
    SAME_WITNESS: 'The second person must be someone else. · La segunda persona debe ser otra.',
    WITNESS_WRONG_PIN: 'Second person: wrong PIN. · Segunda persona: PIN incorrecto.',
    WITNESS_LOCKED: 'Second person: too many wrong PINs. · Segunda persona: demasiados intentos.',
    WITNESS_EMPLOYEE_NOT_FOUND: 'Second person not active. · Segunda persona no activa.',
    OWNER_PIN_NOT_SET: 'No PIN yet. Make a setup code on the admin page first.',
    NO_SETUP_CODE: 'No setup code is active. Make one on the admin page (Cash drawer tab). It works for 30 minutes.',
    WRONG_SETUP_CODE: 'Wrong setup code.',
    WEAK_PIN: K.ERR.WEAK_PIN || 'Choose a harder PIN (not 1111 or 1234).',
    PIN_MISMATCH: 'The two PINs are different. Try again.'
  });
  const KIND = {
    open: ['Morning count', 'Conteo de la mañana', 'Count the drawer before the first client.', 'Cuente la caja antes del primer cliente.'],
    close: ['Closing count', 'Conteo de cierre', 'Count everything in the drawer at the end of the day.', 'Cuente todo lo que hay en la caja al cierre.'],
    swap: ['Change swap', 'Cambio de billetes', 'Trade bills with the change bag in the safe.', 'Cambie billetes con la bolsa de cambio de la caja fuerte.'],
    add: ['Add money to the box', 'Agregar dinero', 'New bills going into the box (the total goes up).', 'Billetes nuevos para la caja.']
  };

  let busy = false;
  let status = null;      // from kiosk_cash_status
  let st = null;          // current flow state

  /* ---------- name-screen button ---------- */
  async function refresh() {
    const bar = $('cashBar');
    if (!K.key()) { bar.classList.add('hidden'); return; }
    try {
      const r = await K.rpc('kiosk_cash_status', { p_kiosk_key: K.key() });
      if (!r || !r.ok) return;
      status = r;
      bar.classList.remove('hidden');
      const h = $('cashHint');
      const hour = +new Date().toLocaleString('en-US', { timeZone: TC.TZ, hour: 'numeric', hour12: false });
      if (!r.open_done) { h.textContent = 'Morning count needed · Falta el conteo'; h.className = 'k-cash-hint need'; }
      else if (!r.close_done && hour >= 17) { h.textContent = 'Closing count needed · Falta el cierre'; h.className = 'k-cash-hint need'; }
      else if (r.close_done) { h.textContent = '✓ Done today · Listo hoy'; h.className = 'k-cash-hint ok'; }
      else { h.textContent = '✓ Morning count done · Conteo listo'; h.className = 'k-cash-hint ok'; }
    } catch (e) { if (status) bar.classList.remove('hidden'); }
  }
  $('cashBtn').onclick = () => {
    if (!K.online()) { alert('Cash counts need internet. · Se necesita internet.'); return; }
    st = { step: 'name' }; render(); K.show('vCash');
  };

  /* ---------- rendering ---------- */
  function shell(title, body, foot) {
    $('vCash').innerHTML = `<h2>${title}</h2>${body}<div class="k-cash-foot">${foot || ''}<button class="k-cash-cancel" id="cxCancel">Cancel · Cancelar</button></div>`;
    $('cxCancel').onclick = () => { st = null; K.home(); };
  }
  function render() {
    K.poke();
    const f = { name: viewName, pin: viewPin, setup: viewSetup, menu: viewMenu, count: viewCount, sales: viewSales, keep: viewKeep,
                swap: viewSwap, add: viewAdd, result: viewResult }[st.step];
    f();
  }

  function viewName() {
    const emps = K.employees().slice();
    const ow = status && status.owner;
    if (ow) emps.push({ id: null, display_name: ow.name || 'Dr. Pae', owner: true, pin_set: !!ow.pin_set });
    shell('Cash drawer <span class="k-es">· Caja</span>',
      `<p class="muted">Who is counting? · ¿Quién cuenta?</p>
       <div class="k-cash-names">${emps.map((e, i) => `<button data-i="${i}" class="${e.owner ? 'k-cash-owner' : ''}">${esc(e.display_name)}</button>`).join('')}</div>`);
    $('vCash').querySelectorAll('.k-cash-names button').forEach(b => b.onclick = () => {
      st.emp = emps[+b.dataset.i]; st.pin = '';
      st.step = st.emp.owner && !st.emp.pin_set ? 'setup' : 'pin';
      if (st.step === 'setup') st.setup = { phase: 'code', code: '', p1: '', p2: '' };
      render();
    });
  }

  // Dr. Pae: one-time setup code from the admin page, then his new PIN twice.
  function viewSetup() {
    const u = st.setup;
    const help = { code: 'Enter the setup code from the admin page (Cash drawer tab → Make setup code).',
                   p1: 'Choose your PIN (4–6 digits).', p2: 'Enter the same PIN again.' }[u.phase];
    shell(`${esc(st.emp.display_name)}<span class="k-pin-kind cash">Set your PIN</span>`,
      `<div class="muted k-pin-help">${help}</div>${pinPad('cxSet')}<div class="bad" id="cxErr" style="min-height:24px">${st.err || ''}</div>`);
    st.err = '';
    wirePad('cxSet', () => u[u.phase], v => { u[u.phase] = v; }, async () => {
      const v = u[u.phase];
      if (u.phase === 'code') { if (v.length !== 6) return; u.phase = 'p1'; return render(); }
      if (v.length < 4) return;
      if (u.phase === 'p1') {
        if (K.weakPin && K.weakPin(v)) { u.p1 = ''; st.err = ERR.WEAK_PIN; return render(); }
        u.phase = 'p2'; return render();
      }
      if (u.p1 !== u.p2) { u.p1 = ''; u.p2 = ''; u.phase = 'p1'; st.err = ERR.PIN_MISMATCH; return render(); }
      if (busy) return; busy = true;
      let r;
      try { r = await K.rpc('kiosk_cash_owner_set_pin', { p_kiosk_key: K.key(), p_setup_code: u.code, p_new_pin: u.p1, p_device: K.device() }); }
      catch (e) { busy = false; $('cxErr').textContent = e.server ? 'Server error: ' + e.message : 'No internet. · Sin internet.'; return; }
      busy = false;
      if (!r.ok) {
        st.err = ERR[r.error] || r.error;
        st.setup = { phase: r.error === 'WEAK_PIN' ? 'p1' : 'code', code: r.error === 'WEAK_PIN' ? u.code : '', p1: '', p2: '' };
        return render();
      }
      st.pin = u.p1; st.emp.pin_set = true; st.setup = null; st.step = 'menu';
      refresh(); render();
    });
  }

  function pinPad(id) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'];
    return `<div class="k-pin" id="${id}Dots"></div><div class="k-pad" id="${id}">${keys.map(k =>
      `<button data-k="${k}" class="${k === 'OK' ? 'primary' : k === '⌫' ? 'k-del' : ''}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('')}</div>`;
  }
  function wirePad(id, get, set, ok) {
    const dots = () => { const p = get(); $(id + 'Dots').innerHTML = Array.from({ length: Math.max(4, p.length) }, (_, i) => `<span class="${i < p.length ? 'on' : ''}"></span>`).join(''); };
    $(id).querySelectorAll('button').forEach(b => b.onclick = () => {
      K.poke();
      const k = b.dataset.k, p = get();
      if (k === '⌫') set(p.slice(0, -1)); else if (k === 'OK') return ok(); else if (p.length < 6) set(p + k);
      dots();
    });
    dots();
  }
  function viewPin() {
    shell(`${esc(st.emp.display_name)}<span class="k-pin-kind cash">Cash drawer · Caja</span>`,
      `<div class="muted k-pin-help">Enter your PIN · Ingrese su PIN</div>${pinPad('cxPad')}<div class="bad" id="cxErr" style="min-height:24px">${st.err || ''}</div>` +
      (st.emp.owner ? `<p style="text-align:center"><button class="k-cash-link" id="cxNewPin">Set a new PIN (setup code)</button></p>` : ''));
    st.err = '';
    if (st.emp.owner) $('cxNewPin').onclick = () => { st.setup = { phase: 'code', code: '', p1: '', p2: '' }; st.step = 'setup'; render(); };
    wirePad('cxPad', () => st.pin, v => { st.pin = v; }, async () => {
      if (st.pin.length < 4 || busy) return;
      busy = true;
      let r;
      try { r = await K.rpc('kiosk_cash_check', { p_kiosk_key: K.key(), p_employee_id: st.emp.id, p_pin: st.pin, p_device: K.device() }); }
      catch (e) { busy = false; $('cxErr').textContent = e.server ? 'Server error: ' + e.message : 'No internet. · Sin internet.'; return; }
      busy = false;
      if (!r.ok) {
        st.pin = '';
        st.err = (ERR[r.error] || r.error) + (r.error === 'WRONG_PIN' && r.tries_left != null ? ` (${r.tries_left} left)` : '');
        return render();
      }
      st.step = 'menu'; render();
    });
  }

  function viewMenu() {
    const s = status || {};
    const item = (k, done) => `<button class="k-cash-kind" data-k="${k}"><b>${KIND[k][0]}</b><small>${KIND[k][1]}</small>${done ? '<span class="ok">✓ done today</span>' : ''}</button>`;
    shell(`${esc(st.emp.display_name)}`,
      `<p class="muted">What are you doing? · ¿Qué va a hacer?</p>
       <div class="k-cash-kinds">${item('open', s.open_done)}${item('close', s.close_done)}${item('swap')}${st.emp.owner ? item('add') : ''}</div>`);
    $('vCash').querySelectorAll('.k-cash-kind').forEach(b => b.onclick = () => {
      st.kind = b.dataset.k; st.counts = blank(); st.first = null;
      if (st.kind === 'swap') { st.into = blank(); st.out = blank(); st.step = 'swap'; }
      else if (st.kind === 'add') { st.added = blank(); st.keepIn = true; st.note = ''; st.step = 'add'; }
      else st.step = 'count';
      render();
    });
  }

  function blank() { return { '1': 0, '5': 0, '10': 0, '20': 0, '50': 0, '100': 0, coins: 0 }; }
  function total(c) { return KEYS.reduce((a, d) => a + (+d) * (+c[d] || 0), 0) + (+c.coins || 0); }

  // denomination table with - n + steppers; opts.max limits each bill (keep screen)
  function denomTable(id, c, opts = {}) {
    const rows = (opts.bills || BILLS).map(d => `<tr><td class="k-cash-d">$${d}</td>
      <td><div class="k-step"><button data-d="${d}" data-v="-1" aria-label="minus">−</button>
      <input inputmode="numeric" pattern="[0-9]*" data-d="${d}" value="${c[d] || ''}" placeholder="0">
      <button data-d="${d}" data-v="1" aria-label="plus">+</button></div></td>
      <td class="num k-cash-sub" data-sub="${d}">${money((+d) * (c[d] || 0))}</td>${opts.max ? `<td class="num muted">of ${opts.max[d] || 0}</td>` : ''}</tr>`).join('');
    const coins = opts.noCoins ? '' : `<tr><td class="k-cash-d">Coins<small>Monedas</small></td><td><div class="k-step"><span class="k-coin">$</span><input inputmode="decimal" data-d="coins" value="${c.coins || ''}" placeholder="0.00"></div></td><td></td>${opts.max ? `<td class="num muted">of ${money2(opts.max.coins || 0)}</td>` : ''}</tr>`;
    return `<table class="k-cash-table" id="${id}">${rows}${coins}<tr class="k-cash-total"><td>Total</td><td></td><td class="num" id="${id}Total">${money2(total(c))}</td>${opts.max ? '<td></td>' : ''}</tr></table>`;
  }
  function wireDenoms(id, c, onChange, max) {
    const t = $(id);
    const clamp = (d, v) => { v = Math.max(0, v); if (max) v = Math.min(v, +max[d] || 0); return v; };
    const upd = d => {
      if (d !== 'coins') t.querySelector(`[data-sub="${d}"]`).textContent = money((+d) * c[d]);
      $(id + 'Total').textContent = money2(total(c)); onChange && onChange();
    };
    t.querySelectorAll('button[data-d]').forEach(b => b.onclick = () => {
      K.poke(); const d = b.dataset.d; c[d] = clamp(d, (+c[d] || 0) + (+b.dataset.v));
      t.querySelector(`input[data-d="${d}"]`).value = c[d] || ''; upd(d);
    });
    t.querySelectorAll('input[data-d]').forEach(i => i.oninput = () => {
      K.poke(); const d = i.dataset.d;
      if (d === 'coins') { const v = Math.round(parseFloat(i.value || '0') * 100) / 100; c.coins = isFinite(v) && v >= 0 ? (max ? Math.min(v, max.coins) : v) : 0; }
      else { const v = parseInt(i.value.replace(/\D/g, '') || '0', 10); c[d] = clamp(d, v); if (String(c[d] || '') !== i.value) i.value = c[d] || ''; }
      upd(d);
    });
  }

  function viewCount() {
    const k = KIND[st.kind];
    const re = st.first != null;
    shell(`${k[0]} <span class="k-es">· ${k[1]}</span>`,
      (re ? `<div class="k-cash-alert warn"><b>The count does not match. Please count again, slowly.</b><br>El conteo no coincide. Cuente otra vez, despacio.</div>`
          : `<p class="muted">${k[2]}<br>${k[3]}<br>Count how many of each bill. · Cuente cuántos billetes hay de cada uno.</p>`) +
      denomTable('cxCount', st.counts) + `<div class="bad" id="cxErr">${st.err || ''}</div>`,
      `<button class="primary" id="cxNext">${st.kind === 'close' ? 'Next · Siguiente' : 'Save · Guardar'}</button>`);
    st.err = '';
    wireDenoms('cxCount', st.counts);
    $('cxNext').onclick = () => {
      if (total(st.counts) <= 0 && !confirmEmpty()) return;
      if (st.kind === 'close') { st.step = 'sales'; render(); } else submit();
    };
  }
  function confirmEmpty() { $('cxErr').textContent = 'The drawer total is $0. Enter the counts. · El total es $0.'; return false; }

  function viewSales() {
    shell(`Closing count <span class="k-es">· Cierre</span>`,
      `<div class="k-cash-form">
        <label>Cash total from Cornerstone today<small>Total en efectivo de Cornerstone hoy</small>
          <span class="k-money"><i>$</i><input id="cxSales" inputmode="decimal" placeholder="0.00" value="${st.sales ?? ''}"></span></label>
        <p class="muted k-cash-tip">Cornerstone: End of day report → Payments → Cash. Enter 0 if no cash today.<br>Reporte del día → Pagos → Efectivo. Ponga 0 si no hubo efectivo.</p>
        <label>Cash paid out today (refund, purchase), if any<small>Efectivo que salió hoy (reembolso, compra)</small>
          <span class="k-money"><i>$</i><input id="cxPaid" inputmode="decimal" placeholder="0.00" value="${st.paid ?? ''}"></span></label>
        <label id="cxPaidNoteRow" class="${st.paid > 0 ? '' : 'hidden'}">What for? Keep the receipt.<small>¿Para qué? Guarde el recibo.</small>
          <input id="cxPaidNote" value="${esc(st.paidNote || '')}"></label>
      </div><div class="bad" id="cxErr">${st.err || ''}</div>`,
      `<button id="cxBack">Back · Atrás</button><button class="primary" id="cxNext">Next · Siguiente</button>`);
    st.err = '';
    const num = v => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : null; };
    $('cxPaid').oninput = () => { K.poke(); $('cxPaidNoteRow').classList.toggle('hidden', !(num($('cxPaid').value) > 0)); };
    $('cxSales').oninput = () => K.poke();
    $('cxBack').onclick = () => { st.step = 'count'; render(); };
    $('cxNext').onclick = () => {
      st.sales = num($('cxSales').value); st.paid = num($('cxPaid').value) || 0; st.paidNote = $('cxPaidNote').value.trim();
      if (st.sales == null) { $('cxErr').textContent = ERR.NEED_SALES; return; }
      if (st.paid > 0 && st.paidNote.length < 3) { $('cxErr').textContent = ERR.NEED_PAID_OUT_NOTE; return; }
      st.keep = suggestKeep(st.counts, (status && +status.float) || 200);
      st.step = 'keep'; render();
    };
  }

  // What stays in the drawer: a good mix of small bills first, then fill to the float.
  function suggestKeep(c, F) {
    const keep = blank();
    let rem = Math.round(F * 100) / 100;
    keep.coins = Math.min(Math.floor(+c.coins || 0), 10, Math.floor(rem)); rem -= keep.coins;
    const T = status && status.target;
    const ideal = T ? Object.fromEntries(KEYS.map(d => [d, +T[d] || 0]))
      : { '1': Math.round(F * 0.10), '5': Math.round(F * 0.25 / 5), '10': Math.round(F * 0.25 / 10), '20': Infinity, '50': 0, '100': 0 };
    const take = (d, cap) => { const n = Math.max(0, Math.min((+c[d] || 0) - keep[d], Math.floor(rem / +d), cap)); keep[d] += n; rem -= n * +d; };
    for (const d of KEYS) take(d, ideal[d]);          // pass 1: target mix
    for (const d of KEYS) if (d !== '50' && d !== '100') take(d, Infinity);   // pass 2: fill, small bills first; $50/$100 always go to the Doctor's drawer
    return keep;
  }

  function pullOf(keep) { const o = {}; for (const d of KEYS.concat('coins')) o[d] = Math.round(((+st.counts[d] || 0) - (+keep[d] || 0)) * 100) / 100; return o; }
  function pullList(o) {
    const li = BILLS.filter(d => o[d] > 0).map(d => `<li><b>${o[d]}</b> × $${d}</li>`).join('') + (o.coins > 0 ? `<li>Coins · Monedas <b>${money2(o.coins)}</b></li>` : '');
    return li ? `<ul class="k-cash-pull">${li}</ul>` : '<p class="muted">Nothing to take out. · No hay que sacar nada.</p>';
  }
  function viewKeep() {
    const F = (status && +status.float) || 200;
    const others = K.employees().filter(e => e.id !== st.emp.id);
    shell(`Take out these bills <span class="k-es">· Saque estos billetes</span>`,
      `<div class="k-cash-env"><div class="k-cash-envno">Put in the Doctor's drawer · Poner en el cajón del doctor</div>
         <div class="k-cash-envamt" id="cxPullAmt"></div><div id="cxPull"></div></div>
       <p class="k-cash-lock">Everything else stays in the cash box (<b>${money(F)}</b>). Lock it.<br><span class="muted">Todo lo demás se queda en la caja (${money(F)}). Ciérrela con llave.</span></p>
       <div class="k-cash-sum" id="cxKeepSum"></div>
       <details class="k-cash-witness"><summary>Change which bills stay in the box (optional) · Cambiar billetes (opcional)</summary>
         <p class="muted" style="font-size:14px">Bills that stay in the box: · Billetes que se quedan:</p>
         ${denomTable('cxKeep', st.keep, { max: st.counts })}</details>
       <details class="k-cash-witness" ${st.wit ? 'open' : ''}><summary>Second person counted with me (optional) · Otra persona contó conmigo (opcional)</summary>
         <div class="k-cash-form"><label>Name · Nombre<select id="cxWit"><option value="">—</option>${others.map(e => `<option value="${e.id}" ${st.wit === e.id ? 'selected' : ''}>${esc(e.display_name)}</option>`).join('')}</select></label>
         <label>Their PIN · Su PIN<input id="cxWitPin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label></div>
       </details>
       <div class="bad" id="cxErr">${st.err || ''}</div>`,
      `<button id="cxBack">Back · Atrás</button><button class="primary" id="cxNext">Done, save · Listo, guardar</button>`);
    st.err = '';
    const sum = () => {
      const k = total(st.keep);
      $('cxPullAmt').textContent = money2(total(st.counts) - k);
      $('cxPull').innerHTML = pullList(pullOf(st.keep));
      $('cxKeepSum').innerHTML = Math.abs(k - F) >= 0.005
        ? `<p class="warn">The box would have ${money2(k)}, not ${money(F)}. Not enough small bills. Tell Dr. Pae. · La caja tendría ${money2(k)}, no ${money(F)}. Avise al Dr. Pae.</p>` : '';
    };
    wireDenoms('cxKeep', st.keep, sum, st.counts); sum();
    $('cxBack').onclick = () => { st.step = 'sales'; render(); };
    $('cxNext').onclick = () => { st.wit = $('cxWit').value || null; st.witPin = $('cxWitPin').value; submit(); };
  }

  function viewSwap() {
    shell(`Change swap <span class="k-es">· Cambio</span>`,
      `<p class="muted">${KIND.swap[2]}<br>${KIND.swap[3]}</p>
       <div class="k-cash-two"><div><h3>Into the drawer<small>Entra a la caja (de la bolsa)</small></h3>${denomTable('cxIn', st.into, { noCoins: true })}</div>
       <div><h3>Out of the drawer<small>Sale de la caja (a la bolsa)</small></h3>${denomTable('cxOut', st.out, { noCoins: true })}</div></div>
       <label class="k-cash-note">Note (optional) · Nota<input id="cxNote" value="${esc(st.note || '')}"></label>
       <div class="bad" id="cxErr">${st.err || ''}</div>`,
      `<button class="primary" id="cxNext">Save · Guardar</button>`);
    st.err = '';
    const chk = () => { const a = total(st.into), b = total(st.out); $('cxNext').disabled = !(a > 0 && Math.abs(a - b) < 0.005); };
    wireDenoms('cxIn', st.into, chk); wireDenoms('cxOut', st.out, chk); chk();
    $('cxNext').onclick = () => { st.note = $('cxNote').value; submit(); };
  }

  // Dr. Pae adds new bills to the box (total goes up).
  function viewAdd() {
    const F = (status && +status.float) || 0;
    shell(`Add money to the box <span class="k-es">· Agregar dinero</span>`,
      `<p class="muted">New bills going into the box, e.g. a pack of $1 bills from the bank.<br>
       To trade bills without changing the total (a $20 out, twenty $1 in), use <b>Change swap</b> instead.</p>
       ${denomTable('cxAdd', st.added, { noCoins: true, bills: ['20', '10', '5', '1'] })}
       <label class="k-cash-check"><input type="checkbox" id="cxKeepIn" ${st.keepIn ? 'checked' : ''}>
         Keep these in the box from now on <span class="muted" id="cxFund"></span></label>
       <p class="muted" style="font-size:14px" id="cxKeepHelp"></p>
       <label class="k-cash-note">Note (optional)<input id="cxNote" value="${esc(st.note || '')}"></label>
       <div class="bad" id="cxErr">${st.err || ''}</div>`,
      `<button class="primary" id="cxNext">Save</button>`);
    st.err = '';
    const upd = () => {
      const a = total(st.added);
      st.keepIn = $('cxKeepIn').checked;
      $('cxFund').textContent = `(box ${money(F)} → ${money(F + a)})`;
      $('cxKeepHelp').textContent = st.keepIn
        ? 'The box keeps these bills every day. At closing the tablet leaves them in the box.'
        : 'One-time top-up: the box stays at ' + money(F) + '. The extra comes back out to the Doctor\'s drawer at the next closing count.';
      $('cxNext').disabled = !(a > 0);
    };
    wireDenoms('cxAdd', st.added, upd);
    $('cxKeepIn').onchange = () => { K.poke(); upd(); };
    upd();
    $('cxNext').onclick = () => { st.note = $('cxNote').value; submit(); };
  }

  /* ---------- save ---------- */
  async function submit() {
    if (busy) return; busy = true;
    let fn = 'kiosk_cash_submit';
    let args = { p_kiosk_key: K.key(), p_employee_id: st.emp.id, p_pin: st.pin, p_kind: st.kind, p_device: K.device() };
    if (st.kind === 'add') {
      fn = 'kiosk_cash_add';
      args = { p_kiosk_key: K.key(), p_pin: st.pin, p_counts: st.added, p_keep_in_box: !!st.keepIn, p_note: st.note || null, p_device: K.device() };
    } else if (st.kind === 'swap') Object.assign(args, { p_counts: st.into, p_keep: st.out, p_note: st.note || null });
    else {
      args.p_counts = st.counts;
      if (st.first != null) Object.assign(args, { p_recount: true, p_first_total: st.first });
      if (st.kind === 'close') Object.assign(args, { p_cash_sales: st.sales, p_paid_out: st.paid, p_paid_out_note: st.paidNote || null, p_keep: st.keep });
      if (st.wit) Object.assign(args, { p_witness_id: st.wit, p_witness_pin: st.witPin });
    }
    let r;
    try { r = await K.rpc(fn, args); }
    catch (e) { busy = false; st.err = e.server ? 'Server error: ' + e.message : 'No internet. Try again. · Sin internet. Intente otra vez.'; return render(); }
    busy = false;
    if (!r.ok) {
      if (r.error === 'RECOUNT') { st.first = r.total; st.counts = blank(); st.wit = null; st.step = 'count'; return render(); }
      if (['WRONG_PIN', 'LOCKED', 'MUST_CHANGE_PIN', 'EMPLOYEE_NOT_FOUND', 'OWNER_PIN_NOT_SET'].includes(r.error)) {
        st.err = (ERR[r.error] || r.error) + (r.error === 'WRONG_PIN' && r.tries_left != null ? ` (${r.tries_left} left)` : '');
        st.pin = ''; st.step = 'pin'; return render();
      }
      st.err = ERR[r.error] || r.error; return render();
    }
    st.res = r; st.step = 'result'; render(); refresh();
  }

  function viewResult() {
    const r = st.res, flags = r.flags || [];
    let body = '';
    if (st.kind === 'swap') body = `<div class="k-check">✓</div><p>Swap saved. · Cambio guardado.</p>`;
    else if (st.kind === 'add') body = `<div class="k-done ok"><div class="k-check">✓</div><div>Added ${money2(r.total)} to the box.</div></div>
      <p>${st.keepIn ? `The box now starts each day with <b>${money(+r.float)}</b>.` : `One-time top-up. The box stays at ${money(+r.float)}; the extra comes back out at the next closing count.`}</p>
      <p class="muted">Put the bills in the cash box and lock it.</p>`;
    else {
      const v = +r.variance;
      body = Math.abs(v) < 0.005
        ? `<div class="k-done ok"><div class="k-check">✓</div><div>The drawer matches. · La caja cuadra.</div></div>`
        : `<div class="k-cash-alert ${flags.includes('short') || flags.includes('over') ? 'bad' : 'warn'}"><b>${v < 0 ? 'Short' : 'Over'} ${money2(Math.abs(v))}</b> · ${v < 0 ? 'Falta' : 'Sobra'} ${money2(Math.abs(v))}<br>${flags.includes('short') || flags.includes('over') ? 'Saved. The owner will be told. · Guardado. Se avisará al dueño.' : 'Small difference, saved. · Diferencia pequeña, guardado.'}</div>`;
      if (st.kind === 'close' && r.deposit_total > 0) {
        body += `<div class="k-cash-env"><div class="k-cash-envno">Put in the Doctor's drawer · Poner en el cajón del doctor</div>
          <div class="k-cash-envamt">${money2(r.deposit_total)}</div>${pullList(r.deposit_counts || {})}
          <p>Take out these bills and put them in the Doctor's drawer. Then lock the cash box.<br>
          <span>Saque estos billetes y póngalos en el cajón del doctor. Luego cierre la caja con llave.</span></p></div>`;
      } else if (st.kind === 'close') body += `<p class="muted">Nothing to take out today. Lock the cash box. · Nada que sacar hoy. Cierre la caja.</p>`;
      const low = flags.filter(f => /^low_/.test(f)).map(f => '$' + f.slice(4));
      if (low.length) body += `<div class="k-cash-alert warn">Low on ${low.join(', ')} bills. Tell Dr. Pae. · Faltan billetes de ${low.join(', ')}.</div>`;
    }
    shell(`${esc(st.emp.display_name)} <span class="k-es">· ${KIND[st.kind][0]}</span>`, body, `<button class="primary" id="cxDone">Done · Listo</button>`);
    $('cxCancel').classList.add('hidden');
    $('cxDone').onclick = () => { st = null; K.home(); };
    K.poke(st.kind === 'close' ? 300000 : 20000);
  }

  window.CASH = { refresh };
  refresh();
  setInterval(refresh, 60000);
})();
