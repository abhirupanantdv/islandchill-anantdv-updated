import React, { useState, useEffect } from 'react';
import { frappe } from '../services/frappe';
import { Package, ArrowRight, CheckCircle2, Clock, AlertCircle, RefreshCw } from 'lucide-react';

export default function WorkOrderStockTransactions({ workOrder, isLiveMode }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [transactions, setTransactions] = useState([]);

  const fetchTransactions = async () => {
    if (!workOrder?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await frappe.getWorkOrderStockTransactions(workOrder.id);
      if (res && res.success) {
        setTransactions(res.transactions || []);
      } else {
        setError(res?.error || 'Unable to fetch stock transactions');
      }
    } catch (err) {
      console.error('Error fetching stock transactions:', err);
      setError(err.message || 'Error loading stock transactions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTransactions();
  }, [workOrder?.id]);

  // Aggregate summary metrics
  const totalTransfers = transactions.filter(t => t.stock_entry_type === 'Material Transfer for Manufacture').length;
  const totalManufacture = transactions.filter(t => t.stock_entry_type === 'Manufacture').length;
  
  // Collect all distinct batch numbers from items
  const activeBatches = Array.from(new Set(
    transactions
      .flatMap(t => (t.items || []).map(i => i.batch_no))
      .concat(workOrder.batchNo ? [workOrder.batchNo] : [])
      .filter(Boolean)
  ));

  return (
    <div className="wo-stock-transactions-container" style={{ padding: '8px 0' }}>
      {/* Header & Refresh */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        <div>
          <h4 className="section-subtitle" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Package size={18} color="var(--primary)" />
            Stock Ledger & Material Movement History
          </h4>
          <p style={{ margin: '3px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
            Audit trail of raw materials issued, manufacturing entries, and batch codes recorded for {workOrder.id}.
          </p>
        </div>
        <button
          type="button"
          className="secondary-btn"
          style={{ padding: '4px 10px', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
          disabled={loading}
          onClick={fetchTransactions}
          title="Refresh Transactions"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* KPI Highlights */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: '12px',
        marginBottom: '16px'
      }}>
        <div style={{
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          padding: '12px 14px',
          borderRadius: '8px',
          border: '1px solid var(--border-color, #e2e8f0)'
        }}>
          <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, color: 'var(--text-muted)' }}>
            Raw Material Transfers
          </span>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px', color: 'var(--text-main, #1e293b)' }}>
            {totalTransfers} {totalTransfers === 1 ? 'Entry' : 'Entries'}
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          padding: '12px 14px',
          borderRadius: '8px',
          border: '1px solid var(--border-color, #e2e8f0)'
        }}>
          <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, color: 'var(--text-muted)' }}>
            Manufacture Receipts
          </span>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px', color: 'var(--text-main, #1e293b)' }}>
            {totalManufacture} {totalManufacture === 1 ? 'Entry' : 'Entries'}
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          padding: '12px 14px',
          borderRadius: '8px',
          border: '1px solid var(--border-color, #e2e8f0)'
        }}>
          <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, color: 'var(--text-muted)' }}>
            Assigned Batch Code{activeBatches.length === 1 ? '' : 's'}
          </span>
          <div style={{ fontSize: '14px', fontWeight: 600, marginTop: '5px', display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
            {activeBatches.length > 0 ? (
              activeBatches.map(b => (
                <span key={b} style={{
                  padding: '2px 8px',
                  borderRadius: '4px',
                  backgroundColor: 'rgba(59, 130, 246, 0.1)',
                  color: '#2563eb',
                  border: '1px solid rgba(59, 130, 246, 0.25)',
                  fontSize: '12px',
                  fontFamily: 'monospace'
                }}>
                  🏷️ {b}
                </span>
              ))
            ) : (
              <span style={{ color: 'var(--text-muted)', fontSize: '13px', fontStyle: 'italic' }}>
                Pending WO completion
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Transactions List */}
      {loading && transactions.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '13px' }}>
          Loading stock transactions from ERPNext...
        </div>
      ) : error ? (
        <div style={{
          padding: '12px 14px',
          backgroundColor: 'rgba(239, 68, 68, 0.1)',
          color: 'var(--danger, #ef4444)',
          borderRadius: '6px',
          fontSize: '13px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <AlertCircle size={16} />
          {error}
        </div>
      ) : transactions.length === 0 ? (
        <div style={{
          textAlign: 'center',
          padding: '30px',
          color: 'var(--text-muted)',
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          borderRadius: '8px',
          border: '1px dashed var(--border-color, #cbd5e1)',
          fontSize: '13px'
        }}>
          No stock entries created for this Work Order yet. Raw material issue will appear here once submitted.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {transactions.map(ste => {
            const isTransfer = ste.stock_entry_type === 'Material Transfer for Manufacture';
            const isMfg = ste.stock_entry_type === 'Manufacture';

            return (
              <div
                key={ste.name}
                style={{
                  border: '1px solid var(--border-color, #e2e8f0)',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  backgroundColor: 'var(--card-bg, #ffffff)'
                }}
              >
                {/* Entry Card Header */}
                <div style={{
                  padding: '10px 14px',
                  backgroundColor: isMfg ? 'rgba(16, 185, 129, 0.05)' : 'rgba(59, 130, 246, 0.05)',
                  borderBottom: '1px solid var(--border-color, #e2e8f0)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '8px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px', color: 'var(--text-main, #1e293b)' }}>
                      {ste.name}
                    </span>
                    <span style={{
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 600,
                      backgroundColor: isMfg ? 'rgba(16, 185, 129, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                      color: isMfg ? 'var(--success, #10b981)' : '#2563eb'
                    }}>
                      {ste.stock_entry_type || ste.purpose}
                    </span>
                    <span style={{
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 600,
                      backgroundColor: ste.status === 'Submitted' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(245, 158, 11, 0.1)',
                      color: ste.status === 'Submitted' ? 'var(--success, #10b981)' : '#d97706'
                    }}>
                      {ste.status}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '12px', color: 'var(--text-muted)' }}>
                    <span>
                      📅 {ste.posting_date} {ste.posting_time ? `• ⏰ ${ste.posting_time.substring(0, 5)}` : ''}
                    </span>
                    {isMfg && ste.fg_completed_qty > 0 && (
                      <span style={{ fontWeight: 600, color: 'var(--success, #10b981)' }}>
                        Produced: {Number(ste.fg_completed_qty).toFixed(2)} Box
                      </span>
                    )}
                  </div>
                </div>

                {/* Detail Table */}
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ backgroundColor: 'var(--bg-secondary, #f8fafc)', borderBottom: '1px solid var(--border-color, #e2e8f0)', textAlign: 'left' }}>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)' }}>Item Code & Name</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)' }}>Warehouse Movement</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)', textAlign: 'right' }}>Qty</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)' }}>UOM</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--text-muted)' }}>Batch No</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(ste.items || []).map((row, idx) => (
                        <tr
                          key={row.name || idx}
                          style={{
                            borderBottom: '1px solid var(--border-color, #f1f5f9)',
                            backgroundColor: row.is_finished_item ? 'rgba(16, 185, 129, 0.03)' : 'transparent'
                          }}
                        >
                          <td style={{ padding: '8px 12px' }}>
                            <div style={{ fontWeight: row.is_finished_item ? 600 : 500, color: 'var(--text-main, #1e293b)' }}>
                              {row.item_code}
                              {row.is_finished_item === 1 && (
                                <span style={{
                                  marginLeft: '6px',
                                  fontSize: '10px',
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  backgroundColor: 'rgba(16, 185, 129, 0.15)',
                                  color: 'var(--success, #10b981)',
                                  fontWeight: 600
                                }}>
                                  Finished Good
                                </span>
                              )}
                            </div>
                            {row.item_name && row.item_name !== row.item_code && (
                              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{row.item_name}</div>
                            )}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px' }}>
                              <span style={{ color: row.s_warehouse ? 'var(--text-main)' : 'var(--text-muted)' }}>
                                {row.s_warehouse || '—'}
                              </span>
                              <ArrowRight size={12} color="var(--text-muted)" />
                              <span style={{ fontWeight: 600, color: row.t_warehouse ? 'var(--primary)' : 'var(--text-muted)' }}>
                                {row.t_warehouse || '—'}
                              </span>
                            </div>
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>
                            {Number(row.qty).toFixed(2)}
                          </td>
                          <td style={{ padding: '8px 12px', color: 'var(--text-muted)' }}>
                            {row.uom}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            {row.batch_no ? (
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '2px 8px',
                                borderRadius: '4px',
                                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                color: '#2563eb',
                                border: '1px solid rgba(59, 130, 246, 0.25)',
                                fontSize: '11px',
                                fontFamily: 'monospace',
                                fontWeight: 600
                              }}>
                                🏷️ {row.batch_no}
                              </span>
                            ) : (
                              <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

