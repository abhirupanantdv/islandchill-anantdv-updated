import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Printer, RefreshCw, Search } from 'lucide-react';
import { frappe } from '../services/frappe';
import { exportReportToCsv, exportReportToXlsx } from '../utils/exportTableReport';
import {
  aggregateWorkOrderReport,
  buildWorkOrderReportFilters,
  getWorkOrderField,
  WORK_ORDER_AGGREGATE_REPORTS
} from './workOrderReportUtils';

const REPORT_PAGE_LENGTH = 500;
const DETAIL_READ_CONCURRENCY = 5;

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDefaultDateRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 90);
  return { fromDate: formatLocalDate(start), toDate: formatLocalDate(end) };
}

async function fetchAllWorkOrders() {
  const workOrders = [];
  for (let start = 0; ; start += REPORT_PAGE_LENGTH) {
    const page = await frappe.fetchERP('Work Order', {
      fields: ['name'],
      limit: REPORT_PAGE_LENGTH,
      start,
      order_by: 'creation desc'
    });
    const records = page || [];
    workOrders.push(...records);
    if (records.length < REPORT_PAGE_LENGTH) return workOrders;
  }
}

async function fetchAllWorkOrderReportRecords(report, workOrderField, workOrder, onProgress) {
  const names = [];
  const filters = buildWorkOrderReportFilters(report.doctype, workOrderField, workOrder);
  for (let start = 0; ; start += REPORT_PAGE_LENGTH) {
    const options = {
      fields: ['name'],
      limit: REPORT_PAGE_LENGTH,
      start,
      order_by: 'creation asc'
    };
    if (filters.length > 0) options.filters = filters;
    const page = await frappe.fetchERP(report.doctype, options);
    const records = page || [];
    names.push(...records.map(record => record.name).filter(Boolean));
    if (records.length < REPORT_PAGE_LENGTH) break;
  }

  const details = new Array(names.length);
  let failedCount = 0;
  let nextIndex = 0;
  let completed = 0;
  const workers = Array.from({ length: Math.min(DETAIL_READ_CONCURRENCY, names.length) }, async () => {
    while (nextIndex < names.length) {
      const index = nextIndex++;
      try {
        const response = await frappe.makeRequest('GET', report.doctype, names[index]);
        if (!response?.data) throw new Error('ERPNext returned no document data');
        details[index] = response.data;
      } catch {
        failedCount += 1;
      } finally {
        completed += 1;
        onProgress(completed, names.length);
      }
    }
  });
  await Promise.all(workers);

  const records = details.filter(Boolean);
  return {
    records,
    requestedCount: names.length,
    loadedCount: records.length,
    failedCount
  };
}

