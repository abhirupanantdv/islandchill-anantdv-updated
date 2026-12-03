import React, { useState } from 'react';
import './WorkOrdersTab.css';
import WorkOrderMaintenancePanel from './WorkOrderMaintenancePanel';
import WorkOrderStockTransactions from './WorkOrderStockTransactions';
import { frappe } from '../services/frappe';
import { FileDown } from 'lucide-react';

export default function WorkOrdersTab({
  woLoading,
  displayedWorkOrders,
  woStatusFilter,
  onStatusFilterChange,
  selectedWOId,
  setSelectedWOId,
  currentPage,
  setCurrentPage,
  totalWOPages,
  setShowNewWODrawer,
  handleDeleteWorkOrder,
  handleCancelWorkOrder,
  WORK_ORDER_STARTABLE_STATUSES,
  WORK_ORDER_ACTIVE_STATUSES,
  JOB_CARD_STARTABLE_STATUSES,
  JOB_CARD_RUNNING_STATUSES,
  JOB_CARD_PAUSED_STATUSES,
  handleStartWorkOrder,
  onFillMaintenanceChecklist,
  maintenanceRevision,
  isWorkOrderReadyForFinish,
  woActionLoading,
  handleFinishWorkOrder,
  handleChangeWorkOrderStatus,
  openJobCardAction,
  setOperatorName,
  currentUser,
  setOperatorRemarks,
  setActiveTimelineJC,
  loadWorkOrders,
  showAlert
}) {
  const [operationTabs, setOperationTabs] = useState({});
  const conn = frappe.getConnectionSettings();
  const isLiveMode = conn.isLive && conn.connected;

  return (
              <div className="wo-tab-container">
            <div className="wo-tab-header">
              <div className="tab-title-desc">
                <h2>Production Work Orders & Execution</h2>
                <p>Manage scheduling, job card statuses, and bottling operations checklist.</p>
              </div>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                {isLiveMode && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)' }}>Status:</label>
                    <select
                      value={woStatusFilter || 'All'}
                      onChange={(e) => onStatusFilterChange(e.target.value)}
                      className="form-input"
                      style={{ padding: '6px 12px', width: '170px', margin: 0, fontSize: '12px', height: '36px' }}
                    >
                      <option value="All">All Statuses</option>
                      <option value="Draft">Draft</option>
                      <option value="Submitted">Submitted</option>
                      <option value="Not Started">Not Started</option>
                      <option value="In Process">In Process</option>
                      <option value="Stock Reserved">Stock Reserved</option>
                      <option value="Stock Partially Reserved">Stock Partially Reserved</option>
                      <option value="Completed">Completed</option>
                      <option value="Stopped">Stopped</option>
                      <option value="Closed">Closed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                )}
                <button className="primary-btn" onClick={() => setShowNewWODrawer(true)}>
                  Create Work Order
                </button>
              </div>
            </div>

            <div className="wo-grid">
              {woLoading && (!displayedWorkOrders || displayedWorkOrders.length === 0) ? (
                <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                  Loading Work Orders ...
                </div>
              ) : displayedWorkOrders.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                  No Work Orders found.
                </div>
              ) : (
                displayedWorkOrders.map(wo => {
                  const isSelected = selectedWOId === wo.id;
                  const isCancelled = wo.status === 'Cancelled';
                  let pct = 0;
                  if (wo.status === 'Completed') {
                    pct = 100;
                  } else if (wo.jobCards && wo.jobCards.length > 0) {
                    const completed = wo.jobCards.filter(jc => jc.status === 'Completed').length;
                    pct = (completed / wo.jobCards.length) * 100;
                  }

                  const isRawMaterialsIssued = Boolean(
                    wo.stockEntrySubmitted ||
                    (wo.transferred_qty && Number(wo.transferred_qty) > 0) ||
                    (wo.produced_qty && Number(wo.produced_qty) > 0) ||
                    wo.status === 'Completed'
                  );
                  const isMaintCompleted = Boolean(wo.maintAllCompleted);
                  const isBothCompleted = isRawMaterialsIssued && isMaintCompleted;

                  let jobCardDisabledReason = '';
                  if (isCancelled) {
                    jobCardDisabledReason = 'Work Order is Cancelled.';
                  } else if (!isBothCompleted) {
                    if (!isRawMaterialsIssued && !isMaintCompleted) {
                      jobCardDisabledReason = 'Complete both Raw Material Issue and Maintenance checklists to unlock Job Cards.';
                    } else if (!isRawMaterialsIssued) {
                      jobCardDisabledReason = 'Issue Raw Materials to unlock Job Cards.';
                    } else {
                      jobCardDisabledReason = 'Complete Maintenance checklists to unlock Job Cards.';
                    }
                  }

                  const maintLabel = isCancelled
                    ? `Maintenance (${wo.maintCompletedCount || 0}/${wo.maintTotalCount || 0})`
                    : isMaintCompleted
                      ? `✓ Maintenance (${wo.maintCompletedCount || 0}/${wo.maintTotalCount || 0})`
                      : `Maintenance (${wo.maintCompletedCount || 0}/${wo.maintTotalCount || 0})`;
                  const materialsLabel = isCancelled
                    ? (isRawMaterialsIssued ? 'Raw Materials (Issued)' : 'Raw Materials')
                    : (isRawMaterialsIssued ? '✓ Issue Raw Materials' : 'Issue Raw Materials');
                  const jobCardLabel = isCancelled
                    ? `Job Cards (${wo.jobCards?.length || 0})`
                    : isBothCompleted
                      ? `Job Cards (${wo.jobCards?.length || 0})`
                      : `🔒 Job Cards (${wo.jobCards?.length || 0})`;

                  const operationTabOptions = [
                    ['materials', materialsLabel, false, ''],
                    ['maintenance', maintLabel, false, ''],
                    ['job-card', jobCardLabel, !isCancelled && !isBothCompleted, jobCardDisabledReason],
                    ['transactions', '📦 Stock Transactions', false, '']
                  ];
                  const requestedTab = operationTabs[wo.id] || 'materials';
                  const activeTab = operationTabOptions.some(([tab, , disabled]) => tab === requestedTab && !disabled)
                    ? requestedTab
                    : 'materials';
                  const isScheduledFuture = Boolean(wo.plannedStart && String(wo.plannedStart).substring(0, 10) > new Date().toISOString().substring(0, 10));

                  return (
                    <div key={wo.id} className="wo-card-container">
                      <div className="wo-card-header">
                        <div className="wo-card-title-block">
                          <div className="wo-card-icon">🏭</div>
                          <div className="wo-card-id-block">
                            <h3>{wo.id}</h3>
                            <p>{wo.productName || wo.product}</p>
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <span className={`badge badge-${wo.status.toLowerCase().replace(/\s+/g, '-')}`}>
                            {wo.status}
                          </span>
                          <button
                            className="secondary-btn"
                            title="Download Work Order PDF"
                            style={{ padding: '6px 10px', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                            onClick={() => {
                              const pdfUrl = frappe.getWorkOrderPdfUrl(wo.id);
                              window.open(pdfUrl, '_blank');
                            }}
                          >
                            <FileDown size={14} />
                            Download PDF
                          </button>
                          {isWorkOrderReadyForFinish(wo) && (
                            <button
                              className="primary-btn"
                              style={{ padding: '6px 12px', fontSize: '12px', backgroundColor: 'var(--success)', borderColor: 'var(--success)' }}
                              disabled={woActionLoading}
                              onClick={() => handleFinishWorkOrder(wo)}
                            >
                              Finish WO
                            </button>
                          )}
                          {wo.status === 'Stopped' && (
                            <button
                              className="secondary-btn"
                              style={{ padding: '6px 12px', fontSize: '12px' }}
                              disabled={woActionLoading}
                              onClick={() => handleChangeWorkOrderStatus(wo, 'Resumed')}
                            >
                              Re-open
                            </button>
                          )}
                          {!['Closed', 'Completed', 'Stopped', 'Cancelled'].includes(wo.status) && (
                            <button
                              className="secondary-btn"
                              style={{ padding: '6px 12px', fontSize: '12px' }}
                              disabled={woActionLoading}
                              onClick={() => handleChangeWorkOrderStatus(wo, 'Stopped')}
                            >
                              Stop
                            </button>
                          )}
                          {wo.status !== 'Closed' && !['Draft', 'Cancelled'].includes(wo.status) && (
                            <button
                              className="secondary-btn"
                              style={{ padding: '6px 12px', fontSize: '12px' }}
                              disabled={woActionLoading}
                              onClick={() => handleChangeWorkOrderStatus(wo, 'Closed')}
                            >
                              Close
                            </button>
                          )}
                          <button
                            className="secondary-btn"
                            style={{ padding: '6px 12px', fontSize: '12px' }}
                            onClick={() => setSelectedWOId(isSelected ? null : wo.id)}
                          >
                            {isSelected ? 'Collapse' : 'Show Operations'}
                          </button>
                          {wo.status !== 'Cancelled' && (
                            <button
                              className="secondary-btn"
                              title="Cancel Work Order"
                              style={{ padding: '6px 12px', fontSize: '12px', borderColor: 'var(--warning)', color: 'var(--warning)' }}
                              onClick={() => handleCancelWorkOrder(wo.id)}
                            >
                              🚫 Cancel
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="wo-metadata-grid">
                        <div className="metadata-item">
                          <span className="metadata-label">Filling Line</span>
                          <span className="metadata-value">{wo.lineNo}</span>
                        </div>
                        <div className="metadata-item">
                          <span className="metadata-label">Batch Size</span>
                          <span className="metadata-value">{Number(wo.quantity).toFixed(2)} Box</span>
                        </div>
                        {wo.batchNo && (
                          <div className="metadata-item">
                            <span className="metadata-label">Batch No</span>
                            <span className="metadata-value" style={{ color: 'var(--primary)', fontWeight: 600 }}>
                              🏷️ {wo.batchNo}
                            </span>
                          </div>
                        )}
                        <div className="metadata-item">
                          <span className="metadata-label">Produced Qty</span>
                          <span className="metadata-value">{Number(wo.produced || 0).toFixed(2)} Box</span>
                        </div>
                        <div className="metadata-item">
                          <span className="metadata-label">Planned Start</span>
                          <span className="metadata-value">{wo.plannedStart}</span>
                        </div>
                      </div>

                      <div className="wo-progress-section">
                        <div className="progress-info">
                          <span>Work Order Progress Status</span>
                          <span>{pct.toFixed(2)}%</span>
                        </div>
                        <div className="progress-bar-bg">
                          <div className="progress-bar-fill" style={{ width: `${pct}%` }}></div>
                        </div>
                      </div>

                      {isSelected && (
                        <div className="job-cards-section">
                          {isCancelled ? (
                            <div style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              flexWrap: 'wrap',
                              gap: '12px',
                              padding: '10px 14px',
                              marginBottom: '14px',
                              backgroundColor: 'rgba(239, 68, 68, 0.08)',
                              borderRadius: '8px',
                              border: '1px solid rgba(239, 68, 68, 0.25)'
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--danger, #ef4444)' }}>
                                  🚫 Work Order Cancelled
                                </span>
                                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                                  This work order is cancelled. No operations or maintenance checklists can be filled or executed.
                                </span>
                              </div>
                              <div>
                                <span style={{
                                  fontSize: '11px',
                                  padding: '3px 8px',
                                  borderRadius: '4px',
                                  fontWeight: 600,
                                  backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                  color: 'var(--danger, #ef4444)',
                                  border: '1px solid rgba(239, 68, 68, 0.3)'
                                }}>
                                  Operations Disabled
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              flexWrap: 'wrap',
                              gap: '12px',
                              padding: '10px 14px',
                              marginBottom: '14px',
                              backgroundColor: isBothCompleted ? 'rgba(16, 185, 129, 0.08)' : 'var(--bg-secondary, #f8fafc)',
                              borderRadius: '8px',
                              border: `1px solid ${isBothCompleted ? 'rgba(16, 185, 129, 0.3)' : 'var(--border-color, #e2e8f0)'}`
                            }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>
                                  Parallel Prerequisites:
                                </span>
                                <span style={{
                                  fontSize: '12px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  color: isRawMaterialsIssued ? 'var(--success, #10b981)' : 'var(--warning, #f59e0b)',
                                  fontWeight: 600
                                }}>
                                  {isRawMaterialsIssued ? '✓' : '⏳'} Raw Materials: {isRawMaterialsIssued ? 'Issued' : 'Pending Issue'}
                                </span>
                                <span style={{
                                  fontSize: '12px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  color: isMaintCompleted ? 'var(--success, #10b981)' : 'var(--warning, #f59e0b)',
                                  fontWeight: 600
                                }}>
                                  {isMaintCompleted ? '✓' : '⏳'} Maintenance: {wo.maintCompletedCount || 0}/{wo.maintTotalCount || 0} {isMaintCompleted ? 'Cleared' : 'In Progress'}
                                </span>
                              </div>
                              <div>
                                <span style={{
                                  fontSize: '11px',
                                  padding: '3px 8px',
                                  borderRadius: '4px',
                                  fontWeight: 600,
                                  backgroundColor: isBothCompleted ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.1)',
                                  color: isBothCompleted ? 'var(--success, #10b981)' : 'var(--danger, #ef4444)',
                                  border: `1px solid ${isBothCompleted ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.2)'}`
                                }}>
                                  {isBothCompleted ? '🔓 Job Cards Unlocked' : '🔒 Job Cards Locked (Both Prerequisites Required)'}
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="wo-operations-tabs" role="tablist" aria-label={`Operations for ${wo.id}`}>
                            {operationTabOptions.map(([tab, label, disabled, reason]) => (
                              <button
                                key={tab}
                                type="button"
                                role="tab"
                                id={`${wo.id}-${tab}-tab`}
                                aria-controls={`${wo.id}-${tab}-panel`}
                                aria-selected={activeTab === tab}
                                disabled={disabled}
                                title={disabled ? reason : undefined}
                                tabIndex={activeTab === tab ? 0 : -1}
                                className={`wo-operations-tab${activeTab === tab ? ' is-active' : ''}`}
                                onClick={() => setOperationTabs(prev => ({ ...prev, [wo.id]: tab }))}
                                onKeyDown={(event) => {
                                   const tabs = operationTabOptions.filter(([, , unavailable]) => !unavailable);
                                   const index = tabs.findIndex(([id]) => id === tab);
                                   let nextIndex;
                                   if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
                                   else if (event.key === 'ArrowLeft') nextIndex = (index + tabs.length - 1) % tabs.length;
                                   else if (event.key === 'Home') nextIndex = 0;
                                   else if (event.key === 'End') nextIndex = tabs.length - 1;
                                   else return;
                                   event.preventDefault();
                                   const nextTab = tabs[nextIndex][0];
                                   setOperationTabs(prev => ({ ...prev, [wo.id]: nextTab }));
                                   document.getElementById(`${wo.id}-${nextTab}-tab`)?.focus();
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <div role="tabpanel" id={`${wo.id}-materials-panel`} aria-labelledby={`${wo.id}-materials-tab`} hidden={activeTab !== 'materials'} tabIndex={0}>
                            <h4 className="section-subtitle">Issue Raw Materials</h4>
                          {isCancelled ? (
                            <p className="text-muted" style={{ fontSize: '13px', padding: '6px 0', margin: 0 }}>
                              {isRawMaterialsIssued
                                ? 'Raw materials were issued prior to cancellation.'
                                : 'This Work Order has been cancelled. Raw materials cannot be issued.'}
                            </p>
                          ) : !isRawMaterialsIssued ? (
                            <button
                              className="primary-btn"
                              style={{
                                padding: '6px 12px',
                                fontSize: '12px',
                                opacity: (!isScheduledFuture) ? 1 : 0.6,
                                backgroundColor: (!isScheduledFuture) ? 'var(--primary)' : 'var(--text-muted, #9ca3af)',
                                borderColor: (!isScheduledFuture) ? 'var(--primary)' : 'var(--text-muted, #9ca3af)',
                                cursor: isScheduledFuture ? 'not-allowed' : 'pointer'
                              }}
                              onClick={() => {
                                if (isScheduledFuture) {
                                  if (showAlert) showAlert(`Raw Materials cannot be issued yet because Work Order ${wo.id} is scheduled for a future date (${wo.plannedStart?.substring(0, 10)}).`, 'warning', 'Future Planned Date');
                                  return;
                                }
                                handleStartWorkOrder(wo.id);
                              }}
                              title={
                                isScheduledFuture
                                  ? `Scheduled for future date (${wo.plannedStart?.substring(0, 10)}). Cannot issue raw materials before planned start date.`
                                  : "Issue Raw Materials for Manufacture (Stock Entry)"
                              }
                            >
                              📦 Issue Raw Materials
                            </button>
                          ) : (
                            <span
                              className="badge"
                              style={{
                                fontSize: '11px',
                                padding: '4px 8px',
                                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                                color: 'var(--success)',
                                border: '1px solid rgba(16, 185, 129, 0.3)',
                                fontWeight: 600
                              }}
                              title="Raw Materials have been transferred for manufacture (Single Stock Entry submitted)"
                            >
                              ✓ Raw Materials Issued
                            </span>
                          )}

                          </div>
                          <div role="tabpanel" id={`${wo.id}-maintenance-panel`} aria-labelledby={`${wo.id}-maintenance-tab`} hidden={activeTab !== 'maintenance'} tabIndex={0}>
                            {activeTab === 'maintenance' && (
                              <WorkOrderMaintenancePanel
                                wo={wo}
                                isScheduledFuture={isScheduledFuture}
                                revision={maintenanceRevision}
                                onFillChecklist={isCancelled ? null : onFillMaintenanceChecklist}
                                isCancelled={isCancelled}
                              />
                            )}
                          </div>
                          <div role="tabpanel" id={`${wo.id}-job-card-panel`} aria-labelledby={`${wo.id}-job-card-tab`} hidden={activeTab !== 'job-card'} tabIndex={0}>
                          <h4 className="section-subtitle">Operational Job Cards ({wo.jobCards ? wo.jobCards.length : 0})</h4>

                          {isCancelled && (
                            <p className="text-muted" style={{ fontSize: '13px', padding: '4px 0 10px', margin: 0 }}>
                              This Work Order is cancelled. Job Cards cannot be executed.
                            </p>
                          )}

                          {(!wo.jobCards || wo.jobCards.length === 0) ? (
                            <p className="text-muted" style={{ fontSize: '13px', padding: '10px 0' }}>
                              {isCancelled
                                ? 'No Job Cards were generated for this Work Order.'
                                : 'No Job Cards found for this Work Order. If this is a new WO, use the Issue Raw Materials tab to issue materials and auto-generate job cards from the BOM operations. If the BOM has no operations defined, no job cards will be created .'}
                            </p>
                          ) : (
                            <div className="wo-job-card-list">
                              {wo.jobCards.map((jc, index) => (
                                <div key={jc.id} className={`wo-operation-card${jc.status === 'Completed' ? ' is-completed' : JOB_CARD_RUNNING_STATUSES.includes(jc.status) ? ' is-running' : ''}`} role="group" aria-label={`Operation ${index + 1}: ${jc.operation}`}>
                                  <div className="jc-index">{(index + 1).toString().padStart(2, '0')}</div>
                                  <div className="jc-op-details">
                                    <h4>{jc.operation}</h4>
                                    <p><span aria-hidden="true">🏭</span> {jc.station || 'Workstation not assigned'}</p>
                                    {(() => {
                                      let start = jc.actualStartTime || '';
                                      let end = jc.actualEndTime || '';
                                      if (jc.remarksList) {
                                        for (let i = jc.remarksList.length - 1; i >= 0; i--) {
                                          const log = jc.remarksList[i];
                                          if (log.actualStartTime && !start) start = log.actualStartTime;
                                          if (log.actualEndTime && !end) end = log.actualEndTime;
                                        }
                                      }
                                      if (start || end) {
                                        return (
                                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                                            {start && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}><strong>Start:</strong> {start.replace('T', ' ')}</span>}
                                            {end && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}><strong>End:</strong> {end.replace('T', ' ')}</span>}
                                          </div>
                                        );
                                      }
                                      return null;
                                    })()}
                                  </div>

                                  {jc.operator && (
                                    <div className="jc-operator-log text-muted">
                                      <span>👤 {jc.operator}</span>
                                    </div>
                                  )}

                                  <div className="jc-status-badge">
                                    <span className={`badge badge-${jc.status.toLowerCase().replace(' ', '-')}`}>
                                      {jc.status}
                                    </span>
                                  </div>

                                  {/* Dynamic actions block matching work order.png */}
                                  <div className="jc-actions" style={{ gap: '4px' }}>
                                    {/* Action: Start */}
                                    {/* {jc.status === 'Not Started' && wo.status === 'In Progress' && ( */}
                                    {!isCancelled && JOB_CARD_STARTABLE_STATUSES.includes(jc.status) && (WORK_ORDER_ACTIVE_STATUSES.includes(wo.status) || wo.materialTransferred) && (
                                      <button
                                        className="action-btn-small start"
                                        onClick={() => openJobCardAction(wo, jc, 'start')}
                                      >
                                        ▶ Start
                                      </button>
                                    )}

                                    {/* Actions: Pause, Finish */}
                                    {!isCancelled && JOB_CARD_RUNNING_STATUSES.includes(jc.status) && (WORK_ORDER_ACTIVE_STATUSES.includes(wo.status) || wo.materialTransferred) && (
                                      <>
                                        <button
                                          className="action-btn-small"
                                          style={{ backgroundColor: 'var(--warning)', color: '#111' }}
                                          onClick={() => openJobCardAction(wo, jc, 'pause')}
                                        >
                                          ⏸ Pause
                                        </button>
                                        <button
                                          className="action-btn-small complete"
                                          onClick={() => openJobCardAction(wo, jc, 'finish')}
                                        >
                                          ✓ Finish
                                        </button>
                                      </>
                                    )}

                                    {/* Action: Resume */}
                                    {!isCancelled && JOB_CARD_PAUSED_STATUSES.includes(jc.status) && (WORK_ORDER_ACTIVE_STATUSES.includes(wo.status) || wo.materialTransferred) && (
                                      <button
                                        className="action-btn-small start"
                                        onClick={() => openJobCardAction(wo, jc, 'resume')}
                                      >
                                        ▶ Resume
                                      </button>
                                    )}

                                    {/* Done Indicator */}
                                    {jc.status === 'Completed' && (
                                      <span style={{ color: 'var(--success)', fontWeight: 'bold', fontSize: '12px', marginRight: '6px' }}>✓ Done</span>
                                    )}

                                    {/* Action: Remarks (Unified entrypoint for viewing history and adding new remarks) */}
                                    <button
                                      className="action-btn-small remarks"
                                      style={{ padding: '6px 8px' }}
                                      onClick={() => {
                                        setOperatorName(jc.operator || currentUser || '');
                                        setOperatorRemarks('');
                                        setActiveTimelineJC({ woId: wo.id, jcId: jc.id, operation: jc.operation });
                                      }}
                                    >
                                      💬 Remarks {jc.remarksList && jc.remarksList.length > 0 ? `(${jc.remarksList.length})` : ''}
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                          </div>

                          {/* 4th Tab: Stock Transactions */}
                          <div
                            role="tabpanel"
                            id={`${wo.id}-transactions-panel`}
                            aria-labelledby={`${wo.id}-transactions-tab`}
                            hidden={activeTab !== 'transactions'}
                            tabIndex={0}
                          >
                            <WorkOrderStockTransactions workOrder={wo} isLiveMode={isLiveMode} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Pagination Controls */}
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px', marginTop: '24px' }}>
              <button
                className="secondary-btn"
                disabled={currentPage === 1 || woLoading}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
              >
                ◀ Previous
              </button>
              <span style={{ fontSize: '14px', fontWeight: '600' }}>
                Page {currentPage} of {totalWOPages}
              </span>
              <button
                className="secondary-btn"
                disabled={currentPage === totalWOPages || woLoading}
                onClick={() => setCurrentPage(prev => Math.min(totalWOPages, prev + 1))}
              >
                Next ▶
              </button>
            </div>
          </div>
  );
}