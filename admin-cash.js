/* Firestone Time Clock — admin: cash drawer counts, envelopes, settings */
(function () {
  const A = window.ADMIN, TC = window.TC;
  const { sb, esc, fail, fmtDT } = A;
  const $ = id => document.getElementById(id);
  const m2 = n => n == null ? '' : '$' + (+n).toFixed(2);
  const KIND = { open: 'Morning', close: 'Closing', swap: 'Change swap', add: 'Money added' };
  const FLAG = { short: ['Short', 'bad'], over: ['Over', 'bad'], no_open_count: ['No morning count', ''], float_not_exact: ['Fund not exact', ''] };
  const flagHtml = fs => (fs || []).map(f => {
    const [t, c] = FLAG[f] || (/^low_/.test(f) ? ['Low $' + f.slice(4), ''] : [f, '']);
    return `<span class="a-cash-flag ${c}">${esc(t)}</span>`;
  }).join('');
  const bills = c => c ? ['100', '50', '20', '10', '5', '1'].filter(d => +c[d] > 0).map(d => `${c[d]}×$${d}`).concat(+c.coins > 0 ? [`coins ${m2(c.coins)}`] : []).join(', ') : '';
  let rows = [], marks = [], names = {};
  let inited = false;
  let ownerName = 'Dr. Pae';
  const who = (r, id) => id ? names[id] || '' : r.by_owner ? ownerName : '';

  async function load() {
    names = Object.fromEntries(A.employees().map(e => [e.id, e.display_name]));
    if (!inited) {
      const t = TC.laDate(new Date());
      $('cashFrom').value = TC.addDays(t, -30); $('cashTo').value = t; inited = true;
    }
    await Promise.all([loadSettings(), loadEnvelopes(), loadSlack()]);
    await loadTable();
  }

  async function loadEnvelopes() {
    const [c, mk] = await Promise.all([
      sb.from('cash_counts').select('id,business_date,employee_id,by_owner,deposit_total,deposit_counts,envelope_no,created_at')
        .eq('kind', 'close').gt('deposit_total', 0).order('created_at', { ascending: false }).limit(200),
      sb.from('cash_deposit_marks').select('*').order('marked_at', { ascending: false }).limit(500)]);
    if (c.error) return fail(c.error); if (mk.error) return fail(mk.error);
    marks = mk.data;
    const done = new Set(marks.map(m => m.count_id));
    const open = c.data.filter(r => !done.has(r.id));
    const sum = open.reduce((a, r) => a + +r.deposit_total, 0);
    $('cashEnv').innerHTML = open.length
      ? `<table><tr><th>#</th><th>Date</th><th>Closed by</th><th>Bills</th><th class="num">Amount</th><th></th></tr>` +
        open.map(r => `<tr><td><b>#${r.envelope_no}</b></td><td>${String(r.business_date).slice(0, 10)}</td><td>${esc(who(r, r.employee_id))}</td>
          <td style="font-size:13px">${esc(bills(r.deposit_counts))}</td><td class="num">${m2(r.deposit_total)}</td>
          <td><button data-id="${r.id}" data-amt="${r.deposit_total}" data-n="${r.envelope_no}">Mark deposited</button></td></tr>`).join('') +
        `<tr><td colspan="4"><b>Total not yet deposited</b></td><td class="num"><b>${m2(sum)}</b></td><td></td></tr></table>`
      : '<p class="muted">Nothing waiting. Everything is marked deposited.</p>';
    $('cashEnv').querySelectorAll('button').forEach(b => b.onclick = () => markDeposited(b.dataset.id, b.dataset.n, b.dataset.amt));
  }

  async function markDeposited(id, n, amt) {
    const d = prompt(`#${n} (${m2(amt)}): date you deposited it (YYYY-MM-DD)`, TC.laDate(new Date()));
    if (!d) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.trim())) return alert('Use the format YYYY-MM-DD.');
    const slip = prompt(`Amount on the bank slip, if different from ${m2(amt)} (leave empty if the same)`, '');
    if (slip === null) return;
    const note = prompt('Note (optional, e.g. BofA slip number)', '') || null;
    const amount = slip.trim() ? parseFloat(slip.replace(/[^0-9.]/g, '')) : null;
    const { error } = await sb.rpc('admin_cash_mark_deposited', { p_count_id: id, p_deposited_on: d.trim(), p_amount: isFinite(amount) ? amount : null, p_note: note });
    if (error) return fail(error);
    load();
  }

  async function loadTable() {
    const { data, error } = await sb.from('cash_counts').select('*')
      .gte('business_date', $('cashFrom').value).lte('business_date', $('cashTo').value)
      .order('business_date', { ascending: false }).order('created_at', { ascending: false });
    if (error) return fail(error);
    rows = data;
    const markOf = Object.fromEntries(marks.map(m => [m.count_id, m]));
    const diff = v => v == null ? '' : `<span class="${Math.abs(v) < 0.005 ? 'ok' : v < 0 ? 'bad' : 'warn'}">${v > 0 ? '+' : ''}${(+v).toFixed(2)}</span>`;
    $('cashTable').innerHTML = rows.length ? `<table><tr><th>Date / time</th><th>Count</th><th>By</th><th class="num">Counted</th><th class="num">Expected</th><th class="num">Diff</th>
      <th class="num">Cornerstone cash</th><th class="num">Paid out</th><th class="num">Deposit</th><th>Flags</th></tr>` +
      rows.map(r => {
        const mk = markOf[r.id];
        const by = esc(who(r, r.employee_id)) + (r.witness_id ? ` + ${esc(names[r.witness_id] || '?')}` : '');
        const dep = r.kind === 'close' && r.deposit_total > 0
          ? `#${r.envelope_no} ${m2(r.deposit_total)}<br><span class="${mk ? 'ok' : 'warn'}" style="font-size:12px">${mk ? 'deposited ' + mk.deposited_on + (mk.amount != null && +mk.amount !== +r.deposit_total ? ' (slip ' + m2(mk.amount) + ')' : '') : 'not deposited'}</span>` : '';
        const detail = r.kind === 'swap'
          ? `in: ${bills(r.counts)} · out: ${bills(r.deposit_counts)}`
          : r.kind === 'add' ? `added: ${bills(r.counts)}` + (r.note ? ` · ${r.note}` : '')
          : bills(r.counts) + (r.first_total != null ? ` · first count ${m2(r.first_total)}` : '') + (r.paid_out_note ? ` · paid out for: ${r.paid_out_note}` : '') + (r.note ? ` · ${r.note}` : '');
        return `<tr><td>${fmtDT(r.created_at)}</td><td>${KIND[r.kind]}</td><td>${by}</td><td class="num">${m2(r.total)}</td><td class="num">${m2(r.expected)}</td>
          <td class="num">${diff(r.variance)}</td><td class="num">${m2(r.cash_sales)}</td><td class="num">${+r.paid_out ? m2(r.paid_out) : ''}</td><td class="num">${dep}</td><td>${flagHtml(r.flags)}</td></tr>
          <tr><td></td><td colspan="9" class="muted" style="font-size:12px;border-top:0;padding-top:0">${esc(detail)}</td></tr>`;
      }).join('') + '</table>' : '<p class="muted">No counts in these dates.</p>';
  }
  $('cashLoad').onclick = () => load();
  $('cashCsv').onclick = () => {
    const q = v => v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const head = ['date', 'time', 'count', 'by', 'second_person', 'counted', 'first_count', 'expected', 'diff', 'cornerstone_cash', 'paid_out', 'paid_out_for',
      'kept_in_drawer', 'deposit', 'envelope', 'flags', 'bills', 'note', 'device'];
    const lines = rows.slice().reverse().map(r => [r.business_date, TC.laTime12(r.created_at), r.kind, who(r, r.employee_id), names[r.witness_id] || '',
      r.total, r.first_total, r.expected, r.variance, r.cash_sales, r.paid_out, r.paid_out_note, r.keep_total, r.deposit_total, r.envelope_no,
      (r.flags || []).join(' '), r.kind === 'swap' ? `in ${bills(r.counts)} / out ${bills(r.deposit_counts)}` : bills(r.counts), r.note, r.device_label].map(q).join(','));
    A.download(`cash_${$('cashFrom').value}_to_${$('cashTo').value}.csv`, [head.join(','), ...lines].join('\n'));
  };

  async function loadSettings() {
    const { data, error } = await sb.from('cash_settings').select('*').eq('id', 1).single();
    if (error) return fail(error);
    $('csFloat').value = (+data.float_amount).toFixed(2);
    for (const d of ['1', '5', '10', '20']) $('csT' + d).value = (data.target_counts || {})[d] ?? '';
    $('csAlert').value = (+data.alert_over).toFixed(2);
    $('csMin1').value = (data.min_counts || {})['1'] ?? '';
    $('csMin5').value = (data.min_counts || {})['5'] ?? '';
    $('csReserve').value = data.reserve_amount == null ? '' : (+data.reserve_amount).toFixed(2);
    $('csSlack').value = data.slack_webhook || '';
    if ('owner_name' in data) {
      ownerName = data.owner_name || 'Dr. Pae';
      $('opState').innerHTML = data.owner_pin_hash
        ? `<span class="ok">${esc(ownerName)} has a PIN on the iPad.</span> Forgot it? Make a new code and set a new PIN.`
        : `<span class="warn">${esc(ownerName)} has no PIN on the iPad yet.</span> Make a code, then on the iPad tap Cash drawer → ${esc(ownerName)}.`;
    } else $('opState').textContent = 'Run sql/10_cash_owner.sql first.';
  }
  $('opCode').onclick = async () => {
    const { data, error } = await sb.rpc('admin_cash_owner_setup_code');
    if (error) return fail(error);
    $('opShow').innerHTML = `Setup code: <b style="font-size:26px;letter-spacing:4px">${esc(data)}</b><br><span class="muted">Good for 30 minutes, once. On the iPad: Cash drawer → ${esc(ownerName)} → enter this code → choose your PIN.</span>`;
  };
  $('csSave').onclick = async () => {
    const num = id => { const v = $(id).value.trim(); return v === '' ? null : +v.replace(/[^0-9.]/g, ''); };
    const min = {};
    if (num('csMin1') != null) min['1'] = Math.round(num('csMin1'));
    if (num('csMin5') != null) min['5'] = Math.round(num('csMin5'));
    const target = {};
    for (const d of ['1', '5', '10', '20']) if (num('csT' + d) != null) target[d] = Math.round(num('csT' + d));
    const { error } = await sb.rpc('admin_cash_settings', { p_float: num('csFloat'), p_alert_over: num('csAlert'), p_min_counts: min,
      p_reserve: num('csReserve'), p_slack_webhook: $('csSlack').value.trim() || null,
      p_target: Object.keys(target).length ? target : null });
    loadSettings();
    if (error) return fail(error);
    $('csMsg').textContent = 'Saved.'; setTimeout(() => { $('csMsg').textContent = ''; }, 3000);
  };
  const fundCalc = () => { $('csFloat').value = ['1', '5', '10', '20'].reduce((a, d) => a + d * (parseInt($('csT' + d).value, 10) || 0), 0).toFixed(2); };
  for (const d of ['1', '5', '10', '20']) $('csT' + d).oninput = fundCalc;
  $('csTest').onclick = async () => {
    const { error } = await sb.rpc('admin_cash_test_slack');
    if (error) return fail(error);
    $('csMsg').textContent = 'Sent (if a webhook is saved). Check Slack.';
  };

  /* ---------- Slack DMs ---------- */
  async function loadSlack() {
    const [st, em] = await Promise.all([
      sb.from('cash_settings').select('slack_bot_token,owner_slack_id,remind_at').eq('id', 1).single(),
      sb.from('employees').select('id,display_name,position,slack_user_id,active').eq('active', true).order('display_name')]);
    if (st.error) { $('ssStaff').innerHTML = '<p class="muted">Run sql/09_cash_slack.sql first.</p>'; return; }
    $('ssTok').value = ''; $('ssTok').placeholder = st.data.slack_bot_token ? 'Saved (paste a new one to replace)' : 'xoxb-...';
    $('ssOwner').value = st.data.owner_slack_id || '';
    $('ssAt').value = (st.data.remind_at || '10:00').slice(0, 5);
    if (em.error) return fail(em.error);
    $('ssStaff').innerHTML = '<table><tr><th>Name</th><th>Position</th><th>Slack member ID</th><th></th></tr>' +
      em.data.map(e => `<tr><td>${esc(e.display_name)}</td><td>${esc(e.position || '')}</td>
        <td><input data-id="${e.id}" value="${esc(e.slack_user_id || '')}" placeholder="U0..." style="width:160px"></td>
        <td><button data-save="${e.id}">Save</button> <button data-test="${e.id}" ${e.slack_user_id ? '' : 'disabled'}>Test DM</button></td></tr>`).join('') + '</table>' +
      '<p class="muted" style="font-size:13px">Only people whose position contains “Recep” get the morning reminder. Member ID: in Slack, open the person’s profile → ⋮ → Copy member ID.</p>';
    $('ssStaff').querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
      const v = $('ssStaff').querySelector(`input[data-id="${b.dataset.save}"]`).value.trim();
      const { error } = await sb.rpc('admin_set_slack_id', { p_id: b.dataset.save, p_slack_id: v || null });
      if (error) return fail(error);
      loadSlack();
    });
    $('ssStaff').querySelectorAll('[data-test]').forEach(b => b.onclick = async () => {
      const { error } = await sb.rpc('admin_slack_test_staff', { p_id: b.dataset.test });
      if (error) return fail(error);
      b.textContent = 'Sent';
    });
  }
  $('ssSave').onclick = async () => {
    const tok = $('ssTok').value.trim();
    const { error } = await sb.rpc('admin_cash_slack', { p_token: tok || null, p_owner_id: $('ssOwner').value.trim() || null, p_remind_at: $('ssAt').value || '10:00' });
    if (error) return fail(error);
    $('ssMsg').textContent = 'Saved. Press “Send test to Slack” above to check.'; loadSlack();
  };

  window.CASH_ADMIN = { load };
})();
