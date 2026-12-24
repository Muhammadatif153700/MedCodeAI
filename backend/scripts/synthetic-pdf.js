const { pdfBytes, text } = require('../src/modules/reports/report.pdf');

function notePdf(...pages) {
  return pdfBytes(pages.map(page =>
    page.split('\n').map((line, i) => text(42, 760 - 16 * i, line)).join('')));
}

module.exports = { notePdf };