export default function WorkOrderReportsTab() {
  const initialRange = useMemo(() => getDefaultDateRange(), []);
  const [selectedReportId, setSelectedReportId] = useState(WORK_ORDER_AGGREGATE_REPORTS[0].id);
  const [metadata, setMetadata] = useState(null);
  const [workOrders, setWorkOrders] = useState([]);
  const [selectedWorkOrder, setSelectedWorkOrder] = useState('');
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [summary, setSummary] = useState({ columns: [], rows: [], observationCount: 0 });
  const [recordFetchStats, setRecordFetchStats] = useState(null);
  const [loadingWorkOrders, setLoadingWorkOrders] = useState(true);
  const [loadingMetadata, setLoadingMetadata] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportProgress, setReportProgress] = useState('');
  const [error, setError] = useState('');
  const [hasRun, setHasRun] = useState(false);
  const requestId = useRef(0);

  const selectedReport = WORK_ORDER_AGGREGATE_REPORTS.find(report => report.id === selectedReportId);
  const workOrderField = useMemo(
    () => getWorkOrderField(metadata?.fields || []),
    [metadata]
  );

  useEffect(() => {
    let active = true;
    fetchAllWorkOrders()
      .then(records => {
        if (active) setWorkOrders(records);
      })
      .catch(fetchError => {
        if (active) setError(`Could not load work orders: ${fetchError.message}`);
      })
      .finally(() => {
        if (active) setLoadingWorkOrders(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const report = WORK_ORDER_AGGREGATE_REPORTS.find(item => item.id === selectedReportId);
    requestId.current += 1;

    frappe.getDocTypeMeta(report.doctype)
      .then(nextMetadata => {
        if (!active) return;
        if (!nextMetadata?.fields) {
          setError(`Could not load fields for ${report.label}.`);
          return;
        }
        setMetadata(nextMetadata);
        setError('');
      })
      .catch(metaError => {
        if (active) setError(`Could not load ${report.label} metadata: ${metaError.message}`);
      })
      .finally(() => {
        if (active) setLoadingMetadata(false);
      });
    return () => {
      active = false;
    };
  }, [selectedReportId]);

  const runReport = useCallback(async () => {
    if (!selectedReport) {
      setError('Select a form before running the report.');
      return;
    }
    if (selectedWorkOrder && !workOrderField) {
      setError(`${selectedReport.label} has no Work Order field available to filter by.`);
      return;
    }
    if (!fromDate || !toDate || fromDate > toDate) {
      setError('Choose a valid date range. The start date must not be after the end date.');
      return;
    }
    if (!frappe.getConnectionSettings().isLive) {
      setError('Connect to ERPNext before running this report.');
      return;
    }

    const activeRequest = ++requestId.current;
    setLoadingReport(true);
    setError('');
    setHasRun(false);
    setRecordFetchStats(null);
    setReportProgress(selectedWorkOrder
      ? 'Finding form records for this work order...'
      : 'Finding form records...');
    try {
      const recordResult = await fetchAllWorkOrderReportRecords(
        selectedReport,
        workOrderField,
        selectedWorkOrder,
        (completed, total) => {
          if (activeRequest === requestId.current) {
            setReportProgress(`Reading form details: ${completed} of ${total}`);
          }
        }
      );
      if (activeRequest !== requestId.current) return;
      setRecordFetchStats({
        requestedCount: recordResult.requestedCount,
        loadedCount: recordResult.loadedCount,
        failedCount: recordResult.failedCount
      });
      const result = aggregateWorkOrderReport(recordResult.records, selectedReport.id, fromDate, toDate);
      setSummary(result);
      setHasRun(true);
      setReportProgress('');
    } catch (reportError) {
      if (activeRequest === requestId.current) {
        setError(`Report failed: ${reportError.message}`);
        setSummary({ columns: [], rows: [], observationCount: 0 });
      }
    } finally {
      if (activeRequest === requestId.current) {
        setLoadingReport(false);
        setReportProgress('');
      }
    }
  }, [selectedReport, workOrderField, selectedWorkOrder, fromDate, toDate]);

  const handleReportChange = event => {
    requestId.current += 1;
    const nextReportId = event.target.value;
    setSelectedReportId(nextReportId);
    setMetadata(null);
    setLoadingMetadata(true);
    setSelectedWorkOrder('');
    setSummary({ columns: [], rows: [], observationCount: 0 });
    setRecordFetchStats(null);
    setHasRun(false);
    setError('');
  };

  const canExport = hasRun && summary.rows.length > 0;

  const handleExport = format => {
    if (!canExport) return;
    const payload = {
      filename: `work_order_report_${selectedReport.id}_${selectedWorkOrder || 'all_work_orders'}_${fromDate}_to_${toDate}`,
      sheetName: selectedReport.label,
      metadata: [
        ['Report', selectedReport.label],
        ['Work Order', selectedWorkOrder || 'All Work Orders'],
        ['Date Range', `${fromDate} to ${toDate}`],
        ['Display', 'Daily records with weekly totals'],
        ['Checks / Samples', summary.observationCount]
      ],
      columns: summary.columns,
      rows: summary.rows
    };
    if (format === 'xlsx') {
      exportReportToXlsx(payload);
    } else {
      exportReportToCsv(payload);
    }
  };

  return (
    <div className="maintenance-tab-container">
      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '18px', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: 'var(--text-heading)' }}>Work Order Aggregate Reports</h2>
          <p style={{ margin: '5px 0 0', color: 'var(--text-muted)', fontSize: '13px' }}>
            Review daily form results with a weekly aggregate at the end of each week.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="secondary-btn" onClick={() => handleExport('csv')} disabled={!canExport} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Download size={14} /> Export CSV
          </button>
          <button type="button" className="secondary-btn" onClick={() => handleExport('xlsx')} disabled={!canExport} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <FileSpreadsheet size={14} /> Export XLSX
          </button>
          <button type="button" className="secondary-btn" onClick={() => window.print()} disabled={!hasRun} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Printer size={14} /> Print
          </button>
          <button type="button" className="secondary-btn" onClick={runReport} disabled={loadingReport} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <RefreshCw size={14} className={loadingReport ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <section className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end', padding: '16px', marginBottom: '14px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '240px', flex: 1 }}>
          <span className="form-label">Form</span>
          <select className="form-input" value={selectedReportId} onChange={handleReportChange}>
            {WORK_ORDER_AGGREGATE_REPORTS.map(report => (
              <option key={report.id} value={report.id}>{report.label}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '220px', flex: 1 }}>
          <span className="form-label">Work Order (optional)</span>
          <select className="form-input" value={selectedWorkOrder} onChange={event => setSelectedWorkOrder(event.target.value)} disabled={loadingWorkOrders}>
            <option value="">{loadingWorkOrders ? 'Loading work orders...' : 'All work orders'}</option>
            {workOrders.map(workOrder => (
              <option key={workOrder.name} value={workOrder.name}>{workOrder.name}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '145px' }}>
          <span className="form-label">From</span>
          <input type="date" className="form-input" value={fromDate} onChange={event => setFromDate(event.target.value)} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '145px' }}>
          <span className="form-label">To</span>
          <input type="date" className="form-input" value={toDate} onChange={event => setToDate(event.target.value)} />
        </label>
        <button type="button" className="primary-btn" onClick={runReport} disabled={loadingReport || loadingMetadata || !metadata} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', height: '38px' }}>
          <Search size={14} /> Run Report
        </button>
      </section>

      {error && <div className="no-print" role="alert" style={{ marginBottom: '12px', color: 'var(--danger, #dc2626)', fontSize: '13px' }}>{error}</div>}
      {loadingMetadata && <div className="no-print" role="status" style={{ marginBottom: '12px', color: 'var(--text-muted)', fontSize: '13px' }}>Checking form permissions and fields...</div>}
      {loadingReport && <div className="no-print" role="status" style={{ marginBottom: '12px', color: 'var(--text-muted)', fontSize: '13px' }}>{reportProgress || 'Preparing summary...'}</div>}

      <section className="printable-report-card print-report-container" style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-color)' }}>
          <strong style={{ fontSize: '15px', color: 'var(--text-heading)' }}>{selectedReport.label}</strong>
          <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--text-muted)' }}>
            Work Order: {selectedWorkOrder || 'All Work Orders'} · {fromDate} to {toDate} · Daily + weekly totals
          </div>
        </div>
        {hasRun && recordFetchStats && (
          <div role="status" style={{ padding: '8px 16px', color: recordFetchStats.failedCount ? 'var(--warning-text, #92400e)' : 'var(--text-muted)', background: recordFetchStats.failedCount ? 'var(--warning-bg, #fffbeb)' : 'transparent', borderBottom: '1px solid var(--border-color)', fontSize: '12px' }}>
            Loaded {recordFetchStats.loadedCount} of {recordFetchStats.requestedCount} matching records; failed to load {recordFetchStats.failedCount}.
          </div>
        )}
        {!hasRun && !loadingReport ? (
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
            Optionally select a work order, choose a date range, then run the report.
          </div>
        ) : hasRun && summary.rows.length === 0 ? (
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
            {recordFetchStats?.loadedCount === 0 && recordFetchStats.failedCount > 0
              ? 'No report data could be loaded because all matching records failed to load.'
              : 'No form records were found for this work order and date range.'}
          </div>
        ) : summary.rows.length > 0 ? (
          <div className="work-order-report-table-wrap" style={{ overflowX: 'auto' }}>
            <table className="work-order-report-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: '760px' }}>
              <thead>
                <tr>
                  {summary.columns.map(column => (
                    <th key={column.key} style={{ padding: '11px 12px', position: 'sticky', top: 0, zIndex: 1, textAlign: 'left', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-subtle, #f8fafc)', color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.rows.map(row => (
                  <tr key={row.rowKey} className={row.rowType === 'week-total' ? 'work-order-report-week-total' : undefined}>
                    {summary.columns.map(column => (
                      <td key={column.key} style={{ padding: '10px 12px', borderBottom: '1px solid var(--border-color)', whiteSpace: column.key.startsWith('metric:') ? 'normal' : 'nowrap', maxWidth: column.key.startsWith('metric:') ? '240px' : undefined, verticalAlign: 'top', fontSize: '13px' }}>
                        {row[column.key] ?? 0}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {hasRun && summary.rows.length > 0 && (
          <div style={{ padding: '10px 16px', color: 'var(--text-muted)', fontSize: '12px' }}>
            {summary.observationCount} checks/samples included. Counts and numeric summaries are calculated in the browser from successfully loaded records.
          </div>
        )}
      </section>

      <style>{`
        .work-order-report-table tbody tr:nth-child(even) {
          background: var(--bg-subtle, #f8fafc);
        }
        .work-order-report-table tbody tr:hover {
          background: var(--bg-hover, #f1f5f9);
        }
        .work-order-report-table tbody tr.work-order-report-week-total {
          background: var(--bg-subtle, #f1f5f9);
          border-top: 2px solid var(--border-color);
          font-weight: 700;
        }
        .work-order-report-table tbody td:first-child {
          font-weight: 600;
          color: var(--text-heading);
        }
        @media print {
          html, body, #root, .app-container, .main-workspace, .maintenance-tab-container {
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            background: #ffffff !important;
            padding: 0 !important;
            margin: 0 !important;
            display: block !important;
          }
          .no-print, .sidebar, .sidebar-backdrop, .mobile-header-bar, .app-header, .sidebar-nav, .module-header, header, nav, .system-status, .user-profile {
            display: none !important;
          }
          .printable-report-card,
          .printable-report-card * {
            visibility: visible !important;
          }
          .printable-report-card.print-report-container {
            position: static !important;
            left: auto !important;
            top: auto !important;
            width: 100% !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            background: #ffffff !important;
            color: #000000 !important;
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .work-order-report-table-wrap {
            overflow: visible !important;
          }
          .work-order-report-table {
            min-width: 0 !important;
            width: 100% !important;
            font-size: 11px !important;
          }
          .work-order-report-table th,
          .work-order-report-table td {
            white-space: normal !important;
            padding: 6px 8px !important;
            color: #000000 !important;
            background: #ffffff !important;
          }
          .work-order-report-table thead {
            display: table-header-group;
          }
          .work-order-report-table tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>
    </div>
  );
}
