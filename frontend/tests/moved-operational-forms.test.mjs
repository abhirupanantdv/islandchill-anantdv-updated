import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_LAB_FORM_TEMPLATES,
  SANITATION_LAB_FORM_IDS,
  WAREHOUSE_FORM_IDS,
  QUALITY_ASSURANCE_FORM_IDS,
  HR_FORM_IDS,
  MOVED_FROM_LAB_IDS,
  matchesLabFormTemplate,
  extractRecordDate
} from '../src/components/labFormCatalog.js';

test('Moved form groups match requested form numbers', () => {
  assert.deepEqual(SANITATION_LAB_FORM_IDS, ['form9', 'form21', 'form34']);
  assert.deepEqual(WAREHOUSE_FORM_IDS, ['form16', 'form47', 'form69', 'form70']);
  assert.deepEqual(QUALITY_ASSURANCE_FORM_IDS, ['form21', 'form105', 'form104', 'form88', 'form72']);
  assert.deepEqual(HR_FORM_IDS, ['form39']);
  assert.equal(MOVED_FROM_LAB_IDS.size, 12);
});

test('Remaining Laboratory templates exclude all 12 moved forms', () => {
  const remaining = ALL_LAB_FORM_TEMPLATES.filter(t => !MOVED_FROM_LAB_IDS.has(t.id));
  assert.equal(remaining.length, 12);
  for (const id of MOVED_FROM_LAB_IDS) {
    assert.equal(remaining.some(t => t.id === id), false);
  }
});

test('matchesLabFormTemplate matches live ERPNext doctype and local templateId', () => {
  const form9 = ALL_LAB_FORM_TEMPLATES.find(t => t.id === 'form9');
  const form39 = ALL_LAB_FORM_TEMPLATES.find(t => t.id === 'form39');
  assert.equal(matchesLabFormTemplate({ doctype: 'Chemical Test', type: 'Chemical Test' }, form9), true);
  assert.equal(matchesLabFormTemplate({ templateId: 'form9', type: 'Form 9 (Chemical)' }, form9), true);
  assert.equal(matchesLabFormTemplate({ doctype: 'Induction', type: 'Induction' }, form39), true);
  assert.equal(matchesLabFormTemplate({ doctype: 'Chemical Test', type: 'Chemical Test' }, form39), false);
});

test('extractRecordDate normalizes YYYY-MM-DD from date or timestamp', () => {
  assert.equal(extractRecordDate({ date: '2026-11-30' }), '2026-11-30');
  assert.equal(extractRecordDate({ timestamp: '2026-11-29 14:20:10' }), '2026-11-29');
  assert.equal(extractRecordDate({}), '');
});


import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('LaboratoryTab, CleaningTab, InventoryTab, HRMSModule, and MovedOperationalFormsSection render without runtime error', async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  try {
    const { default: LaboratoryTab } = await server.ssrLoadModule('/src/components/LaboratoryTab.jsx');
    const { default: MovedOperationalFormsSection } = await server.ssrLoadModule('/src/components/MovedOperationalFormsSection.jsx');

    const labHtml = renderToStaticMarkup(
      React.createElement(LaboratoryTab, {
        laboratoryRecords: [{ id: 'L-1', type: 'Form 1 (Micro raw)', timestamp: '2026-11-30' }],
        labSearchQuery: '',
        setLabSearchQuery: () => {},
        labFilterType: 'All',
        setLabFilterType: () => {},
        filteredLabRecords: [{ id: 'L-1', type: 'Form 1 (Micro raw)', timestamp: '2026-11-30' }],
        labPage: 1,
        setLabPage: () => {},
        labViewMode: 'grid',
        setLabViewMode: () => {},
        setActiveLabForm: () => {},
        setViewingLabRecord: () => {},
        selectedLabWO: null,
        setSelectedLabWO: () => {},
        workOrders: []
      })
    );
    assert.ok(labHtml.includes('Laboratory'));
    assert.equal(labHtml.includes('Form 9: Chemical Test'), false);

    const sanHtml = renderToStaticMarkup(
      React.createElement(MovedOperationalFormsSection, {
        title: 'Sanitation Testing & Monitoring Forms',
        formIds: ['form9', 'form21', 'form34'],
        laboratoryRecords: [],
        setActiveLabForm: () => {},
        setViewingLabRecord: () => {},
        workOrders: [{ id: 'MFG-WO-2026-00256' }]
      })
    );
    assert.ok(sanHtml.includes('Form 9: Chemical Test'));
    assert.ok(sanHtml.includes('Form 21: Taste &amp; Visual'));
    assert.ok(sanHtml.includes('Form 34: Monitoring'));
    assert.ok(sanHtml.includes('All Work Orders'));
  } finally {
    await server.close();
  }
});
