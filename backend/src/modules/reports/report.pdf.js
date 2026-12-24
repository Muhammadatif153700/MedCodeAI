// Small PDF 1.4 writer for the synthetic report. Only fixed graphics and
// hex-encoded strings enter the content stream. No external files or scripts.
const navy = '0.055 0.145 0.235';
const teal = '0.01 0.39 0.38';
const gray = '0.31 0.39 0.47';

function latin(text) {
  // Built-in Helvetica uses WinAnsi. Preserve other characters visibly as
  // code points instead of silently dropping them or emitting broken bytes.
  return String(text).replace(/[^\S ]+/gu, ' ').replace(/[^\x20-\x7e\xa1-\xff]/gu,
    c => '[U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']');
}

function text(x, y, value, size = 10, bold = false, color = navy) {
  const hex = Buffer.from(latin(value), 'latin1').toString('hex');
  return `BT ${color} rg /${bold ? 'B' : 'R'} ${size} Tf ${x} ${y} Td <${hex}> Tj ET\n`;
}

function pdfBytes(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' +
      pages.map((_, i) => (5 + i * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  for (const page of pages) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ' +
      '/Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ' + (objects.length + 2) + ' 0 R >>');
    objects.push('<< /Length ' + page.length + ' >>\nstream\n' + page + 'endstream');
  }
  // All stream data is ASCII. Byte offsets therefore equal string offsets.
  let out = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f '];
  objects.forEach((body, i) => {
    offsets.push(String(out.length).padStart(10, '0') + ' 00000 n ');
    out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  const start = out.length;
  out += 'xref\n0 ' + offsets.length + '\n' + offsets.join('\n') + '\n';
  out += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(out, 'ascii');
}

// Conservative widths in ems at 10pt. Break long codes/JSON without clipping.
function* lines(value) {
  let line = '';
  let width = 0;
  for (const ch of latin(value)) {
    const w = /[il .,':|]/.test(ch) ? 0.31 : /[a-z0-9]/.test(ch) && !/[mw]/.test(ch) ? 0.59 : 1.02;
    if (width + w > 48) {
      const lastSpace = line.lastIndexOf(' ');
      const cut = lastSpace > line.length / 2 ? lastSpace + 1 : line.length;
      yield line.slice(0, cut);
      line = line.slice(cut);
      width = line.length * 1.02;
    }
    line += ch;
    width += w;
  }
  if (line) yield line;
}

function renderReport({ id, encounterId, contentJson: d }) {
  const pages = [];
  let y;
  function addPage() {
    if (pages.length >= 100) throw new Error('Report exceeds printable limit');
    pages.push(navy + ' rg 0 766 595 76 re f\n' + teal + ' rg 0 762 595 4 re f\n' +
      text(42, 809, 'MedCodeAI    /    BILLING REVIEW', 10, true, '0.54 0.90 0.83') +
      text(42, 782, 'Encounter report', 21, true, '1 1 1') +
      text(346, 787, 'Report #' + id + '    /    Visit #' + encounterId, 10, true, '1 1 1') +
      '0.83 0.88 0.90 rg 42 53 511 1 re f\n' +
      text(42, 34, 'Synthetic training data    /    Estimates do not guarantee payment.', 9, false, gray) +
      text(501, 34, 'Page ' + (pages.length + 1), 9, true, gray));
    y = 732;
  }
  function section(title) {
    if (y < 136) addPage();
    pages[pages.length - 1] += '0.94 0.97 0.97 rg 42 ' + (y - 20) + ' 511 24 re f\n' +
      text(51, y - 12, title, 12, true, teal);
    y -= 38;
  }
  function row(value) {
    const wrapped = [...lines(value)];
    if (wrapped.length < 40 && y - (wrapped.length - 1) * 15 < 70) addPage();
    for (const line of wrapped) {
      if (y < 70) addPage();
      pages[pages.length - 1] += text(51, y, line, 10.5);
      y -= 15;
    }
    y -= 7;
  }
  addPage();
  row('Service date ' + d.encounter.encounterDate + '    /    Place of service ' + d.encounter.placeOfService +
    '    /    Patient #' + d.patientId);
  row('Provider ' + d.provider.name + '    /    NPI ' + d.provider.npi);
  row('Payer ' + d.payer.name + '    /    Plan ' + d.plan.name);
  row('Generated ' + d.generatedAt.slice(0, 16).replace('T', ' ') + ' UTC    /    Encounter status  ' + d.status.replaceAll('_', ' '));
  section('01    Reviewed codes and modifiers');
  if (d.pendingReview) row('Review is incomplete. Pending suggestions are excluded.');
  if (!d.codes.length) row('No approved codes.');
  for (const c of d.codes) {
    row([c.codeType, c.code, c.description, 'Units ' + c.units,
      'Modifiers ' + (c.modifiers.join(', ') || 'none')].join('  /  '));
  }
  section('02    Validation checks');
  for (const v of d.validationResults) row([v.status, v.ruleType, v.message].join('  /  '));
  section('03    Payer requirements');
  row(d.plan.authRequired ? 'Prior authorization required.' : 'Plan does not require prior authorization.');
  for (const r of d.requirements) {
    const rule = r.ruleJson;
    const details = rule && typeof rule === 'object' && !Array.isArray(rule)
      ? Object.entries(rule).map(([k, v]) => k + ' = ' + (typeof v === 'string' ? v : JSON.stringify(v))).join(', ')
      : JSON.stringify(rule);
    row([r.ruleType, r.effectiveDate, details].join('  /  '));
  }
  section('04    Denial risks and recommended actions');
  if (!d.denialRisks.length) row('No recorded risks.');
  for (const r of d.denialRisks) row([r.riskLevel, r.issue, r.recommendedAction].join('  /  '));
  section('05    Reference rates by area');
  if (!d.rates.length) row('No matching reference rates on the service date.');
  for (const r of d.rates) row([r.code, r.geoArea, 'Rate ' + r.rate, 'Effective ' + r.effectiveDate].join('  /  '));
  return pdfBytes(pages);
}

module.exports = { renderReport, pdfBytes, text };
