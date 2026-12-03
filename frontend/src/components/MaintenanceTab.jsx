import React, { useState, useEffect } from 'react';
import { frappe } from '../services/frappe';
import { FormFootnote } from './LaboratoryTab';
import { StageStatusBadge, StageAuditCard } from './StageAuditCard';
import IncidentMarkerSection from './IncidentMarkerSection';
import { LabChildTable } from './LabMetadataFields';
import { normalizeLabField } from './labFieldMetadata';
import { createLabLinkLoader } from './labLinkOptions';
import { Download } from 'lucide-react';

const loadMaintLinkOptions = createLabLinkLoader(frappe);

const MAINT_WEIGHT_CHECK_FIELDS = [
  { fieldname: 'date', label: 'Date', fieldtype: 'Date', reqd: 1, in_list_view: 1 },
  { fieldname: 'checkedBy', label: 'Checked By', fieldtype: 'Link', options: 'Employee', reqd: 1, in_list_view: 1 },
  { fieldname: 'verifiedBy', label: 'Verified By', fieldtype: 'Link', options: 'Employee', reqd: 1, in_list_view: 1 },
  { fieldname: 'productDesc', label: 'Product Description', fieldtype: 'Data', in_list_view: 1 },
  { fieldname: 'weight1', label: 'Weight 1', fieldtype: 'Float' },
  { fieldname: 'weight2', label: 'Weight 2', fieldtype: 'Float' }
];
import { buildFilterSummary, deduplicateRecords, normalizeRecordDate, exportLogsToCsv } from '../utils/exportLogsCsv';
import {
  Scale,
  X,
  Loader2,
  ClipboardList,
  Trash2,
  User,
  Settings,
  PenTool,
  Search,
  Globe,
  Factory,
  Wrench,
  Clock,
  LayoutGrid,
  List,
  Check,
  FileEdit,
  FolderOpen,
  Eye,
  AlertTriangle
} from 'lucide-react';

const INCIDENT_FIELD_NAMES = new Set(['is_incident', 'incident_severity', 'incident_note', 'linked_incident', 'incident_section']);

// Helper to dynamically fetch Link options for target DocTypes
const fetchLinkOptionsMap = async (fields, childMetasObj) => {
  const linkDoctypes = new Set();
  (fields || []).forEach(f => {
    if (f.fieldtype === 'Link' && f.options) linkDoctypes.add(f.options);
  });
  Object.values(childMetasObj || {}).forEach(cFields => {
    (cFields || []).forEach(cf => {
      if (cf.fieldtype === 'Link' && cf.options) linkDoctypes.add(cf.options);
    });
  });

  const optsMap = {};
  await Promise.all(
    Array.from(linkDoctypes).map(async (dt) => {
      try {
        const res = await frappe.getLinkOptions(dt, 100);
        optsMap[dt] = (res || []).map(r => (typeof r === 'object' ? (r.name || r.title || String(r)) : String(r)));
      } catch (err) {
        console.warn(`Failed to fetch link options for ${dt}:`, err);
        optsMap[dt] = [];
      }
    })
  );
  return optsMap;
};

const isDatetimeField = (fieldtype, fieldname, label) => {
  if (!fieldtype && !fieldname && !label) return false;
  const ft = (fieldtype || '').toLowerCase();
  const fn = (fieldname || '').toLowerCase();
  const lb = (label || '').toLowerCase();
  return (
    ft === 'datetime' ||
    ft === 'date time' ||
    ft.includes('datetime') ||
    lb.includes('date & time') ||
    lb.includes('date and time') ||
    lb.includes('datetime') ||
    fn.endsWith('_datetime') ||
    fn.endsWith('_date_time') ||
    fn.includes('incubation_in') ||
    fn.includes('incubation_out')
  );
};

