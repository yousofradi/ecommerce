/**
 * Invoice Export Service — builds single/bulk printable invoice HTML documents
 * and handles PDFBolt (bulk PDF) and SnapRender (single PNG) rendering.
 */
const { generateInvoiceInnerHtml } = require('../utils/invoice');

const SHARED_INVOICE_CSS = `
/* USER CSS START */
.invoice { width: 500px; margin: 0 auto; direction: rtl; padding: 10px 5px; }
.customer-table { width: 100%; border-collapse: collapse; border: 1px solid #000; margin-bottom: 7px; }
.customer-table td { border: 1px solid #000; font-size: 10px; font-weight: 600; text-align: center; padding: 4px; }
.label-column { width: 25%; background: #fff; }
.value-column { width: 75%; }
.order-section { border: 1px solid #000; }
.items-table { width: 100%; border-collapse: collapse; }
.items-table thead { background: #f5ede0; }
.items-table th, .items-table td { padding: 6px 6px; font-weight: 600; font-size: 12px; text-align: center; border-bottom: 1px solid #a6a5a5; }
.items-table tbody tr:nth-child(even) { background-color: #f9f6ef; }
.items-table tbody tr:nth-child(odd) { background-color: #ffffff; }
.items-table td:first-child, .items-table th:first-child { text-align: right; }
.summary { background: #f5ede0; padding: 1px 6px; }
.row { display: flex; justify-content: space-between; font-size: 13px; margin: 2px; }
.grand { border-top: 2px solid #4a2c0a; font-weight: 700; margin-top: 4px; padding-top: 4px; }
.paid-box { background: #e8f5ed; padding: 1px 6px; }
.green { color: #1a7a45; font-weight: 700; }
.red { color: #b84a20; font-weight: 700; }
.notes-section { padding: 4px 6px; font-size: 11px; background: #f5ede0; }
.notes-title { font-weight: 700; color: #b84a20; text-decoration: underline; padding-bottom: 2px; }
.footer { background: #4a2c0a; color: #fff; text-align: center; padding: 7px; font-weight: 700; font-size: 13px; }
/* USER CSS END */`;

async function buildBulkInvoiceHtml(orders, settings, { includeImages = true, pageStyle = 'page-break-after: always;' } = {}) {
  let pagesHtml = '';
  for (const order of orders) {
    const innerHtml = includeImages
      ? await generateInvoiceInnerHtml(order, settings)
      : await generateInvoiceInnerHtml(order, settings, { includeImages: false });
    pagesHtml += `
        <div class="page" style="${pageStyle}">
          <div class="invoice-wrapper">
            ${innerHtml}
          </div>
        </div>
      `;
  }

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8">
<style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;600&display=swap');
* { font-family: 'Cairo', sans-serif !important; font-weight: 500; box-sizing: border-box; }
h1, h2, h3, h4, th, strong, b, .notes-title, .footer, .grand, .green, .red, .label-column { font-weight: 600 !important; }
@page { size: A5; margin: 4mm; }
body { margin: 0; padding: 0; }
.page {
  page-break-after: always;
  break-after: page;
  width: 140mm;
  height: 202mm;
  overflow: hidden;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}
.page:last-child { page-break-after: auto; break-after: auto; }
.invoice-wrapper { width: 100%; transform-origin: center center; }
${SHARED_INVOICE_CSS}
</style>
<script>
window.onload = function() {
  document.querySelectorAll('.page').forEach(function(page) {
    var wrapper = page.querySelector('.invoice-wrapper');
    if (!wrapper) return;
    var pageH = page.offsetHeight;
    var pageW = page.offsetWidth;
    var contentH = wrapper.scrollHeight;
    var contentW = wrapper.scrollWidth;
    var scaleH = pageH / contentH;
    var scaleW = pageW / contentW;
    var scale = Math.min(scaleH, scaleW);
    scale = Math.min(Math.max(scale, 0.55), 2.0);
    wrapper.style.transform = 'scale(' + scale + ')';
    wrapper.style.width = (100 / scale) + '%';
  });
};
</script>
</head>
<body>
${pagesHtml}
</body>
</html>`;
}

async function renderBulkPdfViaPdfBolt(fullHtml) {
  const apiKey = process.env.PDFBOLT_API_KEY;
  if (!apiKey) throw new Error('PDFBOLT_API_KEY is missing');

  const response = await fetch('https://api.pdfbolt.com/v1/direct', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'API-KEY': apiKey
    },
    body: JSON.stringify({
      html: Buffer.from(fullHtml).toString('base64'),
      format: 'A5',
      printBackground: true,
      preferCssPageSize: true
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`PDFBolt Error: ${errText}`);
  }

  const pdfBuffer = await response.arrayBuffer();
  return Buffer.from(pdfBuffer);
}

async function buildSingleInvoiceImageHtml(order, settings) {
  const innerHtml = await generateInvoiceInnerHtml(order, settings);
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8">
<style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;600&display=swap');
* { font-family: 'Cairo', sans-serif !important; font-weight: 500; box-sizing: border-box; }
h1, h2, h3, h4, th, strong, b, .notes-title, .footer, .grand, .green, .red, .label-column { font-weight: 600 !important; }
html, body { margin: 0; padding: 0; background: #fff; display: inline-block; }
.invoice-container { width: 500px; margin: 0 auto; background: #fff; padding: 10px; }

/* USER CSS START */
.invoice { width: 100%; direction: rtl; padding: 10px 5px; }
.customer-table { width: 100%; border-collapse: collapse; border: 1px solid #000; margin-bottom: 7px; }
.customer-table td { border: 1px solid #000; font-size: 11px; font-weight: 600; text-align: center; padding: 6px; }
.label-column { width: 25%; background: #fff; }
.value-column { width: 75%; }
.order-section { border: 1px solid #000; }
.items-table { width: 100%; border-collapse: collapse; }
.items-table thead { background: #f5ede0; }
.items-table th, .items-table td { padding: 6px 6px; font-weight: 600; font-size: 12px; text-align: center; border-bottom: 1px solid #a6a5a5; }
.items-table td:first-child, .items-table th:first-child { text-align: right; }
.summary { background: #f5ede0; padding: 1px 6px; }
.row { display: flex; justify-content: space-between; font-size: 13px; margin: 2px; }
.grand { border-top: 2px solid #4a2c0a; font-weight: 700; margin-top: 4px; padding-top: 4px; }
.paid-box { background: #e8f5ed; padding: 1px 6px; }
.green { color: #1a7a45; font-weight: 700; }
.red { color: #b84a20; font-weight: 700; }
.notes-section { padding: 4px 6px; font-size: 11px; background: #f5ede0; }
.notes-title { font-weight: 700; color: #b84a20; text-decoration: underline; padding-bottom: 2px; }
.footer { background: #4a2c0a; color: #fff; text-align: center; padding: 7px; font-weight: 700; font-size: 13px; }
/* USER CSS END */
</style>
</head>
<body>
<div class="invoice-container">
  ${innerHtml}
</div>
</body>
</html>`;
}

