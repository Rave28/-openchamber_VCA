#!/usr/bin/env node
// Node-based Markdown to PDF exporter for OpenChamber docs
// Prerequisites: npm i -D puppeteer markdown-it
const fs = require('fs');
const path = require('path');
const md = require('markdown-it')();
const puppeteer = require('puppeteer');

async function mdToPdf(inputMd, outputPdf) {
  const mdContent = fs.readFileSync(inputMd, 'utf8');
  const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Export</title></head><body>${md.render(mdContent)}</body></html>`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'networkidle0' });
  await page.pdf({ path: outputPdf, format: 'A4' });
  await browser.close();
  console.log(`PDF generated: ${outputPdf}`);
}

const input = process.argv[2] || 'docs/openchamber-operator-manual.md';
const out = process.argv[3] || path.join(path.dirname(input), 'openchamber-operator-manual.pdf');
mdToPdf(input, out).catch(err => {
  console.error('Export failed:', err);
  process.exit(1);
});