export function MaintForm88DynamicModal({ onClose, onSubmit, employeeList, handleSearchEmployees, showEmployeeDropdown, setShowEmployeeDropdown, activeSearchField, saving, workOrders = [] }) {
  const [formData, setFormData] = useState({
    date: new Date().toISOString().slice(0, 10),
    checked_by: '',
    verified_by: '',
    overall_comments: ''
  });
  const [isIncident, setIsIncident] = useState(false);
  const [incidentSeverity, setIncidentSeverity] = useState('Medium');
  const [incidentNote, setIncidentNote] = useState('');
  const [meta, setMeta] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [childMetas, setChildMetas] = useState({});
  const [linkOptionsMap, setLinkOptionsMap] = useState({});
  const [tableData, setTableData] = useState({});

  useEffect(() => {
    let isMounted = true;
    async function fetchMeta() {
      try {
        setLoadingMeta(true);
        console.log('[MaintForm88DynamicModal] Fetching DocType meta for "Weight Check"...');
        let doctypeMeta = await frappe.getDocTypeMeta('Weight Check');
        if (!doctypeMeta || !doctypeMeta.fields) {
          doctypeMeta = await frappe.getDocTypeMeta('For Weight Check Checklist');
        }
        let fields = doctypeMeta?.fields;

        if (!fields || fields.length === 0) {
          fields = [
            { idx: 1, fieldname: 'date', label: 'Date', fieldtype: 'Date' },
            { idx: 2, fieldname: 'work_order', label: 'Work Order', fieldtype: 'Link', options: 'Work Order' },
            { idx: 3, fieldname: 'checked_by', label: 'Checked By (Chemist)', fieldtype: 'Link', options: 'Employee' },
            { idx: 4, fieldname: 'verified_by', label: 'Verified By (Supervisor)', fieldtype: 'Link', options: 'Employee' },
            { idx: 5, fieldname: 'product_desc', label: 'Product Description', fieldtype: 'Data' },
            { idx: 6, fieldname: 'weight_1', label: 'Weight Check 1 (g)', fieldtype: 'Float' },
            { idx: 7, fieldname: 'weight_2', label: 'Weight Check 2 (g)', fieldtype: 'Float' },
            { idx: 8, fieldname: 'overall_comments', label: 'Overall Comments / Remarks', fieldtype: 'Small Text' },
            { idx: 9, fieldname: 'weight_check_table', label: 'Weight Check Table', fieldtype: 'Table', options: 'Weight Check Table' }
          ];
        }

        if (isMounted) {
          console.log('[Weight Check Meta]:', doctypeMeta);
          setMeta({ ...(doctypeMeta || {}), fields });
          const tableFieldsList = fields.filter(f => f.fieldtype === 'Table' && f.options);
          const childMetasObj = {};
          for (const tf of tableFieldsList) {
            try {
              const childMeta = await frappe.getDocTypeMeta(tf.options);
              if (childMeta && childMeta.fields) {
                childMetasObj[tf.options] = childMeta.fields;
              }
            } catch (err) {
              console.error(`Error fetching child meta for ${tf.options}:`, err);
            }
          }
          setChildMetas(childMetasObj);

          fetchLinkOptionsMap(fields, childMetasObj).then(optsMap => {
            if (isMounted) setLinkOptionsMap(optsMap);
          });
        }
      } catch (err) {
        console.error('[MaintForm88DynamicModal] Error fetching meta fields for Weight Check:', err);
      } finally {
        if (isMounted) setLoadingMeta(false);
      }
    }
    fetchMeta();
    return () => { isMounted = false; };
  }, []);

  const parseSelectOptions = (rawOptions) => {
    if (!rawOptions) return [];
    if (Array.isArray(rawOptions)) {
      return rawOptions.map(opt => {
        if (typeof opt === 'object' && opt !== null) {
          return opt.value ?? opt.label ?? String(opt);
        }
        return String(opt).trim();
      }).filter(Boolean);
    }
    if (typeof rawOptions === 'string') {
      return rawOptions.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }
    return [];
  };

  const handleFieldChange = (fieldname, val) => {
    setFormData(prev => ({ ...prev, [fieldname]: val }));
  };

  const handleTableInputChange = (tableFieldName, rowIdx, fieldname, val) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).map((row, rIdx) =>
        rIdx === rowIdx ? { ...row, [fieldname]: val } : row
      )
    }));
  };

  const addTableRow = (tableFieldName, childDoctype) => {
    const childFields = (childMetas[childDoctype] || []);
    const newRow = {};
    childFields.forEach(f => {
      newRow[f.fieldname] = f.fieldtype === 'Select' ? (parseSelectOptions(f.options)[0] || '') : '';
    });
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: [...(prev[tableFieldName] || []), newRow]
    }));
  };

  const removeTableRow = (tableFieldName, rowIdx) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).filter((_, rIdx) => rIdx !== rowIdx)
    }));
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    const targetWo = formData.work_order || formData.workOrder;
    if (targetWo) {
      const woObj = (workOrders || []).find(w => w.id === targetWo || w.name === targetWo);
      if (woObj?.status === 'Cancelled') {
        alert(`Work Order ${targetWo} is Cancelled. Forms cannot be submitted for cancelled work orders.`);
        return;
      }
    }
    onSubmit({
      doctype: 'Weight Check',
      ...formData,
      is_incident: isIncident ? 1 : 0,
      incident_severity: incidentSeverity,
      incident_note: incidentNote,
      ...tableData
    });
  };

  const fieldsList = meta?.fields || [];
  const nonTableFields = fieldsList.filter(f =>
    f.fieldtype !== 'Table' &&
    f.fieldtype !== 'Signature' &&
    f.fieldtype !== 'Section Break' &&
    f.fieldtype !== 'Column Break' &&
    f.fieldtype !== 'Fold' &&
    f.fieldname !== 'amended_from' &&
    !INCIDENT_FIELD_NAMES.has(f.fieldname) &&
    f.hidden !== 1
  );
  const tableFields = fieldsList.filter(f => f.fieldtype === 'Table');

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }} onClick={() => setShowEmployeeDropdown && setShowEmployeeDropdown(false)}>
      <div className="modal-panel" style={{ width: '680px', maxWidth: '95%' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><Scale size={18} /><span>Form 88: Weight Check</span></h3>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Weight check log sheet for finished products and line checks
            </div>
          </div>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmitForm}>
          <div className="modal-content" style={{ maxHeight: '75vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', padding: '16px', fontSize: '12px' }}>
            {loadingMeta ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: '600' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Loader2 size={14} className="spin" /><span>Syncing meta fields dynamically for DocType "Weight Check"...</span></span>
              </div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                  {nonTableFields.map(field => {
                    if (field.fieldtype === 'Select') {
                      const opts = parseSelectOptions(field.options);
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <select
                            className="text-input"
                            value={formData[field.fieldname] ?? opts[0] ?? ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          >
                            <option value="">-- Select {field.label} --</option>
                            {opts.map(opt => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Check') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <input
                            type="checkbox"
                            id={`wc88_${field.fieldname}`}
                            checked={!!formData[field.fieldname]}
                            onChange={e => handleFieldChange(field.fieldname, e.target.checked ? 1 : 0)}
                          />
                          <label htmlFor={`wc88_${field.fieldname}`} className="input-label" style={{ margin: 0, cursor: 'pointer', fontWeight: '600' }}>
                            {field.label}
                          </label>
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Small Text' || field.fieldtype === 'Text') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 2' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <textarea
                            className="text-input"
                            style={{ minHeight: '60px' }}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (isDatetimeField(field.fieldtype, field.fieldname, field.label)) {
                      const now = new Date();
                      const localDT = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="datetime-local"
                            className="text-input"
                            value={formData[field.fieldname] || localDT}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Date') {
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="date"
                            className="text-input"
                            value={formData[field.fieldname] || new Date().toISOString().slice(0, 10)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Time') {
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="time"
                            className="text-input"
                            value={formData[field.fieldname] || new Date().toTimeString().slice(0, 5)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Datetime' || field.fieldtype === 'Date Time') {
                      const now = new Date();
                      const localDT = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="datetime-local"
                            className="text-input"
                            value={formData[field.fieldname] || localDT}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Link') {
                      const targetDoctype = field.options || 'Employee';
                      const isEmpTarget = targetDoctype === 'Employee' || targetDoctype === 'User';
                      const sKey = field.fieldname;

                      const empOpts = isEmpTarget ? (employeeList || []).map(e => `${e.employee_name || e.name} (${e.name})`) : [];
                      const fetchedOpts = linkOptionsMap[targetDoctype] || [];
                      const woOpts = (field.fieldname === 'work_order' || targetDoctype === 'Work Order')
                        ? (workOrders || []).filter(wo => typeof wo === 'string' || (wo.status || '').toLowerCase() !== 'cancelled').map(wo => typeof wo === 'string' ? wo : (wo.name || wo.work_order || wo.id || ''))
                        : [];
                      const combinedOpts = Array.from(new Set([...empOpts, ...fetchedOpts, ...woOpts]));
                      const datalistId = `dl_m88_${sKey}`;

                      return (
                        <div key={field.fieldname} className="form-group" style={{ position: 'relative' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="text"
                            list={isEmpTarget ? undefined : datalistId}
                            className="text-input"
                            placeholder={`Select or type ${field.label}...`}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            onFocus={() => {
                              if (isEmpTarget) {
                                handleSearchEmployees(formData[field.fieldname] || '', sKey);
                                if (setShowEmployeeDropdown) setShowEmployeeDropdown(true);
                              }
                            }}
                          />
                          {!isEmpTarget && (
                            <datalist id={datalistId}>
                              {combinedOpts.map((opt, idx) => (
                                <option key={idx} value={opt} />
                              ))}
                            </datalist>
                          )}
                          {isEmpTarget && showEmployeeDropdown && activeSearchField === sKey && employeeList?.length > 0 && (
                            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', maxHeight: '150px', overflowY: 'auto', zIndex: 1200, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
                              {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => {
                                const empVal = `${emp.employee_name || emp.name} (${emp.name})`;
                                return (
                                  <div
                                    key={emp.name}
                                    style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
                                    onMouseDown={() => {
                                      handleFieldChange(field.fieldname, empVal);
                                      if (setShowEmployeeDropdown) setShowEmployeeDropdown(false);
                                    }}
                                  >
                                    <strong>{emp.employee_name}</strong> <span style={{ color: '#64748b' }}>({emp.name})</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div key={field.fieldname} className="form-group">
                        <label className="input-label" style={{ fontWeight: '600' }}>
                          {field.label} {field.reqd ? '*' : ''}
                        </label>
                        <input
                          type={field.fieldtype === 'Int' || field.fieldtype === 'Float' ? 'number' : 'text'}
                          className="text-input"
                          value={formData[field.fieldname] || ''}
                          onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                        />
                      </div>
                    );
                  })}
                </div>

                {tableFields.map(tf => {
                  const childDoctype = tf.options;
                  const childFields = (childMetas[childDoctype] || []).map(normalizeLabField);

                  return (
                    <div key={tf.fieldname} style={{ marginTop: '12px' }}>
                      <LabChildTable
                        tableField={tf}
                        childFields={childFields}
                        rows={tableData[tf.fieldname] || []}
                        parentDoc={formData}
                        onAddRow={() => addTableRow(tf.fieldname, childDoctype)}
                        onRemoveRow={rIdx => removeTableRow(tf.fieldname, rIdx)}
                        onRowChange={(rIdx, fieldname, value) => handleTableInputChange(tf.fieldname, rIdx, fieldname, value)}
                        linkOptionsMap={linkOptionsMap}
                        employeeList={employeeList}
                        loadLinkOptions={loadMaintLinkOptions}
                        emptyMessage={'No rows added yet. Click "+ Add Row" above.'}
                      />
                    </div>
                  );
                })}

                <div style={{ marginTop: '12px' }}>
                  <IncidentMarkerSection
                    isIncident={isIncident}
                    severity={incidentSeverity}
                    note={incidentNote}
                    onChange={(field, val) => {
                      if (field === 'is_incident') setIsIncident(Boolean(val));
                      else if (field === 'incident_severity') setIncidentSeverity(val);
                      else if (field === 'incident_note') setIncidentNote(val);
                    }}
                  />
                </div>
              </>
            )}
          </div>
          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" className="secondary-btn" disabled={saving} onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? 'Saving...' : 'Save Weight Check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MaintForm107Modal({ onClose, onSubmit, employeeList, handleSearchEmployees, showEmployeeDropdown, setShowEmployeeDropdown, activeSearchField, saving, workOrders = [] }) {
  const [formData, setFormData] = useState({
    date: new Date().toISOString().slice(0, 10),
    time: new Date().toTimeString().slice(0, 5),
    shift: 'Morning Shift',
    line_machine: 'Production Line 1',
    product_name: 'Island Chill Mineral Water',
    target_weight: '600',
    measured_weight: '601',
    operator: '',
    supervisor: ''
  });
  const [isIncident, setIsIncident] = useState(false);
  const [incidentSeverity, setIncidentSeverity] = useState('Medium');
  const [incidentNote, setIncidentNote] = useState('');
  const [meta, setMeta] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [childMetas, setChildMetas] = useState({});
  const [linkOptionsMap, setLinkOptionsMap] = useState({});
  const [tableData, setTableData] = useState({});

  useEffect(() => {
    let isMounted = true;
    async function fetchMeta() {
      try {
        setLoadingMeta(true);
        console.log('[MaintForm107Modal] Fetching DocType meta for "Hourly Weight Check Form"...');
        const doctypeMeta = await frappe.getDocTypeMeta('Hourly Weight Check Form');
        let fields = doctypeMeta?.fields;

        if (!fields || fields.length === 0) {
          fields = [
            { idx: 1, fieldname: 'date', label: 'Inspection Date', fieldtype: 'Date' },
            { idx: 2, fieldname: 'time', label: 'Inspection Time', fieldtype: 'Time' },
            { idx: 3, fieldname: 'shift', label: 'Shift', fieldtype: 'Select', options: 'Morning Shift\nAfternoon Shift\nNight Shift' },
            { idx: 4, fieldname: 'work_order', label: 'Work Order', fieldtype: 'Link', options: 'Work Order' },
            { idx: 5, fieldname: 'line_machine', label: 'Production Line / Machine', fieldtype: 'Data' },
            { idx: 6, fieldname: 'product_name', label: 'Product Name', fieldtype: 'Data' },
            { idx: 7, fieldname: 'target_weight', label: 'Target Weight (g)', fieldtype: 'Float' },
            { idx: 8, fieldname: 'measured_weight', label: 'Measured Weight (g)', fieldtype: 'Float' },
            { idx: 9, fieldname: 'min_weight', label: 'Min Weight Limit (g)', fieldtype: 'Float' },
            { idx: 10, fieldname: 'max_weight', label: 'Max Weight Limit (g)', fieldtype: 'Float' },
            { idx: 11, fieldname: 'status', label: 'Weight Status', fieldtype: 'Select', options: 'Pass\nFail\nWithin Specs\nOut of Specs' },
            { idx: 12, fieldname: 'operator', label: 'Operator Name', fieldtype: 'Link', options: 'Employee' },
            { idx: 13, fieldname: 'supervisor', label: 'Supervisor Name', fieldtype: 'Link', options: 'Employee' },
            { idx: 14, fieldname: 'comments', label: 'Notes / Remarks', fieldtype: 'Small Text' }
          ];
        }

        if (isMounted) {
          console.log('[Hourly Weight Check Meta]:', doctypeMeta);
          setMeta({ ...(doctypeMeta || {}), fields });
          const tableFieldsList = fields.filter(f => f.fieldtype === 'Table' && f.options);
          const childMetasObj = {};
          for (const tf of tableFieldsList) {
            try {
              const childMeta = await frappe.getDocTypeMeta(tf.options);
              if (childMeta && childMeta.fields) {
                childMetasObj[tf.options] = childMeta.fields;
              }
            } catch (err) {
              console.error(`Error fetching child meta for ${tf.options}:`, err);
            }
          }
          setChildMetas(childMetasObj);

          fetchLinkOptionsMap(fields, childMetasObj).then(optsMap => {
            if (isMounted) setLinkOptionsMap(optsMap);
          });
        }
      } catch (err) {
        console.error('[MaintForm107Modal] Error fetching meta fields for Hourly Weight Check Form:', err);
      } finally {
        if (isMounted) setLoadingMeta(false);
      }
    }
    fetchMeta();
    return () => { isMounted = false; };
  }, []);

  const parseSelectOptions = (rawOptions) => {
    if (!rawOptions) return [];
    if (Array.isArray(rawOptions)) {
      return rawOptions.map(opt => {
        if (typeof opt === 'object' && opt !== null) {
          return opt.value ?? opt.label ?? String(opt);
        }
        return String(opt).trim();
      }).filter(Boolean);
    }
    if (typeof rawOptions === 'string') {
      return rawOptions.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }
    return [];
  };

  const handleFieldChange = (fieldname, val) => {
    setFormData(prev => ({ ...prev, [fieldname]: val }));
  };

  const handleTableInputChange = (tableFieldName, rowIdx, fieldname, val) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).map((row, rIdx) =>
        rIdx === rowIdx ? { ...row, [fieldname]: val } : row
      )
    }));
  };

  const addTableRow = (tableFieldName, childDoctype) => {
    const childFields = (childMetas[childDoctype] || []);
    const newRow = {};
    childFields.forEach(f => {
      newRow[f.fieldname] = f.fieldtype === 'Select' ? (parseSelectOptions(f.options)[0] || '') : '';
    });
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: [...(prev[tableFieldName] || []), newRow]
    }));
  };

  const removeTableRow = (tableFieldName, rowIdx) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).filter((_, rIdx) => rIdx !== rowIdx)
    }));
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    const targetWo = formData.work_order || formData.workOrder;
    if (targetWo) {
      const woObj = (workOrders || []).find(w => w.id === targetWo || w.name === targetWo);
      if (woObj?.status === 'Cancelled') {
        alert(`Work Order ${targetWo} is Cancelled. Forms cannot be submitted for cancelled work orders.`);
        return;
      }
    }
    onSubmit({
      doctype: 'Hourly Weight Check Form',
      ...formData,
      is_incident: isIncident ? 1 : 0,
      incident_severity: incidentSeverity,
      incident_note: incidentNote,
      ...tableData
    });
  };

  const fieldsList = meta?.fields || [];
  const nonTableFields = fieldsList.filter(f =>
    f.fieldtype !== 'Table' &&
    f.fieldtype !== 'Signature' &&
    f.fieldtype !== 'Section Break' &&
    f.fieldtype !== 'Column Break' &&
    f.fieldtype !== 'Fold' &&
    f.fieldname !== 'amended_from' &&
    !INCIDENT_FIELD_NAMES.has(f.fieldname) &&
    f.hidden !== 1
  );
  const tableFields = fieldsList.filter(f => f.fieldtype === 'Table');

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }} onClick={() => setShowEmployeeDropdown && setShowEmployeeDropdown(false)}>
      <div className="modal-panel" style={{ width: '680px', maxWidth: '95%' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><Scale size={18} /><span>Form 107: Hourly Weight Check Form</span></h3>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Hourly container weight verification log, scale readings, and net weight specs
            </div>
          </div>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmitForm}>
          <div className="modal-content" style={{ maxHeight: '75vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', padding: '16px', fontSize: '12px' }}>
            {loadingMeta ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: '600' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Loader2 size={14} className="spin" /><span>Syncing meta fields dynamically for DocType "Hourly Weight Check Form"...</span></span>
              </div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                  {nonTableFields.map(field => {
                    if (field.fieldtype === 'Select') {
                      const opts = parseSelectOptions(field.options);
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <select
                            className="text-input"
                            value={formData[field.fieldname] ?? opts[0] ?? ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          >
                            <option value="">-- Select {field.label} --</option>
                            {opts.map(opt => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Check') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <input
                            type="checkbox"
                            id={`hw107_${field.fieldname}`}
                            checked={!!formData[field.fieldname]}
                            onChange={e => handleFieldChange(field.fieldname, e.target.checked ? 1 : 0)}
                          />
                          <label htmlFor={`hw107_${field.fieldname}`} className="input-label" style={{ margin: 0, cursor: 'pointer', fontWeight: '600' }}>
                            {field.label}
                          </label>
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Small Text' || field.fieldtype === 'Text') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 2' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <textarea
                            className="text-input"
                            style={{ minHeight: '60px' }}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (isDatetimeField(field.fieldtype, field.fieldname, field.label)) {
                      const now = new Date();
                      const localDT = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="datetime-local"
                            className="text-input"
                            value={formData[field.fieldname] || localDT}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Date') {
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="date"
                            className="text-input"
                            value={formData[field.fieldname] || new Date().toISOString().slice(0, 10)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Time') {
                      return (
                        <div key={field.fieldname} className="form-group">
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="time"
                            className="text-input"
                            value={formData[field.fieldname] || new Date().toTimeString().slice(0, 5)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Link') {
                      const targetDoctype = field.options || 'Employee';
                      const isEmpTarget = targetDoctype === 'Employee' || targetDoctype === 'User';
                      const sKey = field.fieldname;

                      const empOpts = isEmpTarget ? (employeeList || []).map(e => `${e.employee_name || e.name} (${e.name})`) : [];
                      const fetchedOpts = linkOptionsMap[targetDoctype] || [];
                      const woOpts = (field.fieldname === 'work_order' || targetDoctype === 'Work Order')
                        ? (workOrders || []).filter(wo => typeof wo === 'string' || (wo.status || '').toLowerCase() !== 'cancelled').map(wo => typeof wo === 'string' ? wo : (wo.name || wo.work_order || wo.id || ''))
                        : [];
                      const combinedOpts = Array.from(new Set([...empOpts, ...fetchedOpts, ...woOpts]));
                      const datalistId = `dl_m107_${sKey}`;

                      return (
                        <div key={field.fieldname} className="form-group" style={{ position: 'relative' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd ? '*' : ''}
                          </label>
                          <input
                            type="text"
                            list={isEmpTarget ? undefined : datalistId}
                            className="text-input"
                            placeholder={`Select or type ${field.label}...`}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            onFocus={() => {
                              if (isEmpTarget) {
                                handleSearchEmployees(formData[field.fieldname] || '', sKey);
                                if (setShowEmployeeDropdown) setShowEmployeeDropdown(true);
                              }
                            }}
                          />
                          {!isEmpTarget && (
                            <datalist id={datalistId}>
                              {combinedOpts.map((opt, idx) => (
                                <option key={idx} value={opt} />
                              ))}
                            </datalist>
                          )}
                          {isEmpTarget && showEmployeeDropdown && activeSearchField === sKey && employeeList?.length > 0 && (
                            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', maxHeight: '150px', overflowY: 'auto', zIndex: 1200, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
                              {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => {
                                const empVal = `${emp.employee_name || emp.name} (${emp.name})`;
                                return (
                                  <div
                                    key={emp.name}
                                    style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
                                    onMouseDown={() => {
                                      handleFieldChange(field.fieldname, empVal);
                                      if (setShowEmployeeDropdown) setShowEmployeeDropdown(false);
                                    }}
                                  >
                                    <strong>{emp.employee_name}</strong> <span style={{ color: '#64748b' }}>({emp.name})</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div key={field.fieldname} className="form-group">
                        <label className="input-label" style={{ fontWeight: '600' }}>
                          {field.label} {field.reqd ? '*' : ''}
                        </label>
                        <input
                          type={field.fieldtype === 'Int' || field.fieldtype === 'Float' ? 'number' : 'text'}
                          className="text-input"
                          value={formData[field.fieldname] || ''}
                          onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                        />
                      </div>
                    );
                  })}
                </div>

                {tableFields.map(tf => {
                  const childDoctype = tf.options;
                  const childFields = (childMetas[childDoctype] || []).map(normalizeLabField);

                  return (
                    <div key={tf.fieldname} style={{ marginTop: '12px' }}>
                      <LabChildTable
                        tableField={tf}
                        childFields={childFields}
                        rows={tableData[tf.fieldname] || []}
                        parentDoc={formData}
                        onAddRow={() => addTableRow(tf.fieldname, childDoctype)}
                        onRemoveRow={rIdx => removeTableRow(tf.fieldname, rIdx)}
                        onRowChange={(rIdx, fieldname, value) => handleTableInputChange(tf.fieldname, rIdx, fieldname, value)}
                        linkOptionsMap={linkOptionsMap}
                        employeeList={employeeList}
                        loadLinkOptions={loadMaintLinkOptions}
                        emptyMessage={'No rows added yet. Click "+ Add Row" above.'}
                      />
                    </div>
                  );
                })}

                <div style={{ marginTop: '12px' }}>
                  <IncidentMarkerSection
                    isIncident={isIncident}
                    severity={incidentSeverity}
                    note={incidentNote}
                    onChange={(field, val) => {
                      if (field === 'is_incident') setIsIncident(Boolean(val));
                      else if (field === 'incident_severity') setIncidentSeverity(val);
                      else if (field === 'incident_note') setIncidentNote(val);
                    }}
                  />
                </div>
              </>
            )}
          </div>
          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" className="secondary-btn" disabled={saving} onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? 'Saving...' : 'Save Hourly Weight Check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MaintWeightCheckModal({ onClose, onSubmit, employeeList, handleSearchEmployees, showEmployeeDropdown, setShowEmployeeDropdown, activeSearchField }) {
  const [rows, setRows] = useState(Array.from({ length: 8 }, () => ({
    date: new Date().toISOString().slice(0, 10),
    checkedBy: '',
    verifiedBy: '',
    productDesc: 'Island Chill Artesian Water',
    weight1: '602',
    weight2: '601'
  })));

  const [overallComments, setOverallComments] = useState('');
  const [isIncident, setIsIncident] = useState(false);
  const [incidentSeverity, setIncidentSeverity] = useState('Medium');
  const [incidentNote, setIncidentNote] = useState('');

  const handleRowChange = (idx, key, val) => {
    setRows(prev => prev.map((r, rIdx) => rIdx === idx ? { ...r, [key]: val } : r));
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (e.target.closest && !e.target.closest('td') && !e.target.closest('.autocomplete-dropdown') && !e.target.closest('.dropdown-item')) {
        setShowEmployeeDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [setShowEmployeeDropdown]);

  const handleSubmit = (e) => {
    e.preventDefault();
    onSubmit({
      rows,
      checkedBy: rows[0].checkedBy || 'Chemist',
      verifiedBy: rows[0].verifiedBy || 'QC SV',
      overallComments,
      is_incident: isIncident ? 1 : 0,
      incident_severity: incidentSeverity,
      incident_note: incidentNote
    });
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-panel" style={{ width: '900px', maxWidth: '95%' }}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0 }}>Island Chill / Crush / US Cola</h3>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Standard Form 88: For Weight Check Checklist</span>
          </div>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-content" style={{ maxHeight: '70vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '12px' }}>
            <div style={{ padding: '8px 12px', backgroundColor: '#f9fafb', borderLeft: '4px solid var(--accent)', color: 'var(--text-heading)' }}>
              <strong>Weight Check frequency:</strong> Weight Check frequency is twice per Day.
            </div>

            <LabChildTable
              tableField={{ fieldname: 'weight_checks', label: 'Weight Check Slots', fieldtype: 'Table' }}
              childFields={MAINT_WEIGHT_CHECK_FIELDS}
              rows={rows}
              parentDoc={{}}
              onAddRow={() => {}}
              onRemoveRow={() => {}}
              onRowChange={handleRowChange}
              employeeList={employeeList}
              loadLinkOptions={loadMaintLinkOptions}
              allowAdd={false}
              allowRemove={false}
            />
            <div className="form-group" style={{ marginTop: '12px' }}>
              <label style={{ fontSize: '11px', fontWeight: '600' }}>Overall Comments / Remarks</label>
              <textarea
                className="form-input"
                style={{ minHeight: '50px', padding: '6px' }}
                value={overallComments}
                onChange={e => setOverallComments(e.target.value)}
                placeholder="Enter any additional observations, non-conformance notes, or adjustments made..."
              />
            </div>

            <div style={{ marginTop: '8px' }}>
              <IncidentMarkerSection
                isIncident={isIncident}
                severity={incidentSeverity}
                note={incidentNote}
                onChange={(field, val) => {
                  if (field === 'is_incident') setIsIncident(Boolean(val));
                  else if (field === 'incident_severity') setIncidentSeverity(val);
                  else if (field === 'incident_note') setIncidentNote(val);
                }}
              />
            </div>
          </div>
          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" className="secondary-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-btn">Save Weight Checks</button>
          </div>
        </form>
      </div>
    </div>
  );
}


export function MaintBreakdownModal({ onClose, onSubmit, employeeList, handleSearchEmployees, showEmployeeDropdown, setShowEmployeeDropdown, activeSearchField, workOrders = [] }) {
  const [requestorName, setRequestorName] = useState('');
  const [workOrder, setWorkOrder] = useState('');
  const [machineName, setMachineName] = useState('');
  const [breakdownDate, setBreakdownDate] = useState(new Date().toISOString().slice(0, 10));
  const [breakdownTime, setBreakdownTime] = useState('10:00');
  const [breakdownDesc, setBreakdownDesc] = useState('');
  const [checkedBySV, setCheckedBySV] = useState('');
  const [approvedByFM, setApprovedByFM] = useState('');

  const [receivedBy, setReceivedBy] = useState('');
  const [workAssessment, setWorkAssessment] = useState('Maintenance');
  const [workCarriedOut, setWorkCarriedOut] = useState('');
  const [partsUsed, setPartsUsed] = useState('');
  const [dateRepaired, setDateRepaired] = useState(new Date().toISOString().slice(0, 10));
  const [timeRepaired, setTimeRepaired] = useState('12:30');
  const [repairedDoneBy, setRepairedDoneBy] = useState('');
  const [approvedByMM, setApprovedByMM] = useState('');

  const [checkedByProdSV, setCheckedByProdSV] = useState('');
  const [approvedByProdFM, setApprovedByProdFM] = useState('');
  const [overallComments, setOverallComments] = useState('');
  const [isIncident, setIsIncident] = useState(false);
  const [incidentSeverity, setIncidentSeverity] = useState('Medium');
  const [incidentNote, setIncidentNote] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (workOrder) {
      const woObj = (workOrders || []).find(w => (w.id === workOrder || w.name === workOrder));
      if (woObj?.status === 'Cancelled') {
        alert(`Work Order ${workOrder} is Cancelled. Machine breakdowns cannot be logged for cancelled work orders.`);
        return;
      }
    }
    onSubmit({
      requestorName,
      work_order: workOrder,
      workOrder: workOrder,
      machineName, breakdownDate, breakdownTime, breakdownDesc, checkedBySV, approvedByFM,
      receivedBy, workAssessment, workCarriedOut, partsUsed, dateRepaired, timeRepaired, repairedDoneBy, approvedByMM,
      checkedByProdSV, approvedByProdFM, overallComments,
      is_incident: isIncident ? 1 : 0,
      incident_severity: incidentSeverity,
      incident_note: incidentNote
    });
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-panel" style={{ width: '920px', maxWidth: '95%' }}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0 }}>Island Chill - Carpenters Waters (Fiji) PTE Limited</h3>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Machine Breakdown Record Form (SOP-Island 002)</span>
          </div>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-content" style={{ maxHeight: '72vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', fontSize: '12px' }}>

            {/* Section 1 */}
            <div style={{ border: '1px solid var(--border-color)', padding: '12px', borderRadius: '8px' }}>
              <h4 style={{ color: 'var(--accent)', marginBottom: '8px', fontWeight: '700' }}>Section 1: To be filled-up by the Requestor</h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '8px' }}>
                <div style={{ position: 'relative' }}>
                  <label>Requestor Name *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={requestorName}
                    onChange={(e) => { setRequestorName(e.target.value); handleSearchEmployees(e.target.value, 'breakdownRequestor'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownRequestor' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setRequestorName(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label>Work Order</label>
                  <select className="form-input" value={workOrder} onChange={e => setWorkOrder(e.target.value)}>
                    <option value="">-- Select Work Order --</option>
                    {(workOrders || []).filter(wo => typeof wo === 'string' || (wo.status || '').toLowerCase() !== 'cancelled').map(wo => {
                      const woName = typeof wo === 'string' ? wo : (wo.name || wo.work_order || wo.id || '');
                      const itemDesc = typeof wo === 'object' && wo.production_item ? ` (${wo.production_item})` : '';
                      return <option key={woName} value={woName}>{woName}{itemDesc}</option>;
                    })}
                  </select>
                </div>
                <div>
                  <label>Machine Name & No. *</label>
                  <input type="text" className="form-input" required value={machineName} onChange={e => setMachineName(e.target.value)} placeholder="e.g. Coder - Domino #2" />
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <div style={{ flex: 1 }}>
                    <label>Breakdown Date</label>
                    <input type="date" className="form-input" min={new Date().toISOString().split('T')[0]} value={breakdownDate} onChange={e => setBreakdownDate(e.target.value)} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label>Time</label>
                    <input type="time" className="form-input" value={breakdownTime} onChange={e => setBreakdownTime(e.target.value)} />
                  </div>
                </div>
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label>Breakdown Description *</label>
                <textarea className="form-input" required style={{ minHeight: '50px', padding: '6px' }} value={breakdownDesc} onChange={e => setBreakdownDesc(e.target.value)} placeholder="Describe the failure symptoms..." />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ position: 'relative' }}>
                  <label>Checked By (SV Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={checkedBySV}
                    onChange={(e) => { setCheckedBySV(e.target.value); handleSearchEmployees(e.target.value, 'breakdownCheckedSV'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownCheckedSV' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setCheckedBySV(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ position: 'relative' }}>
                  <label>Approved By (FM Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={approvedByFM}
                    onChange={(e) => { setApprovedByFM(e.target.value); handleSearchEmployees(e.target.value, 'breakdownApprovedFM'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownApprovedFM' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setApprovedByFM(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Section 2 */}
            <div style={{ border: '1px solid var(--border-color)', padding: '12px', borderRadius: '8px' }}>
              <h4 style={{ color: 'var(--accent)', marginBottom: '8px', fontWeight: '700' }}>Section 2: To be filled-up by Maintenance</h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px', marginBottom: '8px' }}>
                <div style={{ position: 'relative' }}>
                  <label>Received By *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={receivedBy}
                    onChange={(e) => { setReceivedBy(e.target.value); handleSearchEmployees(e.target.value, 'breakdownReceivedBy'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownReceivedBy' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setReceivedBy(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label>Work In-charge Assessment</label>
                  <select className="form-input" value={workAssessment} onChange={e => setWorkAssessment(e.target.value)}>
                    <option value="Maintenance">Maintenance</option>
                    <option value="Contractor">Contractor</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <div style={{ flex: 1 }}>
                    <label>Date Repaired</label>
                    <input type="date" className="form-input" min={new Date().toISOString().split('T')[0]} value={dateRepaired} onChange={e => setDateRepaired(e.target.value)} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label>Time Repaired</label>
                    <input type="time" className="form-input" value={timeRepaired} onChange={e => setTimeRepaired(e.target.value)} />
                  </div>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '8px' }}>
                <div>
                  <label>Description of Work Carried Out *</label>
                  <textarea className="form-input" required style={{ minHeight: '50px', padding: '6px' }} value={workCarriedOut} onChange={e => setWorkCarriedOut(e.target.value)} />
                </div>
                <div>
                  <label>Parts Used</label>
                  <textarea className="form-input" style={{ minHeight: '50px', padding: '6px' }} value={partsUsed} onChange={e => setPartsUsed(e.target.value)} placeholder="List spare parts replaced..." />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ position: 'relative' }}>
                  <label>Repaired Done By (Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={repairedDoneBy}
                    onChange={(e) => { setRepairedDoneBy(e.target.value); handleSearchEmployees(e.target.value, 'breakdownRepairedBy'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownRepairedBy' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setRepairedDoneBy(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ position: 'relative' }}>
                  <label>Approved By (MM Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={approvedByMM}
                    onChange={(e) => { setApprovedByMM(e.target.value); handleSearchEmployees(e.target.value, 'breakdownApprovedMM'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownApprovedMM' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setApprovedByMM(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="form-group" style={{ marginTop: '12px', marginBottom: '12px' }}>
              <label style={{ fontSize: '11px', fontWeight: '600' }}>Overall Comments / Remarks</label>
              <textarea
                className="form-input"
                style={{ minHeight: '50px', padding: '6px' }}
                value={overallComments}
                onChange={e => setOverallComments(e.target.value)}
                placeholder="Enter any additional breakdown repair comments, root cause details, or notes..."
              />
            </div>

            {/* Section 3 */}
            <div style={{ border: '1px solid var(--border-color)', padding: '12px', borderRadius: '8px' }}>
              <h4 style={{ color: 'var(--accent)', marginBottom: '8px', fontWeight: '700' }}>Section 3: To be filled-up by Production</h4>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ position: 'relative' }}>
                  <label>Checked By (Production SV Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={checkedByProdSV}
                    onChange={(e) => { setCheckedByProdSV(e.target.value); handleSearchEmployees(e.target.value, 'breakdownCheckedProdSV'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownCheckedProdSV' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setCheckedByProdSV(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ position: 'relative' }}>
                  <label>Approved By (FM Name & Sign) *</label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    value={approvedByProdFM}
                    onChange={(e) => { setApprovedByProdFM(e.target.value); handleSearchEmployees(e.target.value, 'breakdownApprovedProdFM'); }}
                  />
                  {showEmployeeDropdown && activeSearchField === 'breakdownApprovedProdFM' && (
                    <div className="autocomplete-dropdown">
                      {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => (
                        <div key={emp.name} className="dropdown-item" onClick={() => { setApprovedByProdFM(`${emp.employee_name || emp.name} (${emp.name})`); setShowEmployeeDropdown(false); }}>
                          {emp.employee_name || emp.name} ({emp.name})
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Incident Marker Section */}
            <div style={{ marginTop: '8px' }}>
              <IncidentMarkerSection
                isIncident={isIncident}
                severity={incidentSeverity}
                note={incidentNote}
                onChange={(field, val) => {
                  if (field === 'is_incident') setIsIncident(Boolean(val));
                  else if (field === 'incident_severity') setIncidentSeverity(val);
                  else if (field === 'incident_note') setIncidentNote(val);
                }}
              />
            </div>

          </div>
          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" className="secondary-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-btn">Save Breakdown</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MaintPMRequestModal({ onClose, onSubmit, employeeList, handleSearchEmployees, showEmployeeDropdown, setShowEmployeeDropdown, activeSearchField, saving, workOrders = [] }) {
  const [formData, setFormData] = useState({
    date: new Date().toISOString().slice(0, 10),
    maintenance_type: 'Preventive',
    priority: 'Medium',
    status: 'Pending Approval'
  });
  const [isIncident, setIsIncident] = useState(false);
  const [incidentSeverity, setIncidentSeverity] = useState('Medium');
  const [incidentNote, setIncidentNote] = useState('');
  const [meta, setMeta] = useState(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [childMetas, setChildMetas] = useState({});
  const [linkOptionsMap, setLinkOptionsMap] = useState({});
  const [tableData, setTableData] = useState({});

  useEffect(() => {
    let isMounted = true;
    async function fetchMeta() {
      try {
        setLoadingMeta(true);
        console.log('[MaintPMRequestModal] Fetching DocType meta for "Preventive Maintenance Request"...');
        let doctypeMeta = await frappe.getDocTypeMeta('Preventive Maintenance Request');
        let fields = doctypeMeta?.fields;

        if (!fields || fields.length === 0) {
          fields = [
            { idx: 1, fieldname: 'request_date', label: 'Request Date', fieldtype: 'Date', reqd: 1 },
            { idx: 2, fieldname: 'work_order', label: 'Work Order', fieldtype: 'Link', options: 'Work Order' },
            { idx: 3, fieldname: 'title', label: 'Maintenance Title / Subject', fieldtype: 'Data', reqd: 1 },
            { idx: 4, fieldname: 'equipment', label: 'Equipment / Machine', fieldtype: 'Link', options: 'Equipment', reqd: 1 },
            { idx: 5, fieldname: 'maintenance_type', label: 'Maintenance Type', fieldtype: 'Select', options: 'Preventive\nRoutine\nInspection\nCalibration\nOverhaul\nBreakdown Action' },
            { idx: 6, fieldname: 'priority', label: 'Priority / Urgency', fieldtype: 'Select', options: 'Low\nMedium\nHigh\nUrgent' },
            { idx: 7, fieldname: 'requested_by', label: 'Requested By', fieldtype: 'Link', options: 'Employee', reqd: 1 },
            { idx: 8, fieldname: 'assigned_to', label: 'Assigned Technician / Lead', fieldtype: 'Link', options: 'Employee' },
            { idx: 9, fieldname: 'status', label: 'Status', fieldtype: 'Select', options: 'Draft\nPending Approval\nIn Progress\nCompleted\nCancelled' },
            { idx: 10, fieldname: 'scheduled_date', label: 'Scheduled Date & Time', fieldtype: 'Datetime' },
            { idx: 11, fieldname: 'description', label: 'Detailed Problem / Maintenance Scope Description', fieldtype: 'Small Text', reqd: 1 },
            { idx: 12, fieldname: 'action_taken', label: 'Action Taken / Execution Remarks', fieldtype: 'Small Text' }
          ];
        }

        if (isMounted) {
          setMeta({ ...(doctypeMeta || {}), fields });
          const tableFieldsList = fields.filter(f => f.fieldtype === 'Table' && f.options);
          const childMetasObj = {};
          for (const tf of tableFieldsList) {
            try {
              const childMeta = await frappe.getDocTypeMeta(tf.options);
              if (childMeta && childMeta.fields) {
                childMetasObj[tf.options] = childMeta.fields;
              }
            } catch (err) {
              console.error(`Error fetching child meta for ${tf.options}:`, err);
            }
          }
          setChildMetas(childMetasObj);

          fetchLinkOptionsMap(fields, childMetasObj).then(optsMap => {
            if (isMounted) setLinkOptionsMap(optsMap);
          });
        }
      } catch (err) {
        console.error('[MaintPMRequestModal] Error fetching meta fields for Preventive Maintenance Request:', err);
      } finally {
        if (isMounted) setLoadingMeta(false);
      }
    }
    fetchMeta();
    return () => { isMounted = false; };
  }, []);

  const parseSelectOptions = (rawOptions) => {
    if (!rawOptions) return [];
    if (Array.isArray(rawOptions)) {
      return rawOptions.map(opt => {
        if (typeof opt === 'object' && opt !== null) {
          return opt.value ?? opt.label ?? String(opt);
        }
        return String(opt).trim();
      }).filter(Boolean);
    }
    if (typeof rawOptions === 'string') {
      return rawOptions.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }
    return [];
  };

  const handleFieldChange = (fieldname, val) => {
    setFormData(prev => ({ ...prev, [fieldname]: val }));
  };

  const handleTableInputChange = (tableFieldName, rowIdx, fieldname, val) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).map((row, rIdx) =>
        rIdx === rowIdx ? { ...row, [fieldname]: val } : row
      )
    }));
  };

  const addTableRow = (tableFieldName, childDoctype) => {
    const childFields = (childMetas[childDoctype] || []);
    const newRow = {};
    childFields.forEach(f => {
      newRow[f.fieldname] = f.fieldtype === 'Select' ? (parseSelectOptions(f.options)[0] || '') : '';
    });
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: [...(prev[tableFieldName] || []), newRow]
    }));
  };

  const removeTableRow = (tableFieldName, rowIdx) => {
    setTableData(prev => ({
      ...prev,
      [tableFieldName]: (prev[tableFieldName] || []).filter((_, rIdx) => rIdx !== rowIdx)
    }));
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    const targetWo = formData.work_order || formData.workOrder;
    if (targetWo) {
      const woObj = (workOrders || []).find(w => w.id === targetWo || w.name === targetWo);
      if (woObj?.status === 'Cancelled') {
        alert(`Work Order ${targetWo} is Cancelled. Forms cannot be submitted for cancelled work orders.`);
        return;
      }
    }
    onSubmit({
      doctype: 'Preventive Maintenance Request',
      ...formData,
      is_incident: isIncident ? 1 : 0,
      incident_severity: incidentSeverity,
      incident_note: incidentNote,
      ...tableData
    });
  };

  const fieldsList = meta?.fields || [];
  const nonTableFields = fieldsList.filter(f =>
    f.fieldtype !== 'Table' &&
    f.fieldtype !== 'Signature' &&
    f.fieldtype !== 'Section Break' &&
    f.fieldtype !== 'Column Break' &&
    f.fieldtype !== 'Fold' &&
    f.fieldname !== 'amended_from' &&
    !INCIDENT_FIELD_NAMES.has(f.fieldname) &&
    f.hidden !== 1
  );
  const tableFields = fieldsList.filter(f => f.fieldtype === 'Table' && f.hidden !== 1);
  const signatureFields = fieldsList.filter(f => f.fieldtype === 'Signature' && f.hidden !== 1);

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }} onClick={() => setShowEmployeeDropdown && setShowEmployeeDropdown(false)}>
      <div className="modal-panel" style={{ width: '920px', maxWidth: '95%' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><Settings size={18} /><span>Form: Preventive Maintenance Request</span></h3>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Log & submit preventive maintenance requests for equipment & facility schedules
            </div>
          </div>
          <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>
        </div>
        <form onSubmit={handleSubmitForm}>
          <div className="modal-content" style={{ maxHeight: '75vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', padding: '16px', fontSize: '12px' }}>
            {loadingMeta ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontWeight: '600' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Loader2 size={14} className="spin" /><span>Syncing meta fields dynamically for DocType "Preventive Maintenance Request"...</span></span>
              </div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                  {nonTableFields.map(field => {
                    const isFullWidth = ['Small Text', 'Text', 'Long Text', 'Text Editor', 'Code', 'HTML Editor'].includes(field.fieldtype);

                    if (field.fieldtype === 'Select') {
                      const opts = parseSelectOptions(field.options);
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: isFullWidth ? 'span 3' : 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <select
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] ?? opts[0] ?? ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          >
                            <option value="">-- Select {field.label} --</option>
                            {opts.map(opt => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Check') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1', display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '18px' }}>
                          <input
                            type="checkbox"
                            id={`pmr_${field.fieldname}`}
                            checked={!!formData[field.fieldname]}
                            onChange={e => handleFieldChange(field.fieldname, e.target.checked ? 1 : 0)}
                          />
                          <label htmlFor={`pmr_${field.fieldname}`} className="input-label" style={{ margin: 0, cursor: 'pointer', fontWeight: '600' }}>
                            {field.label}
                          </label>
                        </div>
                      );
                    }

                    if (['Small Text', 'Text', 'Long Text', 'Text Editor', 'Code', 'HTML Editor'].includes(field.fieldtype)) {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 3' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <textarea
                            className="form-input"
                            style={{ minHeight: '60px', resize: 'vertical' }}
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            placeholder={field.label}
                          />
                        </div>
                      );
                    }

                    if (isDatetimeField(field.fieldtype, field.fieldname, field.label)) {
                      const now = new Date();
                      const localDT = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <input
                            type="datetime-local"
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || localDT}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Date') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <input
                            type="date"
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || new Date().toISOString().slice(0, 10)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Time') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <input
                            type="time"
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || new Date().toTimeString().slice(0, 5)}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Link' || field.fieldtype === 'Dynamic Link') {
                      const targetDoctype = field.options || 'Employee';
                      const isEmpTarget = targetDoctype === 'Employee' || targetDoctype === 'User' || field.fieldname.includes('by') || field.fieldname.includes('assigned');
                      const sKey = field.fieldname;

                      const empOpts = isEmpTarget ? (employeeList || []).map(e => `${e.employee_name || e.name} (${e.name})`) : [];
                      const fetchedOpts = linkOptionsMap[targetDoctype] || [];
                      const woOpts = (field.fieldname === 'work_order' || targetDoctype === 'Work Order')
                        ? (workOrders || []).filter(wo => typeof wo === 'string' || (wo.status || '').toLowerCase() !== 'cancelled').map(wo => typeof wo === 'string' ? wo : (wo.name || wo.work_order || wo.id || ''))
                        : [];
                      const combinedOpts = Array.from(new Set([...empOpts, ...fetchedOpts, ...woOpts]));
                      const datalistId = `dl_pmr_${sKey}`;

                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1', position: 'relative' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          {combinedOpts.length > 0 && !isEmpTarget ? (
                            <select
                              className="form-input"
                              required={field.reqd === 1}
                              value={formData[field.fieldname] || ''}
                              onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            >
                              <option value="">-- Select {field.label || targetDoctype} --</option>
                              {combinedOpts.map((opt, idx) => (
                                <option key={idx} value={opt}>{opt}</option>
                              ))}
                            </select>
                          ) : (
                            <>
                              <input
                                type="text"
                                list={isEmpTarget ? undefined : datalistId}
                                className="form-input"
                                required={field.reqd === 1}
                                placeholder={`Select or type ${field.label}...`}
                                value={formData[field.fieldname] || ''}
                                onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                                onFocus={() => {
                                  if (isEmpTarget && handleSearchEmployees) {
                                    handleSearchEmployees(formData[field.fieldname] || '', sKey);
                                    if (setShowEmployeeDropdown) setShowEmployeeDropdown(true);
                                  }
                                }}
                              />
                              {!isEmpTarget && (
                                <datalist id={datalistId}>
                                  {combinedOpts.map((opt, idx) => (
                                    <option key={idx} value={opt} />
                                  ))}
                                </datalist>
                              )}
                              {isEmpTarget && showEmployeeDropdown && activeSearchField === sKey && employeeList?.length > 0 && (
                                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', maxHeight: '150px', overflowY: 'auto', zIndex: 1200, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
                                  {employeeList.filter(emp => !emp.status || emp.status === 'Active').map(emp => {
                                    const empVal = `${emp.employee_name || emp.name} (${emp.name})`;
                                    return (
                                      <div
                                        key={emp.name}
                                        style={{ padding: '6px 10px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
                                        onMouseDown={() => {
                                          handleFieldChange(field.fieldname, empVal);
                                          if (setShowEmployeeDropdown) setShowEmployeeDropdown(false);
                                        }}
                                      >
                                        <strong>{emp.employee_name}</strong> <span style={{ color: '#64748b' }}>({emp.name})</span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    }

                    if (['Int', 'Float', 'Currency', 'Percent'].includes(field.fieldtype)) {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <input
                            type="number"
                            step="any"
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            placeholder={field.label}
                          />
                        </div>
                      );
                    }

                    if (field.fieldtype === 'Read Only') {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>{field.label}</label>
                          <input
                            type="text"
                            readOnly
                            className="form-input"
                            value={formData[field.fieldname] || '(Auto-generated)'}
                            style={{ backgroundColor: '#f3f4f6', color: 'var(--text-muted)' }}
                          />
                        </div>
                      );
                    }

                    if (['Attach', 'Attach Image', 'File'].includes(field.fieldtype)) {
                      return (
                        <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                          <label className="input-label" style={{ fontWeight: '600' }}>
                            {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                          </label>
                          <input
                            type="text"
                            className="form-input"
                            required={field.reqd === 1}
                            value={formData[field.fieldname] || ''}
                            onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                            placeholder={`Enter attachment file URL / path for ${field.label}...`}
                          />
                        </div>
                      );
                    }

                    return (
                      <div key={field.fieldname} className="form-group" style={{ gridColumn: 'span 1' }}>
                        <label className="input-label" style={{ fontWeight: '600' }}>
                          {field.label} {field.reqd === 1 && <span style={{ color: 'var(--danger)' }}>*</span>}
                        </label>
                        <input
                          type="text"
                          className="form-input"
                          required={field.reqd === 1}
                          value={formData[field.fieldname] || ''}
                          onChange={e => handleFieldChange(field.fieldname, e.target.value)}
                          placeholder={field.label}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Child Tables Section */}
                {tableFields.map(tf => {
                  const childDoctype = tf.options;
                  const childFields = (childMetas[childDoctype] || []).map(normalizeLabField);

                  return (
                    <div key={tf.fieldname} style={{ marginTop: '12px' }}>
                      <LabChildTable
                        tableField={tf}
                        childFields={childFields}
                        rows={tableData[tf.fieldname] || []}
                        parentDoc={formData}
                        onAddRow={() => addTableRow(tf.fieldname, childDoctype)}
                        onRemoveRow={rIdx => removeTableRow(tf.fieldname, rIdx)}
                        onRowChange={(rIdx, fieldname, value) => handleTableInputChange(tf.fieldname, rIdx, fieldname, value)}
                        linkOptionsMap={linkOptionsMap}
                        employeeList={employeeList}
                        loadLinkOptions={loadMaintLinkOptions}
                        emptyMessage={'No rows added yet. Click "+ Add Row" above.'}
                      />
                    </div>
                  );
                })}

                {/* Incident Marker Section */}
                <div style={{ marginTop: '12px' }}>
                  <IncidentMarkerSection
                    isIncident={isIncident}
                    severity={incidentSeverity}
                    note={incidentNote}
                    onChange={(field, val) => {
                      if (field === 'is_incident') setIsIncident(Boolean(val));
                      else if (field === 'incident_severity') setIncidentSeverity(val);
                      else if (field === 'incident_note') setIncidentNote(val);
                    }}
                  />
                </div>

                {/* 2-Stage Verification Note */}
                <div style={{ backgroundColor: 'rgba(245, 158, 11, 0.08)', border: '1px dashed #f59e0b', borderRadius: '8px', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px' }}>
                  <span style={{ fontSize: '18px' }}>⚖️</span>
                  <div style={{ fontSize: '11px', color: 'var(--text-main)' }}>
                    <strong style={{ color: '#d97706', display: 'block', marginBottom: '2px' }}>Auto-Routed for Verification</strong>
                    This maintenance request will be saved into <strong>Pending Verification</strong>. Supervisor verification & final approval will be completed in the <strong>Form Approvals Desk</strong>.
                  </div>
                </div>
              </>
            )}
            <FormFootnote doctype="Preventive Maintenance Request" defaultFormNo="Form PM-Request" formTitle="Preventive Maintenance Request Log" />
          </div>

          <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" className="secondary-btn" disabled={saving} onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? 'Saving...' : 'Submit PM Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


// ─── STATUS COLORS ────────────────────────────────────────────────────────────
const STATUS_COLOR = {
  'In Process': '#10b981',
  'Not Started': '#f59e0b',
  'Completed': '#6b7280',
  'Stopped': '#ef4444',
  default: '#6b7280'
};

function WOSelectorPopup({ workOrders, onSelect, onClose }) {
  const [searchQ, setSearchQ] = useState('');
  const [liveWOs, setLiveWOs] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const conn = frappe.getConnectionSettings();
    if (conn.isLive) {
      setLoading(true);
      frappe.getWorkOrderDashboard({ limit: 100, status: 'All' })
        .then(res => {
          if (res && res.data) {
            setLiveWOs(res.data);
          }
        })
        .catch(err => console.warn('Failed to refresh WO selector list:', err))
        .finally(() => setLoading(false));
    }
  }, []);

  const sourceWOs = liveWOs.length > 0 ? liveWOs : (workOrders || []);
  const activeWOs = sourceWOs.filter(wo => {
    const s = (wo.status || '').toLowerCase();
    return s !== 'completed' && s !== 'cancelled';
  });

  const filtered = activeWOs.filter(wo =>
    !searchQ ||
    (wo.id || '').toLowerCase().includes(searchQ.toLowerCase()) ||
    (wo.productName || wo.product || '').toLowerCase().includes(searchQ.toLowerCase())
  );

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }}>
      <div className="modal-panel" style={{ width: '680px', maxWidth: '95%' }}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', margin: 0 }}>Select Work Order for Maintenance</h3>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Choose an active Work Order to associate all PM Schedule logs</span>
          </div>
          {onClose && <button style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }} onClick={onClose}><X size={18} /></button>}
        </div>
        <div className="modal-content" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {/* Search */}
          <div style={{ marginBottom: '16px', position: 'relative' }}>
            <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center' }}><Search size={14} /></span>
            <input
              className="form-input"
              style={{ paddingLeft: '36px', height: '40px', width: '100%' }}
              placeholder="Search active Work Order ID or Item..."
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              autoFocus
            />
          </div>

          {/* Option to clear selection / show all */}
          <div
            onClick={() => onSelect(null)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              marginBottom: '14px',
              borderRadius: '8px',
              border: '1px dashed var(--accent)',
              backgroundColor: 'rgba(251, 191, 36, 0.06)',
              cursor: 'pointer',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(251, 191, 36, 0.14)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'rgba(251, 191, 36, 0.06)'}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Globe size={18} />
              <div>
                <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-heading)' }}>Show All Checklists (No Work Order Filter)</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Display all equipment forms across all production lines</div>
              </div>
            </div>
            <span style={{ fontSize: '11px', fontWeight: '700', color: 'var(--accent)' }}>View All ›</span>
          </div>

          {filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '8px' }}><ClipboardList size={36} /></div>
              <p>No active work orders found matching your search</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filtered.map(wo => {
                const statusColor = STATUS_COLOR[wo.status] || STATUS_COLOR.default;
                const lineName = wo.lineNo || wo.custom_production_line || wo.production_line || 'Filling Line 1';
                return (
                  <div
                    key={wo.id}
                    onClick={() => onSelect(wo)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '12px 16px',
                      border: '1px solid var(--border-color)',
                      borderLeft: `4px solid ${statusColor}`,
                      borderRadius: '8px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      backgroundColor: 'var(--card-bg)',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.backgroundColor = 'var(--bg-secondary)'; e.currentTarget.style.transform = 'translateX(2px)'; }}
                    onMouseLeave={e => { e.currentTarget.style.backgroundColor = 'var(--card-bg)'; e.currentTarget.style.transform = 'translateX(0)'; }}
                  >
                    {/* Status dot */}
                    <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: statusColor, flexShrink: 0 }} />
                    {/* Info */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-heading)' }}>{wo.id}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {wo.productName || wo.product || wo.item}
                      </div>
                    </div>
                    {/* Production Line Badge */}
                    <span style={{
                      fontSize: '10px',
                      fontWeight: '700',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      backgroundColor: 'rgba(59, 130, 246, 0.1)',
                      color: 'var(--primary, #2563eb)',
                      whiteSpace: 'nowrap'
                    }}>
                      Line: {lineName}
                    </span>
                    {/* Status badge */}
                    <span style={{
                      fontSize: '10px',
                      fontWeight: '700',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      backgroundColor: `${statusColor}20`,
                      color: statusColor,
                      whiteSpace: 'nowrap'
                    }}>
                      {wo.status}
                    </span>
                    {/* Qty */}
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      Qty: {wo.qty || wo.quantity || '—'}
                    </span>
                    <span style={{ color: 'var(--accent)', fontSize: '16px' }}>›</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


// ─── PM SCHEDULE REPORT VIEWER MODAL ───────────────────────────────────────────
export function MaintenanceReportViewerModal({ record, onClose }) {
  const [fullDoc, setFullDoc] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    async function loadFullDoc() {
      if (!record?.name && !record?.id) {
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        const docName = record.name || record.id;
        const doctype = record.doctype || 'Daily Preventative Maintenance Schedule';
        const res = await frappe.makeRequest('GET', doctype, docName);
        if (isMounted && res?.data) {
          setFullDoc(res.data);
        }
      } catch (err) {
        console.warn('Could not fetch full maintenance doc:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadFullDoc();
  }, [record?.name, record?.id]);

  const activeDoc = fullDoc || record || {};
  const tasks = activeDoc.maintenance_details || activeDoc.tasks || activeDoc.checklistItems || [];

  return (
    <div className="modal-backdrop" style={{ zIndex: 1100 }}>
      <div className="modal-panel print-report-container" style={{ width: '860px', maxWidth: '95%' }}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: '700', margin: 0, display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <Wrench size={16} />
              <span>Preventative Maintenance Record: {activeDoc.name || activeDoc.id}</span>
            </h3>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'block', marginTop: '2px' }}>
              Equipment: {activeDoc.equipment} • Area: {activeDoc.area || 'Plant'}
            </span>
          </div>
          <button className="no-print" style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center' }} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-content" style={{ maxHeight: '72vh', overflowY: 'auto', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Header Summary */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', padding: '12px', borderRadius: '6px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
            <div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>EQUIPMENT</span>
              <strong style={{ fontSize: '13px', color: 'var(--accent)' }}>{activeDoc.equipment}</strong>
            </div>
            <div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>WORK ORDER</span>
              <strong style={{ fontSize: '13px', color: activeDoc.work_order ? 'var(--primary)' : 'var(--text-muted)' }}>
                {activeDoc.work_order || activeDoc.workOrder || '—'}
              </strong>
            </div>
            <div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', textAlign: 'right' }}>LOGGED TIMESTAMP</span>
              <strong style={{ display: 'block', textAlign: 'right' }}>{String(activeDoc.creation || activeDoc.timestamp || '').split(' ')[0]}</strong>
            </div>
          </div>

          {/* 3-Stage Workflow Status & Audit Trail */}
          <StageAuditCard record={activeDoc} />

          {/* Checklist Tasks Table */}
          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px', backgroundColor: '#fff' }}>
            <h4 style={{ margin: '0 0 8px 0', fontSize: '13px', fontWeight: '700', color: 'var(--text-heading)' }}>
              Checklist Tasks & Completion Status
            </h4>
            {loading ? (
              <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Loader2 size={16} className="spin" /><span>Loading checklist details...</span></span>
              </div>
            ) : tasks.length === 0 ? (
              <div style={{ padding: '12px', textAlign: 'center', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                No checklist details recorded.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="custom-table" style={{ width: '100%', fontSize: '11px' }}>
                  <thead>
                    <tr style={{ backgroundColor: '#f1f5f9' }}>
                      <th style={{ padding: '6px', textAlign: 'center', width: '30px' }}>#</th>
                      <th style={{ padding: '6px', textAlign: 'left' }}>Task Description</th>
                      <th style={{ padding: '6px', textAlign: 'center', width: '80px' }}>Std (Mins)</th>
                      <th style={{ padding: '6px', textAlign: 'center', width: '80px' }}>Status</th>
                      <th style={{ padding: '6px', textAlign: 'left' }}>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tasks.map((t, idx) => {
                      const isPass = t.pass__fail === 'Pass' || t.completed === true;
                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <td style={{ padding: '6px', textAlign: 'center', fontWeight: '700', color: '#64748b' }}>{idx + 1}</td>
                          <td style={{ padding: '6px', fontWeight: '600' }}>{t.description || t.desc || '—'}</td>
                          <td style={{ padding: '6px', textAlign: 'center' }}>{t.standard_time_mins || t.std || 0}</td>
                          <td style={{ padding: '6px', textAlign: 'center' }}>
                            <span className={`badge ${isPass ? 'badge-completed' : 'badge-failed'}`} style={{ fontSize: '9px', padding: '2px 6px' }}>
                              {isPass ? 'Pass' : 'Fail'}
                            </span>
                          </td>
                          <td style={{ padding: '6px', color: 'var(--text-muted)' }}>{t.remarks || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Operational Incident Section (Read-Only) */}
          {(activeDoc.is_incident || activeDoc.linked_incident) && (
            <div style={{ marginTop: '4px' }}>
              <IncidentMarkerSection
                readOnly={true}
                isIncident={Boolean(activeDoc.is_incident || activeDoc.linked_incident)}
                severity={activeDoc.incident_severity || 'Medium'}
                note={activeDoc.incident_note || activeDoc.overall_remarks || ''}
                linkedIncident={activeDoc.linked_incident}
              />
            </div>
          )}

          {/* Overall Remarks */}
          {activeDoc.overall_remarks && (
            <div style={{ padding: '10px 14px', border: '1px solid var(--border-color)', borderRadius: '6px', backgroundColor: '#f9fafb' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginBottom: '2px', fontWeight: '600' }}>OVERALL REMARKS</span>
              <div style={{ fontSize: '12px' }}>{activeDoc.overall_remarks}</div>
            </div>
          )}
        </div>

        <div className="modal-footer no-print" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
          <button type="button" className="secondary-btn" onClick={() => window.print()}>Print Report</button>
          <button type="button" className="primary-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}


// ─── MAIN MAINTENANCE TAB ─────────────────────────────────────────────────────
export default function MaintenanceTab({
  maintenanceRecords,
  maintSearchQuery,
  setMaintSearchQuery,
  maintFilterEquipment,
  setMaintFilterEquipment,
  MAINTENANCE_TEMPLATES,
  filteredMaintRecords,
  activeMaintSubTab,
  setActiveMaintSubTab,
  maintViewMode,
  setMaintViewMode,
  getWeekNumber,
  setActiveMaintTemplate,
  setMaintWeekNo,
  setMaintFromDate,
  setMaintToDate,
  setMaintCheckgrid,
  setMaintRemarks,
  setMaintOperator,
  setMaintSupervisor,
  setMaintOperatorDisplay,
  setMaintSupervisorDisplay,
  setActiveMaintForm,
  maintPage,
  setMaintPage,
  setViewingRecord,
  workOrders,
  maintWorkOrder,
  setMaintWorkOrder,
  formPermissions = null
}) {
  // Global selected WO for this tab
  const [globalMaintWO, setGlobalMaintWO] = useState(null);
  const liveGlobalMaintWO = globalMaintWO ? (workOrders || []).find(w => w.id === globalMaintWO.id) || globalMaintWO : null;
  const currentMaintWO = liveGlobalMaintWO;
  const isWoCancelled = currentMaintWO?.status === 'Cancelled';
  const [showWOSelector, setShowWOSelector] = useState(true); // show on first entry
  const [dashStats, setDashStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [historyWOFilter, setHistoryWOFilter] = useState('all');
  const [historyFromDate, setHistoryFromDate] = useState('');
  const [historyToDate, setHistoryToDate] = useState('');
  const [visibleHistoryCount, setVisibleHistoryCount] = useState(25);
  const [historyServerLimit, setHistoryServerLimit] = useState(100);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [erpHistory, setErpHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [checklistSearch, setChecklistSearch] = useState('');
  const [viewingMaintRecord, setViewingMaintRecord] = useState(null);

  // Load dynamic stats when globalMaintWO changes
  useEffect(() => {
    const conn = frappe.getConnectionSettings();
    if (!conn.isLive) return;
    setStatsLoading(true);
    frappe.getMaintenanceDashboardStats(globalMaintWO ? globalMaintWO.id : null)
      .then(data => setDashStats(data))
      .finally(() => setStatsLoading(false));

    if (globalMaintWO && globalMaintWO.id) {
      setHistoryWOFilter(globalMaintWO.id);
    }
  }, [globalMaintWO]);

  // Load ERP history when historyWOFilter changes
  useEffect(() => {
    const conn = frappe.getConnectionSettings();
    if (!conn.isLive) return;
    setHistoryLoading(true);
    frappe.getMaintenanceLogHistory(historyWOFilter === 'all' ? null : historyWOFilter, historyServerLimit)
      .then(data => setErpHistory(data))
      .finally(() => setHistoryLoading(false));
  }, [historyWOFilter]);

  const handleSelectWO = (wo) => {
    setGlobalMaintWO(wo);
    if (setMaintWorkOrder) setMaintWorkOrder(wo ? wo.id : '');
    setShowWOSelector(false);
  };

  // Live stats values derived dynamically from live maintenanceRecords
  const matchesTplRecord = (r, tpl) => {
    if (!r || !tpl) return false;
    const recTplId = (r.templateId || '').toLowerCase().trim();
    const tplId = (tpl.id || '').toLowerCase().trim();
    const recEq = (r.equipment || r.name || '').toLowerCase().trim();
    const tplEq = (tpl.equipment || '').toLowerCase().trim();
    return (
      recTplId === tplId ||
      recEq === tplEq ||
      recTplId === tplEq ||
      (recEq && tplEq && (recEq.includes(tplEq) || tplEq.includes(recEq)))
    );
  };

  const LINE_1_EQUIPMENTS = [
    'air compressor',
    'boiler',
    'syrup and cip equipment',
    'glycol chilling plant & grasso refrigerator'
  ];

  const getTemplateLine = (t) => {
    if (t.filling_line_1 && t.filling_line_2) return 'Filling Line 1 & 2';
    if (t.filling_line_1) return 'Filling Line 1';
    if (t.filling_line_2) return 'Filling Line 2';
    if (t.production_line) return t.production_line;
    const eq = (t.equipment || t.name || '').toLowerCase().trim();
    const isLine1 = LINE_1_EQUIPMENTS.some(item => eq.includes(item) || item.includes(eq));
    return isLine1 ? 'Filling Line 1' : 'Filling Line 2';
  };

  // When no work order selected -> show all forms; when selected -> only those matching the WO filling line
  const activeTemplates = (MAINTENANCE_TEMPLATES || []).filter(t => {
    if (!globalMaintWO) return true;
    const rawWoLine = (globalMaintWO.lineNo || globalMaintWO.custom_production_line || globalMaintWO.production_line || '').toLowerCase().trim();
    if (!rawWoLine) return true;
    const isLine1 = rawWoLine.includes('line 1') || rawWoLine === 'filling line 1' || rawWoLine === '1';
    const isLine2 = rawWoLine.includes('line 2') || rawWoLine === 'filling line 2' || rawWoLine === '2';

    if (isLine1) {
      if (t.filling_line_1 === 1 || t.filling_line_1 === '1' || t.filling_line_1 === true) return true;
      if (t.filling_line_2 === 1 && !t.filling_line_1) return false;
      const eq = (t.equipment || t.name || '').toLowerCase().trim();
      return LINE_1_EQUIPMENTS.some(item => eq.includes(item) || item.includes(eq));
    }
    if (isLine2) {
      if (t.filling_line_2 === 1 || t.filling_line_2 === '1' || t.filling_line_2 === true) return true;
      if (t.filling_line_1 === 1 && !t.filling_line_2) return false;
      const eq = (t.equipment || t.name || '').toLowerCase().trim();
      const isLine1 = LINE_1_EQUIPMENTS.some(item => eq.includes(item) || item.includes(eq));
      return !isLine1;
    }
    const tplLine = getTemplateLine(t).toLowerCase().trim();
    return tplLine === rawWoLine || tplLine.includes(rawWoLine);
  });

  const activeWoRecords = globalMaintWO
    ? maintenanceRecords.filter(r => (r.workOrder && r.workOrder === globalMaintWO.id) || (r.work_order && r.work_order === globalMaintWO.id))
    : maintenanceRecords;

  const totalChecklists = activeWoRecords.length;

  const eqCount = activeTemplates.filter(tpl =>
    maintenanceRecords.some(r =>
      matchesTplRecord(r, tpl) && (
        !globalMaintWO ||
        (r.workOrder && r.workOrder === globalMaintWO.id) ||
        (r.work_order && r.work_order === globalMaintWO.id)
      )
    )
  ).length;

  const lastActivity = maintenanceRecords[0]
    ? (maintenanceRecords[0].timestamp || maintenanceRecords[0].creation || '').split(' ')[0]
    : (dashStats?.last_activity || 'No logs yet');

  // Filtered checklist templates for search
  const filteredTemplates = activeTemplates.filter(t => {
    if (!checklistSearch) return true;
    const q = checklistSearch.toLowerCase();
    return (t.equipment || '').toLowerCase().includes(q) || (t.area || '').toLowerCase().includes(q);
  });

  return (
    <div className="maintenance-tab-container">

      {/* WO Selector Popup */}
      {showWOSelector && (
        <WOSelectorPopup
          workOrders={workOrders || []}
          onSelect={handleSelectWO}
          onClose={() => setShowWOSelector(false)}
        />
      )}

      <div className="tab-title-desc">
        <h2>Preventive Maintenance Operations</h2>
        <p>Execute, log, and view status dashboards for Fiji Bottling Plant daily preventive maintenance schedules.</p>
      </div>

      {/* Global WO Banner */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '10px 16px',
        marginBottom: '20px',
        borderRadius: '8px',
        border: `1px solid ${isWoCancelled ? 'rgba(239, 68, 68, 0.3)' : 'var(--border-color)'}`,
        backgroundColor: isWoCancelled ? 'rgba(239, 68, 68, 0.08)' : currentMaintWO ? 'rgba(251, 191, 36, 0.05)' : 'var(--bg-secondary)',
        borderLeft: isWoCancelled ? '4px solid var(--danger)' : currentMaintWO ? '4px solid var(--accent)' : '4px solid var(--border-color)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <ClipboardList size={18} color={isWoCancelled ? 'var(--danger)' : undefined} />
          <div>
            {currentMaintWO ? (
              <>
                <div style={{ fontSize: '11px', color: isWoCancelled ? 'var(--danger)' : 'var(--text-muted)', marginBottom: '1px', fontWeight: isWoCancelled ? '700' : '400' }}>
                  {isWoCancelled ? '⚠️ Work Order Cancelled' : 'Current Selected Work Order'}
                </div>
                <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--text-heading)' }}>
                  {currentMaintWO.id}
                  <span style={{ fontWeight: '400', color: 'var(--text-muted)', marginLeft: '8px' }}>
                    — {currentMaintWO.productName || currentMaintWO.product || currentMaintWO.item}
                  </span>
                  <span style={{
                    display: 'inline-block',
                    marginLeft: '10px',
                    fontSize: '10px',
                    fontWeight: '700',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    backgroundColor: isWoCancelled ? 'rgba(239, 68, 68, 0.15)' : `${STATUS_COLOR[currentMaintWO.status] || '#6b7280'}20`,
                    color: isWoCancelled ? 'var(--danger)' : (STATUS_COLOR[currentMaintWO.status] || '#6b7280'),
                  }}>
                    {currentMaintWO.status}
                  </span>
                  <span style={{
                    display: 'inline-block',
                    marginLeft: '8px',
                    fontSize: '10px',
                    fontWeight: '700',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                    color: 'var(--primary, #2563eb)',
                    border: '1px solid rgba(59, 130, 246, 0.2)'
                  }}>
                    Line: {currentMaintWO.lineNo || currentMaintWO.custom_production_line || 'Filling Line'} ({activeTemplates.length} Checklists)
                  </span>
                </div>
                {isWoCancelled && (
                  <div style={{ fontSize: '12px', color: 'var(--danger)', marginTop: '4px', fontWeight: '500' }}>
                    This Work Order is Cancelled. Maintenance checklists, machine breakdown logs, and weight checks cannot be filled for this Work Order.
                  </div>
                )}
              </>
            ) : (
              <div>
                <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-heading)' }}>All Checklists View (No Work Order Selected)</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Showing all {MAINTENANCE_TEMPLATES.length} equipment checklist forms across Filling Line 1 & Line 2. Select a Work Order to filter by its specific line.</div>
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {currentMaintWO && (
            <button
              type="button"
              className="secondary-btn"
              style={{ padding: '6px 12px', fontSize: '12px', fontWeight: '600', color: 'var(--danger)', borderColor: 'rgba(239,68,68,0.3)' }}
              onClick={() => {
                setGlobalMaintWO(null);
                if (setMaintWorkOrder) setMaintWorkOrder('');
              }}
              title="Clear selected Work Order and show all 10 forms"
            >
              Show All Forms
            </button>
          )}
          <button
            type="button"
            className="secondary-btn"
            style={{ padding: '6px 14px', fontSize: '12px', fontWeight: '600' }}
            onClick={() => setShowWOSelector(true)}
          >
            {currentMaintWO ? '⟳ Change Work Order' : '+ Select Work Order'}
          </button>
        </div>
      </div>

      {/* Dashboard metrics widgets */}
      <div className="metrics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', marginBottom: '24px' }}>
        <div className="metric-card">
          <div className="metric-header">
            <span className="metric-title" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Total Logged Checklists</span>
            <span className="metric-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Wrench size={18} /></span>
          </div>
          <div className="metric-value" style={{ fontSize: '24px', fontWeight: '800', margin: '8px 0' }}>
            {totalChecklists}
          </div>
          <div className="metric-footer text-muted" style={{ fontSize: '11px' }}>
            {globalMaintWO ? `For ${globalMaintWO.id}` : 'Checklists completed'}
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-header">
            <span className="metric-title" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Equipment Monitored</span>
            <span className="metric-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Settings size={18} /></span>
          </div>
          <div className="metric-value" style={{ fontSize: '24px', fontWeight: '800', margin: '8px 0' }}>
            {`${eqCount} / ${activeTemplates.length}`}
          </div>
          <div className="metric-footer text-success" style={{ fontSize: '11px', color: (eqCount >= activeTemplates.length && activeTemplates.length > 0) ? 'var(--success)' : 'var(--warning)' }}>
            {(eqCount >= activeTemplates.length && activeTemplates.length > 0)
              ? '● All Operational'
              : `● ${Math.max(0, activeTemplates.length - eqCount)} Pending`}
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-header">
            <span className="metric-title" style={{ fontSize: '11px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Last Activity</span>
            <span className="metric-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Clock size={18} /></span>
          </div>
          <div className="metric-value" style={{ fontSize: '15px', fontWeight: '800', margin: '14px 0 13px 0', height: '24px', display: 'flex', alignItems: 'center' }}>
            {lastActivity}
          </div>
          <div className="metric-footer text-muted" style={{ fontSize: '11px' }}>Timestamp of last save</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div style={{ display: 'flex', gap: '12px', borderBottom: '1px solid var(--border-color)', marginBottom: '20px', paddingBottom: '2px' }}>
        {[
          { key: 'preventive', label: 'Daily Preventive Checklists' },
          { key: 'regular-breakdown', label: 'Regular Checks & Breakdowns' },
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            style={{
              padding: '8px 16px',
              fontSize: '13px',
              fontWeight: '700',
              background: 'none',
              border: 'none',
              borderBottom: activeMaintSubTab === tab.key ? '3px solid var(--accent)' : '3px solid transparent',
              color: activeMaintSubTab === tab.key ? 'var(--accent)' : 'var(--text-muted)',
              cursor: 'pointer',
              transition: 'color 0.15s ease',
            }}
            onClick={() => setActiveMaintSubTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeMaintSubTab === 'preventive' && (
        <>
          {/* Header + search + view toggle */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px', flexWrap: 'wrap' }}>
            <h3 style={{ fontSize: '16px', fontWeight: '600', margin: 0 }}>
              Available Daily Preventive Checklists
              {globalMaintWO && (
                <span style={{ fontSize: '12px', fontWeight: '400', color: 'var(--text-muted)', marginLeft: '8px' }}>
                  ({globalMaintWO.lineNo || globalMaintWO.custom_production_line || 'Selected Line'} • {filteredTemplates.length} Forms)
                </span>
              )}
            </h3>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center' }}>
                  <Search size={14} />
                </span>
                <input
                  className="form-input"
                  style={{ paddingLeft: '32px', height: '34px', width: '200px', fontSize: '12px' }}
                  placeholder="Search equipment..."
                  value={checklistSearch}
                  onChange={e => setChecklistSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={() => setMaintViewMode(prev => prev === 'grid' ? 'list' : 'grid')}
                className="secondary-btn"
                style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: '600', height: '34px' }}
              >
                {maintViewMode === 'grid' ? 'List View' : 'Grid View'}
              </button>
            </div>
          </div>

          {maintViewMode === 'grid' ? (
            // ── GRID VIEW ──────────────────────────────────────────────────────
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', marginBottom: '32px' }}>
              {filteredTemplates.map((tpl) => {
                const matchesTemplate = (r) => {
                  if (!r || !tpl) return false;
                  const recTplId = (r.templateId || '').toLowerCase().trim();
                  const tplId = (tpl.id || '').toLowerCase().trim();
                  const recEq = (r.equipment || r.name || '').toLowerCase().trim();
                  const tplEq = (tpl.equipment || '').toLowerCase().trim();
                  return (
                    recTplId === tplId ||
                    recEq === tplEq ||
                    recTplId === tplEq ||
                    (recEq && tplEq && (recEq.includes(tplEq) || tplEq.includes(recEq)))
                  );
                };

                const originalIdx = MAINTENANCE_TEMPLATES.findIndex(t => t.id === tpl.id || (t.equipment && tpl.equipment && t.equipment.toLowerCase() === tpl.equipment.toLowerCase()));
                const doneForWO = globalMaintWO && maintenanceRecords.some(r =>
                  matchesTemplate(r) && (
                    (r.workOrder && r.workOrder === globalMaintWO.id) ||
                    (r.work_order && r.work_order === globalMaintWO.id)
                  )
                );
                return (
                  <div
                    key={tpl.id}
                    className="inv-card"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      padding: '16px',
                      borderLeft: doneForWO ? '4px solid var(--success)' : '4px solid transparent',
                      transition: 'all 0.2s ease',
                      cursor: 'default',
                      opacity: doneForWO ? 0.75 : 1,
                      filter: doneForWO ? 'grayscale(0.15)' : 'none'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = ''; }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                        <div style={{
                          width: '10px', height: '10px', borderRadius: '50%', flexShrink: 0,
                          backgroundColor: doneForWO ? 'var(--success)' : 'var(--warning)'
                        }} />
                        <span className="badge" style={{ backgroundColor: 'rgba(251, 191, 36, 0.1)', color: 'var(--accent)', fontSize: '10px', fontWeight: 'bold', padding: '3px 7px', borderRadius: '4px' }}>
                          {tpl.area}
                        </span>
                        {doneForWO && <span style={{ fontSize: '10px', color: 'var(--success)', fontWeight: '700' }}>Completed</span>}
                      </div>
                      <h4 style={{ fontSize: '14px', fontWeight: '700', marginBottom: '4px', color: 'var(--text-heading)' }}>{tpl.equipment}</h4>
                      <p className="text-muted" style={{ fontSize: '11px', marginBottom: '12px' }}>
                        {tpl.tasks.length} check points • {(tpl.days || []).join(', ') || 'Daily'} sequence
                      </p>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
                      <span style={{ fontSize: '11px', fontWeight: '600', color: doneForWO ? 'var(--success)' : isWoCancelled ? 'var(--text-muted)' : 'var(--warning)' }}>
                        {doneForWO ? 'Submitted' : isWoCancelled ? 'Not Required (Cancelled)' : 'Pending'}
                      </span>
                      <button
                        type="button"
                        className="primary-btn"
                        disabled={doneForWO || isWoCancelled}
                        title={isWoCancelled ? 'Work Order is Cancelled. Checklists cannot be filled.' : undefined}
                        style={{
                          padding: '6px 12px',
                          fontSize: '12px',
                          opacity: (doneForWO || isWoCancelled) ? 0.6 : 1,
                          cursor: (doneForWO || isWoCancelled) ? 'not-allowed' : 'pointer',
                          backgroundColor: (doneForWO || isWoCancelled) ? 'var(--text-muted, #9ca3af)' : 'var(--primary)',
                          borderColor: (doneForWO || isWoCancelled) ? 'var(--text-muted, #9ca3af)' : 'var(--primary)'
                        }}
                        onClick={() => {
                          if (doneForWO || isWoCancelled) return;
                          const todayStr = new Date().toISOString().substring(0, 10);
                          const weekNo = getWeekNumber(new Date()).toString();
                          setActiveMaintTemplate(originalIdx);
                          setMaintWeekNo(weekNo);
                          setMaintFromDate(todayStr);
                          setMaintToDate(todayStr);
                          setMaintCheckgrid({});
                          setMaintRemarks({});
                          setMaintOperator('');
                          if (setMaintOperatorDisplay) setMaintOperatorDisplay('');
                          setMaintSupervisor('');
                          if (setMaintSupervisorDisplay) setMaintSupervisorDisplay('');
                          if (setMaintWorkOrder) setMaintWorkOrder(currentMaintWO ? currentMaintWO.id : '');
                        }}
                      >
                        {doneForWO ? 'Submitted' : isWoCancelled ? 'Cancelled' : 'Fill Checklist'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            // ── LIST VIEW ──────────────────────────────────────────────────────
            <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: '10px', marginBottom: '32px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-secondary)' }}>
                    <th style={{ padding: '10px 14px', textAlign: 'left', width: '16px' }}></th>
                    <th style={{ padding: '10px 14px', textAlign: 'left', minWidth: '220px' }}>Equipment</th>
                    <th style={{ padding: '10px 14px', textAlign: 'left', width: '140px' }}>Area</th>
                    <th style={{ padding: '10px 14px', textAlign: 'left' }}>Tasks</th>
                    <th style={{ padding: '10px 14px', textAlign: 'center', width: '160px' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTemplates.map(tpl => {
                    const matchesTemplate = (r) => {
                      if (!r || !tpl) return false;
                      const recTplId = (r.templateId || '').toLowerCase().trim();
                      const tplId = (tpl.id || '').toLowerCase().trim();
                      const recEq = (r.equipment || r.name || '').toLowerCase().trim();
                      const tplEq = (tpl.equipment || '').toLowerCase().trim();
                      return (
                        recTplId === tplId ||
                        recEq === tplEq ||
                        recTplId === tplEq ||
                        (recEq && tplEq && (recEq.includes(tplEq) || tplEq.includes(recEq)))
                      );
                    };

                    const originalIdx = MAINTENANCE_TEMPLATES.findIndex(t => t.id === tpl.id || (t.equipment && tpl.equipment && t.equipment.toLowerCase() === tpl.equipment.toLowerCase()));
                    const doneForWO = globalMaintWO && maintenanceRecords.some(r =>
                      matchesTemplate(r) && (
                        (r.workOrder && r.workOrder === globalMaintWO.id) ||
                        (r.work_order && r.work_order === globalMaintWO.id)
                      )
                    );
                    const dotColor = doneForWO ? 'var(--success)' : isWoCancelled ? 'var(--text-muted)' : 'var(--warning)';
                    return (
                      <tr
                        key={tpl.id}
                        style={{ borderBottom: '1px solid var(--border-color)', opacity: (doneForWO || isWoCancelled) ? 0.75 : 1, transition: 'background 0.15s ease' }}
                        onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg-secondary)'}
                        onMouseLeave={e => e.currentTarget.style.backgroundColor = ''}
                      >
                        <td style={{ padding: '10px 14px' }}>
                          <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: dotColor }} />
                        </td>
                        <td style={{ padding: '10px 14px', fontWeight: '700', color: 'var(--text-heading)' }}>
                          {tpl.equipment}
                          {doneForWO && (
                            <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--success)', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                              <Check size={11} />
                              <span>Submitted</span>
                            </span>
                          )}
                          {isWoCancelled && (
                            <span style={{ marginLeft: '8px', fontSize: '10px', color: 'var(--text-muted)', fontWeight: '600' }}>
                              (Cancelled)
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '10px 14px' }}>
                          <span style={{ backgroundColor: 'rgba(251, 191, 36, 0.1)', color: 'var(--accent)', fontSize: '10px', fontWeight: '700', padding: '3px 7px', borderRadius: '4px' }}>
                            {tpl.area}
                          </span>
                        </td>
                        <td style={{ padding: '10px 14px', color: 'var(--text-muted)' }}>
                          {tpl.tasks.length} check points • {(tpl.days || []).join(', ') || 'Daily'} sequence
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                          <button
                            type="button"
                            className="primary-btn"
                            disabled={doneForWO || isWoCancelled}
                            title={isWoCancelled ? 'Work Order is Cancelled. Checklists cannot be filled.' : undefined}
                            style={{
                              padding: '5px 12px',
                              fontSize: '11px',
                              opacity: (doneForWO || isWoCancelled) ? 0.6 : 1,
                              cursor: (doneForWO || isWoCancelled) ? 'not-allowed' : 'pointer',
                              backgroundColor: (doneForWO || isWoCancelled) ? 'var(--text-muted, #9ca3af)' : 'var(--primary)',
                              borderColor: (doneForWO || isWoCancelled) ? 'var(--text-muted, #9ca3af)' : 'var(--primary)'
                            }}
                            onClick={() => {
                              if (doneForWO || isWoCancelled) return;
                              const todayStr = new Date().toISOString().substring(0, 10);
                              const weekNo = getWeekNumber(new Date()).toString();
                              setActiveMaintTemplate(originalIdx);
                              setMaintWeekNo(weekNo);
                              setMaintFromDate(todayStr);
                              setMaintToDate(todayStr);
                              setMaintCheckgrid({});
                              setMaintRemarks({});
                              setMaintOperator('');
                              if (setMaintOperatorDisplay) setMaintOperatorDisplay('');
                              setMaintSupervisor('');
                              if (setMaintSupervisorDisplay) setMaintSupervisorDisplay('');
                              if (setMaintWorkOrder) setMaintWorkOrder(currentMaintWO ? currentMaintWO.id : '');
                            }}
                          >
                            {doneForWO ? 'Submitted' : isWoCancelled ? 'Cancelled' : 'Fill Checklist'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {activeMaintSubTab === 'regular-breakdown' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', marginBottom: '32px' }}>
          {isWoCancelled && (
            <div style={{
              gridColumn: '1 / -1',
              padding: '12px 16px',
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              borderRadius: '8px',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              color: 'var(--danger)',
              fontSize: '13px',
              fontWeight: '600',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <AlertTriangle size={16} />
              <span>Work Order {currentMaintWO.id} is Cancelled. Regular checks, breakdowns, and PM requests cannot be filled for this Work Order.</span>
            </div>
          )}

          {/* Machine Breakdown */}
          <div
            className="inv-card"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '16px', transition: 'all 0.2s ease', opacity: isWoCancelled ? 0.75 : 1 }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}
          >
            <div>
              <span className="badge" style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', color: 'var(--danger)', fontSize: '10px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '4px' }}>MAINTENANCE</span>
              <h4 style={{ fontSize: '14px', fontWeight: '700', marginTop: '12px', marginBottom: '4px', color: 'var(--text-heading)' }}>Machine Breakdown Log</h4>
              <p className="text-muted" style={{ fontSize: '11px', marginBottom: '12px' }}>Log requests, maintenance actions, and production handovers for machine breakdowns.</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button
                type="button"
                className="primary-btn"
                disabled={isWoCancelled}
                title={isWoCancelled ? 'Work Order is Cancelled. Breakdowns cannot be logged for cancelled work orders.' : undefined}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  backgroundColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--danger)',
                  borderColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--danger)',
                  opacity: isWoCancelled ? 0.6 : 1,
                  cursor: isWoCancelled ? 'not-allowed' : 'pointer'
                }}
                onClick={() => {
                  if (isWoCancelled) return;
                  setActiveMaintForm('breakdown');
                }}
              >
                {isWoCancelled ? 'Cancelled' : 'Log Breakdown'}
              </button>
            </div>
          </div>

          {/* Form 107: Hourly Weight Check */}
          <div
            className="inv-card"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '16px', transition: 'all 0.2s ease', opacity: isWoCancelled ? 0.75 : 1 }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}
          >
            <div>
              <span className="badge" style={{ backgroundColor: 'rgba(14, 165, 233, 0.1)', color: 'var(--accent)', fontSize: '10px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '4px' }}>QUALITY / WEIGHT</span>
              <h4 style={{ fontSize: '14px', fontWeight: '700', marginTop: '12px', marginBottom: '4px', color: 'var(--text-heading)' }}>Form 107: Hourly Weight Check</h4>
              <p className="text-muted" style={{ fontSize: '11px', marginBottom: '12px' }}>Log hourly container weight checks, scale readings, and net weight specifications.</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button
                type="button"
                className="primary-btn"
                disabled={isWoCancelled}
                title={isWoCancelled ? 'Work Order is Cancelled. Form 107 cannot be filled for cancelled work orders.' : undefined}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  opacity: isWoCancelled ? 0.6 : 1,
                  cursor: isWoCancelled ? 'not-allowed' : 'pointer',
                  backgroundColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--primary)',
                  borderColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--primary)'
                }}
                onClick={() => {
                  if (isWoCancelled) return;
                  setActiveMaintForm('form107');
                }}
              >
                {isWoCancelled ? 'Cancelled' : 'Fill Form 107'}
              </button>
            </div>
          </div>

          {/* Form 88: Weight Check */}
          <div
            className="inv-card"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '16px', transition: 'all 0.2s ease', opacity: isWoCancelled ? 0.75 : 1 }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}
          >
            <div>
              <span className="badge" style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', fontSize: '10px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '4px' }}>QUALITY / WEIGHT</span>
              <h4 style={{ fontSize: '14px', fontWeight: '700', marginTop: '12px', marginBottom: '4px', color: 'var(--text-heading)' }}>Form 88: Weight Check</h4>
              <p className="text-muted" style={{ fontSize: '11px', marginBottom: '12px' }}>Log finished product weight checks, slot samples, and verification logs.</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button
                type="button"
                className="primary-btn"
                disabled={isWoCancelled}
                title={isWoCancelled ? 'Work Order is Cancelled. Form 88 cannot be filled for cancelled work orders.' : undefined}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  backgroundColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--success)',
                  borderColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--success)',
                  opacity: isWoCancelled ? 0.6 : 1,
                  cursor: isWoCancelled ? 'not-allowed' : 'pointer'
                }}
                onClick={() => {
                  if (isWoCancelled) return;
                  setActiveMaintForm('form88-dynamic');
                }}
              >
                {isWoCancelled ? 'Cancelled' : 'Fill Form 88'}
              </button>
            </div>
          </div>

          {/* Form: Preventive Maintenance Request */}
          <div
            className="inv-card"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '16px', transition: 'all 0.2s ease', opacity: isWoCancelled ? 0.75 : 1 }}
            onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }}
            onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}
          >
            <div>
              <span className="badge" style={{ backgroundColor: 'rgba(245, 158, 11, 0.1)', color: 'var(--accent)', fontSize: '10px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '4px' }}>PREVENTIVE MAINTENANCE</span>
              <h4 style={{ fontSize: '14px', fontWeight: '700', marginTop: '12px', marginBottom: '4px', color: 'var(--text-heading)' }}>Preventive Maintenance Request</h4>
              <p className="text-muted" style={{ fontSize: '11px', marginBottom: '12px' }}>Submit and log preventive maintenance requests, equipment schedules, and technician tasks.</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button
                type="button"
                className="primary-btn"
                disabled={isWoCancelled}
                title={isWoCancelled ? 'Work Order is Cancelled. PM Requests cannot be filled for cancelled work orders.' : undefined}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  backgroundColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--accent)',
                  borderColor: isWoCancelled ? 'var(--text-muted, #9ca3af)' : 'var(--accent)',
                  opacity: isWoCancelled ? 0.6 : 1,
                  cursor: isWoCancelled ? 'not-allowed' : 'pointer'
                }}
                onClick={() => {
                  if (isWoCancelled) return;
                  setActiveMaintForm('pm-request');
                }}
              >
                {isWoCancelled ? 'Cancelled' : 'Request PM'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Checklist Log History ─────────────────────────────────────────── */}
      <div className="dashboard-card" style={{ padding: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: '600', margin: 0 }}>Checklist Log History</h3>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Work Order filter for history */}
            <select
              className="form-input"
              style={{ height: '34px', padding: '6px 10px', fontSize: '12px', minWidth: '200px' }}
              value={historyWOFilter}
              onChange={e => { setHistoryWOFilter(e.target.value); setMaintPage(1); }}
            >
              <option value="all">All Work Orders</option>
              {(workOrders || []).filter(wo => !['Cancelled'].includes(wo.status)).map(wo => (
                <option key={wo.id} value={wo.id}>{wo.id} — {wo.productName || wo.product || wo.item}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Search logs..."
              className="form-input"
              style={{ width: '180px', height: '34px', padding: '6px 12px', fontSize: '12px' }}
              value={maintSearchQuery}
              onChange={(e) => setMaintSearchQuery(e.target.value)}
            />
            <select
              className="form-input"
              style={{ width: '160px', height: '34px', padding: '6px 12px', fontSize: '12px' }}
              value={maintFilterEquipment}
              onChange={(e) => setMaintFilterEquipment(e.target.value)}
            >
              <option value="All">All Equipments</option>
              {Array.from(new Set(MAINTENANCE_TEMPLATES.map(t => t.equipment))).map(eq => (
                <option key={eq} value={eq}>{eq}</option>
              ))}
              <option value="Weight Check">Weight Check</option>
              <option value="Machine Breakdown">Machine Breakdown</option>
            </select>
            <input
              type="date"
              className="form-input"
              style={{ width: '130px', height: '34px', padding: '5px 8px', fontSize: '12px' }}
              value={historyFromDate}
              onChange={(e) => { setHistoryFromDate(e.target.value); setMaintPage(1); }}
              title="From Date"
            />
            <input
              type="date"
              className="form-input"
              style={{ width: '130px', height: '34px', padding: '5px 8px', fontSize: '12px' }}
              value={historyToDate}
              onChange={(e) => { setHistoryToDate(e.target.value); setMaintPage(1); }}
              title="To Date"
            />
            {(maintSearchQuery || maintFilterEquipment !== 'All' || historyWOFilter !== 'all' || historyFromDate || historyToDate) && (
              <button
                type="button"
                className="secondary-btn"
                style={{ height: '34px', padding: '0 10px', fontSize: '11px' }}
                onClick={() => {
                  setMaintSearchQuery('');
                  setMaintFilterEquipment('All');
                  setHistoryWOFilter('all');
                  setHistoryFromDate('');
                  setHistoryToDate('');
                  setMaintPage(1);
                }}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              className="secondary-btn"
              disabled={!erpHistory || erpHistory.length === 0}
              style={{ height: '34px', padding: '0 12px', fontSize: '11px', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={async () => {
                const fullData = await frappe.getMaintenanceLogHistory(historyWOFilter === 'all' ? null : historyWOFilter, 5000);
                const source = Array.isArray(fullData) && fullData.length > 0 ? fullData : (erpHistory || []);
                const exportRows = deduplicateRecords(source)
                  .filter(rec => {
                    if (maintSearchQuery) {
                      const q = maintSearchQuery.toLowerCase();
                      const hit = (rec.name || '').toLowerCase().includes(q) ||
                        (rec.equipment || '').toLowerCase().includes(q) ||
                        (rec.work_order || '').toLowerCase().includes(q);
                      if (!hit) return false;
                    }
                    if (maintFilterEquipment !== 'All' && rec.equipment !== maintFilterEquipment) return false;
                    const recDate = normalizeRecordDate(rec);
                    if (historyFromDate && (!recDate || recDate < historyFromDate)) return false;
                    if (historyToDate && (!recDate || recDate > historyToDate)) return false;
                    return true;
                  });
                const summary = buildFilterSummary({
                  search: maintSearchQuery,
                  formType: maintFilterEquipment,
                  workOrder: historyWOFilter === 'all' ? 'All' : historyWOFilter,
                  fromDate: historyFromDate,
                  toDate: historyToDate
                });
                exportLogsToCsv(
                  exportRows,
                  'maintenance_logs',
                  [
                    { label: 'Record ID', getValue: r => r.name || r.id || '' },
                    { label: 'Equipment', key: 'equipment' },
                    { label: 'Area', key: 'area' },
                    { label: 'Work Order', key: 'work_order' },
                    { label: 'Operator', key: 'operator' },
                    { label: 'Supervisor', key: 'supervisor' },
                    { label: 'Workflow Status', getValue: r => r.workflow_state || r.status || '' },
                    { label: 'Date', getValue: r => String(r.date || r.creation || '').split('.')[0] }
                  ],
                  summary
                );
              }}
            >
              <Download size={13} />
              <span>Export Report</span>
            </button>
          </div>
        </div>

        {/* ERP Log History Table */}
        {erpHistory !== null ? (
          historyLoading ? (
            <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>Loading history…</div>
          ) : erpHistory.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '8px' }}><FolderOpen size={36} /></div>
              <p>No checklist records found{historyWOFilter !== 'all' ? ` for ${historyWOFilter}` : ''}.</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="custom-table" style={{ width: '100%', fontSize: '12px' }}>
                <thead>
                  <tr>
                    <th>Record ID</th>
                    <th>Equipment</th>
                    <th>Area</th>
                    <th>Work Order</th>
                    <th>Operator</th>
                    <th>Supervisor</th>
                    <th>Workflow Status</th>
                    <th>Date</th>
                    <th style={{ textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {deduplicateRecords(erpHistory)
                    .filter(rec => {
                      if (!maintSearchQuery) return true;
                      const q = maintSearchQuery.toLowerCase();
                      return (rec.name || '').toLowerCase().includes(q) ||
                        (rec.equipment || '').toLowerCase().includes(q) ||
                        (rec.work_order || '').toLowerCase().includes(q);
                    })
                    .filter(rec => maintFilterEquipment === 'All' || rec.equipment === maintFilterEquipment)
                    .filter(rec => {
                      const recDate = normalizeRecordDate(rec);
                      if (historyFromDate && (!recDate || recDate < historyFromDate)) return false;
                      if (historyToDate && (!recDate || recDate > historyToDate)) return false;
                      return true;
                    })
                    .slice(0, visibleHistoryCount)
                    .map(rec => (
                      <tr
                        key={rec.name}
                        style={{ borderBottom: '1px solid var(--border-color)', transition: 'background 0.15s' }}
                        onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg-secondary)'}
                        onMouseLeave={e => e.currentTarget.style.backgroundColor = ''}
                      >
                        <td style={{ fontWeight: '700', color: 'var(--accent)' }}>{rec.name}</td>
                        <td style={{ fontWeight: '600' }}>
                          <span>{rec.equipment}</span>
                          {(rec.linked_incident || rec.is_incident) && (
                            <span
                              style={{
                                marginLeft: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '10px',
                                fontWeight: 700,
                                backgroundColor: '#fef3c7',
                                color: '#b45309',
                                border: '1px solid #fde68a',
                                padding: '1px 6px',
                                borderRadius: '10px'
                              }}
                              title={`Linked Plant Incident: ${rec.linked_incident || 'Flagged'}`}
                            >
                              <AlertTriangle size={10} />
                              {rec.linked_incident || 'Incident'}
                            </span>
                          )}
                        </td>
                        <td>{rec.area}</td>
                        <td>
                          {rec.work_order ? (
                            <span style={{ fontSize: '11px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(251,191,36,0.1)', color: 'var(--accent)' }}>
                              {rec.work_order}
                            </span>
                          ) : <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>—</span>}
                        </td>
                        <td style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><User size={13} style={{ color: 'var(--text-muted)' }} /><span>{rec.sign_of_the_operator || '—'}</span></td>
                        <td style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><User size={13} style={{ color: 'var(--text-muted)' }} /><span>{rec.sign_of_supervisor || '—'}</span></td>
                        <td>
                          <StageStatusBadge record={rec} />
                        </td>
                        <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{String(rec.creation).split(' ')[0]}</td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                            onClick={() => setViewingMaintRecord(rec)}
                          >
                            View Report
                          </button>
                        </td>
                      </tr>
                    ))
                  }
                </tbody>
              </table>
              {/* Load More (25 per batch) */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', flexWrap: 'wrap', gap: '10px' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Showing {Math.min(visibleHistoryCount, (erpHistory || []).length)} of {(erpHistory || []).length} loaded records
                </span>
                {(visibleHistoryCount < (erpHistory || []).length || (erpHistory || []).length >= historyServerLimit) && (
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={loadingMoreHistory}
                    onClick={async () => {
                      const nextVis = visibleHistoryCount + 25;
                      setVisibleHistoryCount(nextVis);
                      if (nextVis > historyServerLimit) {
                        const nextLim = historyServerLimit + 100;
                        setLoadingMoreHistory(true);
                        try {
                          const data = await frappe.getMaintenanceLogHistory(historyWOFilter === 'all' ? null : historyWOFilter, nextLim);
                          if (Array.isArray(data)) setErpHistory(data);
                          setHistoryServerLimit(nextLim);
                        } finally {
                          setLoadingMoreHistory(false);
                        }
                      }
                    }}
                  >
                    {loadingMoreHistory ? 'Loading...' : 'Load More (+25)'}
                  </button>
                )}
              </div>
            </div>
          )
        ) : (
          /* Fall back to local records when not connected to ERPNext */
          filteredMaintRecords.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', padding: '24px 0' }}>No matching maintenance records found.</p>
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table className="custom-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Log ID</th><th>Equipment</th><th>Area</th><th>Week No</th>
                      <th>Operator</th><th>Supervisor</th><th>Workflow Status</th><th>Completion</th><th>Timestamp</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMaintRecords.slice((maintPage - 1) * 20, maintPage * 20).map((rec) => (
                      <tr
                        key={rec.id}
                        style={{ borderBottom: '1px solid var(--border-color)', transition: 'background 0.15s' }}
                        onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg-secondary)'}
                        onMouseLeave={e => e.currentTarget.style.backgroundColor = ''}
                      >
                        <td style={{ fontWeight: '600' }}>{rec.id}</td>
                        <td style={{ fontWeight: '600' }}>
                          <span>{rec.equipment}</span>
                          {(rec.linked_incident || rec.is_incident) && (
                            <span
                              style={{
                                marginLeft: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '10px',
                                fontWeight: 700,
                                backgroundColor: '#fef3c7',
                                color: '#b45309',
                                border: '1px solid #fde68a',
                                padding: '1px 6px',
                                borderRadius: '10px'
                              }}
                              title={`Linked Plant Incident: ${rec.linked_incident || 'Flagged'}`}
                            >
                              <AlertTriangle size={10} />
                              {rec.linked_incident || 'Incident'}
                            </span>
                          )}
                        </td>
                        <td>{rec.area}</td>
                        <td style={{ fontWeight: '600' }}>{rec.weekNo ? `Wk ${rec.weekNo}` : 'N/A'}</td>
                        <td style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><User size={13} style={{ color: 'var(--text-muted)' }} /><span>{rec.operator || 'Not Signed'}</span></td>
                        <td style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><User size={13} style={{ color: 'var(--text-muted)' }} /><span>{rec.supervisor || 'Not Signed'}</span></td>
                        <td>
                          <StageStatusBadge record={rec} />
                        </td>
                        <td>
                          <span className="badge badge-completed" style={{ fontSize: '11px', padding: '4px 8px', borderRadius: '4px' }}>
                            {rec.totalChecked} / {rec.maxPossible} ({Math.round((rec.totalChecked / (rec.maxPossible || 1)) * 100)}%)
                          </span>
                        </td>
                        <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{rec.timestamp}</td>
                        <td>
                          <button type="button" className="secondary-btn" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => setViewingMaintRecord(rec)}>View Report</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px', marginTop: '16px' }}>
                <button type="button" className="secondary-btn" disabled={maintPage === 1} onClick={() => setMaintPage(p => Math.max(1, p - 1))}>Previous</button>
                <span style={{ fontSize: '13px', fontWeight: '600' }}>Page {maintPage} of {Math.max(1, Math.ceil(filteredMaintRecords.length / 20))}</span>
                <button type="button" className="secondary-btn" disabled={maintPage >= Math.ceil(filteredMaintRecords.length / 20)} onClick={() => setMaintPage(p => p + 1)}>Next</button>
              </div>
            </>
          )
        )}
      </div>

      {/* Maintenance Report Viewer Modal with 3-Stage Workflow Audit Trail */}
      {viewingMaintRecord && (
        <MaintenanceReportViewerModal
          record={viewingMaintRecord}
          onClose={() => setViewingMaintRecord(null)}
        />
      )}
    </div>
  );
}