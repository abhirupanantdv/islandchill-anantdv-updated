import assert from 'node:assert/strict';
import test from 'node:test';

test('getWorkOrderPdfUrl creates proper Frappe print format PDF link', () => {
  const getWorkOrderPdfUrl = (workOrderId, format = 'Standard', noLetterhead = 0) => {
    return `/api/method/frappe.utils.print_format.download_pdf?doctype=Work%20Order&name=${encodeURIComponent(workOrderId)}&format=${encodeURIComponent(format)}&no_letterhead=${noLetterhead}`;
  };

  const url = getWorkOrderPdfUrl('MFG-WO-2026-00235');
  assert.equal(url, '/api/method/frappe.utils.print_format.download_pdf?doctype=Work%20Order&name=MFG-WO-2026-00235&format=Standard&no_letterhead=0');
});

test('Stock Transactions tab is accessible regardless of prerequisites', () => {
  const computeTabs = (wo, requestedTab = 'transactions') => {
    const isCancelled = wo.status === 'Cancelled';
    const isRawMaterialsIssued = Boolean(wo.stockEntrySubmitted);
    const isMaintCompleted = Boolean(wo.maintAllCompleted);
    const isBothCompleted = isRawMaterialsIssued && isMaintCompleted;

    const operationTabOptions = [
      ['materials', 'Issue Raw Materials', false, ''],
      ['maintenance', 'Maintenance', false, ''],
      ['job-card', 'Job Cards', !isCancelled && !isBothCompleted, 'Prerequisites required'],
      ['transactions', '📦 Stock Transactions', false, '']
    ];

    const activeTab = operationTabOptions.some(([tab, , disabled]) => tab === requestedTab && !disabled)
      ? requestedTab
      : 'materials';

    return { operationTabOptions, activeTab };
  };

  const freshWO = {
    id: 'MFG-WO-2026-00240',
    status: 'Not Started',
    stockEntrySubmitted: false,
    maintAllCompleted: false
  };

  const result = computeTabs(freshWO, 'transactions');
  assert.equal(result.activeTab, 'transactions');
  const transactionsTab = result.operationTabOptions.find(([t]) => t === 'transactions');
  assert.ok(transactionsTab);
  assert.equal(transactionsTab[2], false); // Not disabled
});

test('Batch numbers correctly aggregate from stock transactions and work order', () => {
  const workOrder = {
    id: 'MFG-WO-2026-00235',
    batchNo: 'BATCH-2026-11-00001'
  };

  const transactions = [
    {
      name: 'MAT-STE-2026-00439',
      stock_entry_type: 'Material Transfer for Manufacture',
      items: [
        { item_code: 'SUGAR', batch_no: null },
        { item_code: 'WATER', batch_no: null }
      ]
    },
    {
      name: 'MAT-STE-2026-00441',
      stock_entry_type: 'Manufacture',
      items: [
        { item_code: 'Crush Cola 2.5L', is_finished_item: 1, batch_no: 'BATCH-2026-11-00001' }
      ]
    }
  ];

  const activeBatches = Array.from(new Set(
    transactions
      .flatMap(t => (t.items || []).map(i => i.batch_no))
      .concat(workOrder.batchNo ? [workOrder.batchNo] : [])
      .filter(Boolean)
  ));

  assert.equal(activeBatches.length, 1);
  assert.equal(activeBatches[0], 'BATCH-2026-11-00001');
});

