import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  buildCsvContent,
  buildExportMatrix,
  buildXlsxBytes,
  exportReportToCsv,
  exportReportToXlsx,
  sanitizeExportFilename
} from '../src/utils/exportTableReport.js';

const server = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: { ignored: ['**'] } },
  appType: 'custom',
  logLevel: 'silent'
});
after(() => server.close());

const { default: WorkOrderReportsTab } = await server.ssrLoadModule('/src/components/WorkOrderReportsTab.jsx');

test('WorkOrderReportsTab renders print and export actions with printable layout CSS', () => {
  const html = renderToStaticMarkup(React.createElement(WorkOrderReportsTab));

  assert.match(html, /Export CSV/);
  assert.match(html, /Export XLSX/);
  assert.match(html, /Print/);
  assert.match(html, /class="printable-report-card print-report-container"/);
  assert.match(html, /\.printable-report-card,\s*\.printable-report-card \*\s*\{\s*visibility:\s*visible !important;\s*\}/);
  assert.match(html, /\.printable-report-card\.print-report-container\s*\{[^}]*position:\s*static !important;[^}]*overflow:\s*visible !important;/);
});

test('buildCsvContent serializes metadata, headers, escaped cells, and missing numeric defaults', () => {
  const csv = buildCsvContent({
    metadata: [
      ['Report', 'Form 21: Taste & Visual'],
      ['Work Order', 'MFG-WO-2026-00045']
    ],
    columns: [
      { key: 'period', label: 'Period' },
      { key: 'records', label: 'Form Records' },
      { key: 'category:Taste::Pass', label: 'Taste: Pass, "OK"' }
    ],
    rows: [
      { period: 'Week of 2026-03-02 – 2026-03-08', records: 2 }
    ]
  });

  assert.ok(csv.startsWith('\uFEFF'));
  const lines = csv.slice(1).split('\r\n');
  assert.deepEqual(lines, [
    'Report,Form 21: Taste & Visual',
    'Work Order,MFG-WO-2026-00045',
    '',
    'Period,Form Records,"Taste: Pass, ""OK"""',
    'Week of 2026-03-02 – 2026-03-08,2,0'
  ]);
});

test('buildXlsxBytes generates a valid PKZIP OOXML workbook supporting wide tables and XML escaping', () => {
  const columns = Array.from({ length: 28 }, (_, index) => ({
    key: `col_${index}`,
    label: index === 27 ? 'Col & <28>' : `Col ${index + 1}`
  }));
  const row = Object.fromEntries(columns.map((col, index) => [
    col.key,
    index === 0 ? 'Week <1> & "2"' : index
  ]));

  const bytes = buildXlsxBytes({
    sheetName: 'Form 21: Taste/Visual [QA]*?',
    metadata: [['Work Order', 'WO-001']],
    columns,
    rows: [row]
  });

  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes('[Content_Types].xml'));
  assert.ok(text.includes('xl/workbook.xml'));
  assert.ok(text.includes('xl/worksheets/sheet1.xml'));
  assert.ok(text.includes('xl/styles.xml'));
  assert.ok(text.includes('name="Form 21  Taste Visual  QA"'));
  assert.ok(text.includes('r="AB3"')); // 28th column on header row 3
  assert.ok(text.includes('Col &amp; &lt;28&gt;'));
  assert.ok(text.includes('Week &lt;1&gt; &amp; &quot;2&quot;'));
});

test('export helpers return false when rows or columns are empty and sanitize filenames', () => {
  assert.equal(sanitizeExportFilename('work_order_report/Form 21: WO-01'), 'work_order_report_Form_21_WO-01');
  assert.equal(exportReportToCsv({ filename: 'test', columns: [{ key: 'a', label: 'A' }], rows: [] }), false);
  assert.equal(exportReportToXlsx({ filename: 'test', columns: [{ key: 'a', label: 'A' }], rows: [] }), false);
  assert.equal(buildExportMatrix({ columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] }).headerRowIndex, 0);
});
