import React, { useMemo, useState } from 'react';
import { Download, Eye, RefreshCw, Search, User, X } from 'lucide-react';
import Badge from './ui/Badge';
import { ClipboardList } from 'lucide-react';
import { StageStatusBadge } from './StageAuditCard';
import { LabWOSelectorPopup } from './LaboratoryTab';
import {
  ALL_LAB_FORM_TEMPLATES,
  extractRecordDate,
  matchesLabFormTemplate
} from './labFormCatalog';
import { buildFilterSummary, deduplicateRecords, exportLogsToCsv } from '../utils/exportLogsCsv';

export default function MovedOperationalFormsSection({
  title,
  subtitle = '',
  formIds = [],
  laboratoryRecords = [],
  setActiveLabForm,
  setViewingLabRecord,
  workOrders = [],
  formPermissions = null,
  onRefreshRecords,
  showCards = true,
  showWOSelectorBanner = true,
  selectedLabWO = null,
  setSelectedLabWO = null
}) {
  const [showWOSelector, setShowWOSelector] = useState(false);
  const [formSearch, setFormSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [filterWorkOrder, setFilterWorkOrder] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [visibleCount, setVisibleCount] = useState(25);
  const [serverLimit, setServerLimit] = useState(200);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);

  const templates = useMemo(
    () => ALL_LAB_FORM_TEMPLATES.filter(t => formIds.includes(t.id)),
    [formIds]
  );

  const visibleTemplates = useMemo(
    () => templates.filter(tpl => !formPermissions || !formPermissions[tpl.id] || formPermissions[tpl.id].can_view !== false),
    [templates, formPermissions]
  );

  const searchedTemplates = useMemo(() => {
    const q = formSearch.trim().toLowerCase();
    if (!q) return visibleTemplates;
    return visibleTemplates.filter(tpl =>
      (tpl.name || '').toLowerCase().includes(q) ||
      (tpl.id || '').toLowerCase().includes(q) ||
      (tpl.doctype || '').toLowerCase().includes(q) ||
      (tpl.desc || '').toLowerCase().includes(q)
    );
  }, [visibleTemplates, formSearch]);

  const applyFilters = (recordsList) => {
    const scoped = deduplicateRecords(
      (recordsList || []).filter(rec => visibleTemplates.some(tpl => matchesLabFormTemplate(rec, tpl)))
    );
    const q = searchQuery.trim().toLowerCase();
    return scoped.filter(rec => {
      const recWO = rec.work_order || rec.workOrder || '';
      const recDate = extractRecordDate(rec);
      const operatorName = rec.analyst || rec.tested_by || rec.prepared_by || rec.operator || rec.owner || '';

      if (q) {
        const hit =
          (rec.id || '').toLowerCase().includes(q) ||
          (rec.type || '').toLowerCase().includes(q) ||
          recWO.toLowerCase().includes(q) ||
          operatorName.toLowerCase().includes(q);
        if (!hit) return false;
      }

      if (filterType !== 'All') {
        const targetTpl = visibleTemplates.find(t => t.id === filterType);
        if (targetTpl && !matchesLabFormTemplate(rec, targetTpl)) return false;
      }

      if (filterWorkOrder === '__NONE__') {
        if (recWO) return false;
      } else if (filterWorkOrder !== 'All') {
        if (recWO !== filterWorkOrder) return false;
      }

      if (fromDate && (!recDate || recDate < fromDate)) return false;
      if (toDate && (!recDate || recDate > toDate)) return false;

      return true;
    });
  };

  const sectionRecords = useMemo(
    () => deduplicateRecords((laboratoryRecords || []).filter(rec => visibleTemplates.some(tpl => matchesLabFormTemplate(rec, tpl)))),
    [laboratoryRecords, visibleTemplates]
  );

  const workOrderOptions = useMemo(() => {
    const set = new Set();
    (workOrders || []).forEach(wo => {
      if (wo?.id) set.add(wo.id);
    });
    sectionRecords.forEach(rec => {
      const wo = rec.work_order || rec.workOrder;
      if (wo) set.add(wo);
    });
    return Array.from(set).sort();
  }, [workOrders, sectionRecords]);

  const filteredRecords = useMemo(
    () => applyFilters(laboratoryRecords),
    [laboratoryRecords, searchQuery, filterType, filterWorkOrder, fromDate, toDate, visibleTemplates]
  );

  const displayedRecords = filteredRecords.slice(0, visibleCount);
  const canLoadMore = visibleCount < filteredRecords.length || sectionRecords.length >= serverLimit;

  const clearFilters = () => {
    setSearchQuery('');
    setFilterType('All');
    setFilterWorkOrder('All');
    setFromDate('');
    setToDate('');
    setVisibleCount(25);
  };

  const handleLoadMore = async () => {
    const nextVisible = visibleCount + 25;
    setVisibleCount(nextVisible);
    if (onRefreshRecords && nextVisible > serverLimit) {
      const nextLimit = serverLimit + 200;
      setLoadingMore(true);
      try {
        await onRefreshRecords(nextLimit);
        setServerLimit(nextLimit);
      } finally {
        setLoadingMore(false);
      }
    }
  };

  const handleExportReport = async () => {
    setExporting(true);
    try {
      let sourceRecords = laboratoryRecords;
      if (onRefreshRecords) {
        const fresh = await onRefreshRecords(5000);
        if (Array.isArray(fresh) && fresh.length > 0) sourceRecords = fresh;
      }
      const rows = applyFilters(sourceRecords);
      const selectedTpl = visibleTemplates.find(t => t.id === filterType);
      const summary = buildFilterSummary({
        search: searchQuery,
        formType: selectedTpl ? selectedTpl.name : filterType,
        workOrder: filterWorkOrder,
        fromDate,
        toDate
      });
      exportLogsToCsv(
        rows,
        (title || 'form_logs').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        [
          { label: 'Record ID', key: 'id' },
          { label: 'Work Order', getValue: r => r.work_order || r.workOrder || '' },
          { label: 'Form Type', key: 'type' },
          { label: 'Operator / Analyst', getValue: r => r.analyst || r.tested_by || r.prepared_by || r.operator || r.owner || '' },
          { label: 'Approval Stage', getValue: r => r.workflow_state || r.status || '' },
          { label: 'Date / Time', getValue: r => String(r.date || r.timestamp || '').split('.')[0] }
        ],
        summary
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {showWOSelector && (
        <LabWOSelectorPopup
          workOrders={workOrders || []}
          onSelect={(wo) => {
            if (setSelectedLabWO) setSelectedLabWO(wo);
            setShowWOSelector(false);
          }}
          onClose={() => setShowWOSelector(false)}
        />
      )}

      {showCards && (
      <>
      {showWOSelectorBanner && (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 18px',
        borderRadius: '10px',
        border: '1px solid var(--border-color)',
        backgroundColor: selectedLabWO ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-secondary)',
        borderLeft: selectedLabWO ? '5px solid var(--accent)' : '5px solid var(--border-color)',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <ClipboardList size={22} />
          <div>
            {selectedLabWO ? (
              <>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '2px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Active Work Order
                </div>
                <div style={{ fontSize: '15px', fontWeight: '800', color: 'var(--text-heading)' }}>
                  {selectedLabWO.id}
                  <span style={{ fontWeight: '500', color: 'var(--text-muted)', marginLeft: '10px' }}>
                    — {selectedLabWO.productName || selectedLabWO.product || selectedLabWO.item}
                  </span>
                </div>
              </>
            ) : (
              <div>
                <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--text-heading)' }}>
                  All Forms (No Work Order Selected)
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Select an active Work Order to automatically pre-fill the Work Order field and align cards dynamically with the selected batch.
                </div>
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {selectedLabWO && (
            <button
              type="button"
              className="secondary-btn"
              style={{ padding: '6px 12px', fontSize: '12px', fontWeight: '600', color: 'var(--danger)', borderColor: 'rgba(239,68,68,0.3)' }}
              onClick={() => setSelectedLabWO && setSelectedLabWO(null)}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="primary-btn"
            style={{ padding: '7px 16px', fontSize: '12px', fontWeight: '700' }}
            onClick={() => setShowWOSelector(true)}
          >
            {selectedLabWO ? '⟳ Change Work Order' : '+ Select Work Order'}
          </button>
        </div>
      </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          {title && (
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0, color: 'var(--text-heading)' }}>
              {title}
            </h3>
          )}
          {subtitle ? (
            <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>{subtitle}</p>
          ) : null}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Search size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
            <input
              type="text"
              className="form-input"
              style={{ width: '210px', height: '32px', paddingLeft: '28px', paddingRight: formSearch ? '26px' : '10px', fontSize: '12px' }}
              placeholder="Search forms..."
              value={formSearch}
              onChange={e => setFormSearch(e.target.value)}
              aria-label="Search forms"
            />
            {formSearch && (
              <button
                type="button"
                onClick={() => setFormSearch('')}
                style={{
                  position: 'absolute',
                  right: '6px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  padding: 0
                }}
                aria-label="Clear form search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {onRefreshRecords && (
            <button
              type="button"
              className="secondary-btn"
              onClick={() => onRefreshRecords(serverLimit)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', height: '32px', padding: '0 12px', fontSize: '12px' }}
            >
              <RefreshCw size={14} />
              <span>Sync</span>
            </button>
          )}
        </div>
      </div>

      {/* Form Cards Grid */}
      {searchedTemplates.length === 0 ? (
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12.5px' }}>
          No forms match "{formSearch}".
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '16px' }}>
          {searchedTemplates.map(tpl => {
            const logs = sectionRecords.filter(r => {
              if (!matchesLabFormTemplate(r, tpl)) return false;
              if (!selectedLabWO) return true;
              const recWO = r.work_order || r.workOrder || '';
              return recWO === selectedLabWO.id;
            });
            const canCreate = !formPermissions || !formPermissions[tpl.id] || formPermissions[tpl.id].can_create !== false;

            return (
              <div
                key={tpl.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <Badge variant="primary" size="md" style={{ width: '32px', height: '32px', padding: 0, borderRadius: '8px', display: 'inline-flex' }}>
                    {tpl.icon ? <tpl.icon size={16} /> : null}
                  </Badge>
                  <div style={{ fontWeight: '700', fontSize: '13px', color: 'var(--text-heading)' }}>{tpl.name}</div>
                </div>

                <p style={{ fontSize: '11.5px', color: 'var(--text-muted)', margin: 0, flex: 1 }}>{tpl.desc}</p>

                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', color: logs.length > 0 ? 'var(--success)' : 'var(--text-muted)', fontWeight: logs.length > 0 ? '700' : '400' }}>
                    {logs.length} logged
                  </span>
                  {canCreate ? (
                    <button
                      type="button"
                      className="primary-btn"
                      style={{ fontSize: '11px', padding: '6px 12px' }}
                      onClick={() => setActiveLabForm && setActiveLabForm(tpl.id)}
                    >
                      Fill Form
                    </button>
                  ) : (
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontStyle: 'italic', padding: '4px 8px', background: 'var(--bg-secondary)', borderRadius: '4px' }}>
                      View Only
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </>
      )}

      {/* Logs Section with Work Order & Date-Wise Filters */}
      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
          <h4 style={{ fontSize: '14px', fontWeight: '700', margin: 0, color: 'var(--text-heading)' }}>
            Submitted Form Logs ({filteredRecords.length})
          </h4>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <div style={{ position: 'relative' }}>
              <Search size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
              <input
                type="text"
                className="form-input"
                style={{ width: '190px', height: '32px', paddingLeft: '28px', fontSize: '12px' }}
                placeholder="Search ID, WO, operator..."
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setVisibleCount(25); }}
              />
            </div>

            {visibleTemplates.length > 1 && (
              <select
                className="form-input"
                style={{ width: '190px', height: '32px', fontSize: '12px' }}
                value={filterType}
                onChange={e => { setFilterType(e.target.value); setVisibleCount(25); }}
                aria-label="Filter by form"
              >
                <option value="All">All Forms ({visibleTemplates.length})</option>
                {visibleTemplates.map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            )}

            <select
              className="form-input"
              style={{ width: '185px', height: '32px', fontSize: '12px' }}
              value={filterWorkOrder}
              onChange={e => { setFilterWorkOrder(e.target.value); setVisibleCount(25); }}
              aria-label="Filter by Work Order"
            >
              <option value="All">All Work Orders</option>
              <option value="__NONE__">No Work Order</option>
              {workOrderOptions.map(wo => (
                <option key={wo} value={wo}>{wo}</option>
              ))}
            </select>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>From:</span>
              <input
                type="date"
                className="form-input"
                style={{ width: '132px', height: '32px', fontSize: '12px' }}
                value={fromDate}
                onChange={e => { setFromDate(e.target.value); setVisibleCount(25); }}
                aria-label="From Date"
              />
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>To:</span>
              <input
                type="date"
                className="form-input"
                style={{ width: '132px', height: '32px', fontSize: '12px' }}
                value={toDate}
                onChange={e => { setToDate(e.target.value); setVisibleCount(25); }}
                aria-label="To Date"
              />
            </div>

            {(searchQuery || filterType !== 'All' || filterWorkOrder !== 'All' || fromDate || toDate) && (
              <button
                type="button"
                className="secondary-btn"
                style={{ height: '32px', padding: '0 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                onClick={clearFilters}
              >
                <X size={12} />
                <span>Clear</span>
              </button>
            )}

            <button
              type="button"
              className="secondary-btn"
              disabled={exporting || filteredRecords.length === 0}
              style={{ height: '32px', padding: '0 12px', fontSize: '11px', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={handleExportReport}
            >
              <Download size={13} />
              <span>{exporting ? 'Exporting...' : 'Export Report'}</span>
            </button>
          </div>
        </div>

        <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
          <table className="custom-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-secondary)' }}>
                <th style={{ padding: '10px', textAlign: 'left' }}>Record ID</th>
                <th style={{ padding: '10px', textAlign: 'left' }}>Work Order</th>
                <th style={{ padding: '10px', textAlign: 'left' }}>Form Type</th>
                <th style={{ padding: '10px', textAlign: 'left' }}>Operator / Analyst</th>
                <th style={{ padding: '10px', textAlign: 'left' }}>Approval Stage</th>
                <th style={{ padding: '10px', textAlign: 'left' }}>Date / Time</th>
                <th style={{ padding: '10px', textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {displayedRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No matching logs found for the selected filters.
                  </td>
                </tr>
              ) : (
                displayedRecords.map(rec => {
                  const recWO = rec.work_order || rec.workOrder || '';
                  const op = rec.analyst || rec.tested_by || rec.prepared_by || rec.operator || rec.owner || 'Not Specified';
                  return (
                    <tr key={`${rec.id}-${rec.type}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '10px', fontWeight: '700' }}>{rec.id}</td>
                      <td style={{ padding: '10px' }}>
                        {recWO ? (
                          <span style={{
                            fontWeight: '700',
                            fontSize: '11px',
                            padding: '2px 7px',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(59, 130, 246, 0.1)',
                            color: 'var(--primary, #2563eb)',
                            border: '1px solid rgba(59, 130, 246, 0.2)'
                          }}>
                            {recWO}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px' }}><strong>{rec.type}</strong></td>
                      <td style={{ padding: '10px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <User size={13} style={{ color: 'var(--text-muted)' }} />
                          <span>{op}</span>
                        </span>
                      </td>
                      <td style={{ padding: '10px' }}>
                        <StageStatusBadge record={rec} />
                      </td>
                      <td style={{ padding: '10px', color: 'var(--text-muted)' }}>{String(rec.date || rec.timestamp || '').split('.')[0]}</td>
                      <td style={{ padding: '10px', textAlign: 'center' }}>
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ padding: '4px 10px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          onClick={() => setViewingLabRecord && setViewingLabRecord(rec)}
                        >
                          <Eye size={12} />
                          <span>View Report</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px', flexWrap: 'wrap', gap: '10px' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Showing {displayedRecords.length} of {filteredRecords.length} records
          </span>
          {canLoadMore && (
            <button
              type="button"
              className="secondary-btn"
              disabled={loadingMore}
              onClick={handleLoadMore}
              style={{ fontSize: '12px', fontWeight: '600', padding: '6px 16px' }}
            >
              {loadingMore ? 'Loading...' : 'Load More (+25)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
