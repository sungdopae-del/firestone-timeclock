/* Shared rendering for e-signed staff documents (iPad + admin). */
(function () {
  const TZ = 'America/Los_Angeles';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = d => new Date(d).toLocaleString('en-US', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
  const today = () => new Date().toLocaleDateString('en-US', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric' });

  function employerSig(doc) {
    if (!doc.employer_signature_png) return '';
    return `<div class="sd-esig"><img src="${esc(doc.employer_signature_png)}" alt="Employer signature">` +
      `<div>${esc(doc.employer_signer || '')}<br><small>Signed by employer ${esc(when(doc.employer_signed_at))}</small></div></div>`;
  }
  // Placeholders -> values. Values are always escaped; the template body is owner-authored HTML.
  function fill(body, doc, employee) {
    const ev = doc.employer_values || {};
    return String(body)
      .replace(/\{\{employee_name\}\}/g, esc(employee && (employee.legal_name || employee.display_name) || ''))
      .replace(/\{\{today\}\}/g, esc(today()))
      .replace(/\{\{employer_signature\}\}/g, employerSig(doc))
      .replace(/\{\{e:([a-z0-9_]+)\}\}/g, (m, k) => `<span class="sd-val">${esc(ev[k] || '')}</span>`);
  }
  function answers(fields, values) {
    if (!fields || !fields.length) return '';
    const rows = fields.map(f => {
      let v = values[f.key] || '';
      if (f.type === 'check') v = v ? '☑ Yes' : '☐ No';
      if (f.type === 'checks') v = (f.options || []).map(o => (String(values[f.key] || '').split('; ').includes(o) ? '☑ ' : '☐ ') + o).join('<br>');
      else v = esc(v) || '<span class="sd-blank">(blank)</span>';
      return `<tr><th>${esc(f.label)}</th><td>${v}</td></tr>`;
    }).join('');
    return `<h3>Entered by employee</h3><table class="sd-ans">${rows}</table>`;
  }
  // The exact document the employee sees and signs. Carries the template fingerprint.
  function signedHtml(doc, employee, values) {
    return `<article class="sd">` +
      `<header class="sd-head"><div class="sd-org">VZ Veterinary Service Inc, dba Firestone Animal Hospital · 7539 Firestone Blvd, Downey, CA 90241</div>` +
      `<h1>${esc(doc.title)}</h1>` +
      `<div class="sd-meta">Employee: ${esc(employee.legal_name || employee.display_name)} · Document ${esc(doc.code)} v${esc(doc.version)} (${esc(doc.lang)}) · Text fingerprint ${esc(doc.body_sha256)}</div></header>` +
      `<div class="sd-body">${fill(doc.body_html, doc, employee)}</div>` +
      answers(doc.fields, values || {}) + `</article>`;
  }
  // Signature block + audit facts, added under the signed document when shown or printed.
  function certificate(sig) {
    return `<section class="sd-cert">` +
      `<div class="sd-sig"><img src="${esc(sig.signature_png)}" alt="Signature"><div class="sd-sig-name">${esc(sig.typed_name)}</div></div>` +
      `<table class="sd-audit">` +
      `<tr><th>Signed electronically</th><td>${esc(when(sig.signed_at))}</td></tr>` +
      `<tr><th>How</th><td>Personal PIN + typed name + finger signature on hospital iPad "${esc(sig.device_label || '')}"</td></tr>` +
      (sig.consent_at ? `<tr><th>E-sign consent</th><td>Signed ${esc(when(sig.consent_at))}</td></tr>` : '') +
      `<tr><th>Record ID</th><td>${esc(sig.id)}</td></tr>` +
      `<tr><th>Record fingerprint (SHA-256)</th><td class="sd-hash">${esc(sig.record_sha256)}</td></tr>` +
      `</table><p class="sd-foot">This record is stored unchanged. You may ask the Hospital for a free paper or PDF copy at any time.</p></section>`;
  }
  async function sha256(text) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  window.ER = { esc, when, today, fill, answers, signedHtml, certificate, employerSig, sha256, TZ };
})();