async function renderSingleInvoiceImageViaSnapRender(fullHtml) {
  const apiKey = process.env.SNAPRENDER_API_KEY;
  if (!apiKey) throw new Error('SNAPRENDER_API_KEY is missing');

  const response = await fetch('https://app.snap-render.com/v1/screenshot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey
    },
    body: JSON.stringify({
      html: fullHtml,
      type: 'png',
      width: 500,
      height: 200,
      full_page: true,
      fullPage: true,
      omitBackground: true,
      selector: '.invoice',
      deviceScaleFactor: 2
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`SnapRender Error: ${errText}`);
  }

  const imageBuffer = await response.arrayBuffer();
  return Buffer.from(imageBuffer);
}

async function buildSingleInvoicePreviewHtml(order, settings) {
  const innerHtml = await generateInvoiceInnerHtml(order, settings);
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8">
<style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@500;600&display=swap');
* { font-family: 'Cairo', sans-serif !important; font-weight: 500; box-sizing: border-box; }
h1, h2, h3, h4, th, strong, b, .notes-title, .footer, .grand, .green, .red, .label-column { font-weight: 600 !important; }
@page { size: A5; margin: 4mm; }
body { margin: 0; padding: 0; }
.page {
  width: 140mm;
  height: 202mm;
  overflow: hidden;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}
.invoice-wrapper { width: 100%; transform-origin: center center; }
${SHARED_INVOICE_CSS}
</style>
<script>
window.onload = function() {
  var page = document.querySelector('.page');
  var wrapper = document.querySelector('.invoice-wrapper');
  if (!wrapper) return;
  var pageH = page.offsetHeight;
  var pageW = page.offsetWidth;
  var contentH = wrapper.scrollHeight;
  var contentW = wrapper.scrollWidth;
  var scaleH = pageH / contentH;
  var scaleW = pageW / contentW;
  var scale = Math.min(scaleH, scaleW);
  scale = Math.min(Math.max(scale, 0.55), 2.0);
  wrapper.style.transform = 'scale(' + scale + ')';
  wrapper.style.width = (100 / scale) + '%';
};
</script>
</head>
<body>
<div class="page">
  <div class="invoice-wrapper">
    ${innerHtml}
  </div>
</div>
</body>
</html>`;
}

module.exports = {
  buildBulkInvoiceHtml,
  renderBulkPdfViaPdfBolt,
  buildSingleInvoiceImageHtml,
  renderSingleInvoiceImageViaSnapRender,
  buildSingleInvoicePreviewHtml
};
