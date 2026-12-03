export function deduplicateRecords(records = []) {
  const seen = new Set();
  const out = [];
  for (const rec of records || []) {
    if (!rec) continue;
    const id = rec.id || rec.name || '';
    const dt = rec.doctype || rec.type || '';
    const key = id ? `${id}::${dt}` : JSON.stringify(rec);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rec);
  }
  return out;
}

export function normalizeRecordDate(record) {
  if (!record) return '';
  const raw =
    record.date ||
    record.posting_date ||
    record.date_of_analysis ||
    record.date_notified ||
    record.timestamp ||
    record.creation ||
    '';
  if (!raw) return '';
  const m = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

export function buildFilterSummary({ search = '', formType = 'All', workOrder = 'All', fromDate = '', toDate = '' } = {}) {
  const parts = [];
  if (search && String(search).trim()) parts.push(`Search: ${String(search).trim()}`);
  if (formType && formType !== 'All' && formType !== 'all') parts.push(`Form / Type: ${formType}`);
  if (workOrder && workOrder !== 'All' && workOrder !== 'all') {
    parts.push(`Work Order: ${workOrder === '__NONE__' ? 'No Work Order' : workOrder}`);
  }
  if (fromDate) parts.push(`From Date: ${fromDate}`);
  if (toDate) parts.push(`To Date: ${toDate}`);
  return parts.length > 0 ? parts.join(' | ') : 'None (All Records)';
}

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportLogsToCsv(records = [], filenamePrefix = 'logs_report', columns = [], filterSummary = 'None (All Records)') {
  if (!records || records.length === 0) return false;
  const filterRow = `${escapeCsvCell('Filters')},${escapeCsvCell(filterSummary || 'None (All Records)')}`;
  const header = columns.map(c => escapeCsvCell(c.label)).join(',');
  const rows = records.map(rec =>
    columns.map(c => escapeCsvCell(typeof c.getValue === 'function' ? c.getValue(rec) : rec[c.key])).join(',')
  );
  const csvContent = '\uFEFF' + [filterRow, header, ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const today = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filenamePrefix}_${today}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}
