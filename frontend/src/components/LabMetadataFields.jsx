import { useEffect, useId, useRef, useState } from 'react';
import { ChevronUp, Pencil, Trash2 } from 'lucide-react';
import {
  isLabValueField,
  getLabFieldDefault,
  getLabTableFields,
  WIDE_CHILD_FIELDTYPES,
  getChildSummaryFields,
  formatChildCellSummary
} from './labFieldMetadata';
import LabSignatureField from './LabSignatureField';
import IncidentMarkerSection from './IncidentMarkerSection';

const flag = value => value === true || value === 1 || value === '1';

const selectOptions = options => (Array.isArray(options) ? options : String(options || '').split(/\r?\n/))
  .map(option => typeof option === 'object' && option !== null ? { value: option.value ?? option.label, label: option.label ?? option.value } : { value: String(option).trim(), label: String(option).trim() })
  .filter(option => option.value !== undefined && option.value !== '');

function LabLinkControl({ field, value, onChange, doc, parentDoc, linkOptionsMap, employeeList, loadLinkOptions, id, disabled, required }) {
  const rawTarget = field.fieldtype === 'Dynamic Link' ? (doc?.[field.options] ?? parentDoc?.[field.options]) : field.options;
  const target = typeof rawTarget === 'string' ? rawTarget.trim() : '';
  const previousTarget = useRef(target);
  useEffect(() => {
    if (previousTarget.current !== target) {
      previousTarget.current = target;
      if (value) onChange('');
    }
  }, [target, value, onChange]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!target || !loadLinkOptions || disabled) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const records = await loadLinkOptions(target, '');
        if (!cancelled) { setResult({ target, records: records || [] }); setError(''); }
      } catch {
        if (!cancelled) setError('Unable to load options. Please reopen the form to retry.');
      }
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [target, loadLinkOptions, disabled]);
  const records = [...(linkOptionsMap?.[target] || []), ...(result?.target === target ? result.records : [])];
  const options = new Map();
  for (const record of records) {
    const name = typeof record === 'string' ? record : record?.name;
    if (!name) continue;
    if (target === 'Employee' && typeof record === 'object' && record?.status && record.status !== 'Active') continue;
    const label = typeof record === 'string'
      ? name
      : target === 'Employee'
        ? `${record.employee_name || record.title || name} (${name})`
        : (record.employee_name || record.title || name);
    options.set(name, label);
  }
  if (target === 'Employee') {
    for (const employee of employeeList || []) {
      if (employee.status && employee.status !== 'Active') continue;
      if (employee.name) options.set(employee.name, `${employee.employee_name || employee.name} (${employee.name})`);
    }
  }
  if (value && !options.has(value)) options.set(value, value);
  return <div>
    <select id={id} className="form-input" aria-label={field.label || field.fieldname} value={value ?? ''} required={required} disabled={disabled || !target} onChange={event => onChange(event.target.value)}>
      <option value="">-- Select {field.label || target || 'record'} --</option>
      {[...options].map(([name, label]) => <option key={name} value={name}>{label}</option>)}
    </select>
    {error && <small role="status">{error}</small>}
  </div>;
}

export function LabFieldControl({ field, value, onChange, doc = {}, parentDoc = {}, linkOptionsMap = {}, employeeList = [], loadLinkOptions, disabled = false }) {
  const id = useId();
  const readOnly = disabled || flag(field.read_only);
  const required = flag(field.reqd) && !readOnly;
  useEffect(() => {
    if (value === undefined && field.default !== undefined && field.default !== null && field.default !== '') {
      // Keep the displayed default and submitted state in agreement.
      onChange(getLabFieldDefault(field));
    }
  }, [value, field, onChange]);
  if (!isLabValueField(field)) return null;
  const type = field.fieldtype;
  const props = { id, className: 'form-input', 'aria-label': field.label || field.fieldname, disabled: readOnly, required, value: value ?? '', onChange: event => onChange(event.target.value) };
  if (type === 'Link' || type === 'Dynamic Link') return <LabLinkControl {...{ field, value, onChange, doc, parentDoc, linkOptionsMap, employeeList, loadLinkOptions, id, required }} disabled={readOnly} />;
  if (type === 'Select') return <select {...props}><option value="">-- Select {field.label || 'option'} --</option>{selectOptions(field.options).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  if (type === 'Check') return <input {...props} type="checkbox" value="1" checked={flag(value)} onChange={event => onChange(event.target.checked ? 1 : 0)} />;
  if (['Text', 'Small Text', 'Long Text', 'Text Editor', 'Markdown Editor', 'Code', 'JSON'].includes(type)) return <textarea {...props} rows={type === 'Small Text' ? 2 : 4} style={{ resize: 'vertical' }} />;
  if (['Int', 'Float', 'Currency', 'Percent', 'Duration', 'Rating'].includes(type)) return <input {...props} type="number" step={type === 'Int' ? '1' : 'any'} />;
  if (type === 'Date') return <input {...props} type="date" />;
  if (type === 'Time') return <input {...props} type="time" step="1" />;
  if (type === 'Datetime' || type === 'Date Time') return <input {...props} type="datetime-local" value={String(value ?? '').replace(' ', 'T')} step="1" />;
  if (type === 'Signature') return <LabSignatureField {...{ value, onChange, required, id }} disabled={readOnly} label={field.label || 'Signature'} />;
  if (type === 'Heading') return <h4>{field.label}</h4>;
  if (type === 'HTML') return <div style={{ whiteSpace: 'pre-wrap' }}>{field.options || value}</div>;
  if (type === 'Image') return value ? <img src={value} alt={field.label || ''} style={{ maxWidth: '100%' }} /> : null;
  return <input {...props} type={type === 'Password' ? 'password' : type === 'Color' ? 'color' : field.options === 'Email' ? 'email' : field.options === 'URL' ? 'url' : 'text'} />;
}

export function evalDependsOn(dependsOn, doc) {
  if (!dependsOn) return true;
  if (typeof dependsOn === 'string' && dependsOn.startsWith('eval:')) {
    try {
      const code = dependsOn.slice(5);
      const fn = new Function('doc', `return Boolean(${code});`);
      return fn(doc || {});
    } catch {
      return true;
    }
  }
  return Boolean(doc?.[dependsOn]);
}

export function isCreateOmittedField(field) {
  if (!field) return false;
  if (field.fieldtype === 'Signature') return true;
  const name = (field.fieldname || '').toLowerCase();
  const label = (field.label || '').toLowerCase();
  if ([
    'signature', 'operator_signature', 'analyst_signature', 'supervisor_signature',
    'sign', 'signed', 'sign_of_supervisor', 'sign_of_the_operator',
    'verified_by', 'verified_by_supervisor', 'verifyed_by',
    'approved_by', 'approved_by_manager', 'supervisor_name',
    'approval_date', 'approval_time', 'verified_date', 'verified_time',
    'approval_notes', 'rejection_reason', 'linked_incident'
  ].includes(name)) return true;
  if (label.includes('signature') || label.includes('sign of supervisor') || label.includes('sign. of supervisor') || label.includes('sign. of the supervisor') || label.includes('verified by (supervisor)')) return true;
  return false;
}

const INCIDENT_FIELDNAMES = new Set(['is_incident', 'incident_severity', 'incident_note', 'linked_incident']);

export function ensureIncidentFields(fields = []) {
  if (!fields || !Array.isArray(fields) || fields.length === 0) return [];

  // Remove existing incident fields from wherever they are positioned so we can cleanly place them in an incident section
  const regularFields = fields.filter(f => !INCIDENT_FIELDNAMES.has(f.fieldname) && f.fieldname !== 'incident_section');

  return [
    ...regularFields,
    {
      idx: regularFields.length + 1,
      fieldname: 'incident_section',
      label: 'Operational Incident & Deviation',
      fieldtype: 'Section Break'
    },
    {
      idx: regularFields.length + 2,
      fieldname: 'is_incident',
      label: 'Flag as Operational Incident / Deviation',
      fieldtype: 'Check',
      default: 0
    },
    {
      idx: regularFields.length + 3,
      fieldname: 'incident_severity',
      label: 'Incident Severity',
      fieldtype: 'Select',
      options: 'Critical\nHigh\nMedium\nLow',
      default: 'Medium',
      depends_on: 'eval:doc.is_incident == 1'
    },
    {
      idx: regularFields.length + 4,
      fieldname: 'incident_note',
      label: 'Incident / Deviation Note',
      fieldtype: 'Small Text',
      depends_on: 'eval:doc.is_incident == 1'
    }
  ];
}

export function LabMetadataFields({ fields = [], formData = {}, parentDoc = null, onChange, renderTable, linkOptionsMap, employeeList, loadLinkOptions, isCreateMode = false }) {
  const effectiveFields = isCreateMode ? ensureIncidentFields(fields) : fields;
  const sections = [];
  let section;
  let column;
  let hiddenTab = false;
  const startSection = field => {
    section = { field, columns: [[]], hidden: hiddenTab || flag(field?.hidden) };
    column = section.columns[0];
    sections.push(section);
  };
  startSection(null);
  for (const field of effectiveFields) {
    if (isCreateMode && isCreateOmittedField(field)) continue;
    if (field.fieldtype === 'Tab Break') { hiddenTab = flag(field.hidden); startSection(field); }
    else if (field.fieldtype === 'Section Break' || field.fieldtype === 'Fold') startSection(field);
    else if (field.fieldtype === 'Column Break') { column = []; section.columns.push(column); }
    else if (isLabValueField(field)) column.push(field);
  }
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
    {sections.filter(section => !section.hidden && (
      section.field?.fieldtype === 'Tab Break' ||
      section.field?.fieldname === 'incident_section' ||
      (section.field?.label || '').toLowerCase().includes('incident') ||
      section.columns.some(column => column.length)
    )).map((section, index) => {
      const isIncidentSec = section.field?.fieldname === 'incident_section' || (section.field?.label || '').toLowerCase().includes('incident');
      const isIncidentActive = Boolean(formData.is_incident);

      if (isIncidentSec) {
        return (
          <div key={section.field?.fieldname || index} style={{ width: '100%', boxSizing: 'border-box' }}>
            <IncidentMarkerSection
              isIncident={isIncidentActive}
              severity={formData.incident_severity || 'Medium'}
              note={formData.incident_note || ''}
              linkedIncident={formData.linked_incident || ''}
              onChange={(field, val) => {
                onChange(field, val);
              }}
            />
          </div>
        );
      }

      return (
        <section
          key={section.field?.fieldname || index}
          style={{
            border: '1px solid var(--border-color)',
            borderRadius: 8,
            padding: 14,
            transition: 'all 0.2s ease'
          }}
        >
          {section.field?.label && (
            <h4 style={{
              color: 'var(--accent)',
              margin: '0 0 12px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              {section.field.label}
            </h4>
          )}
          {section.field?.description && <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 10px' }}>{section.field.description}</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 14 }}>
            {section.columns.map((column, columnIndex) => (
              <div
                className="lab-field-column"
                key={columnIndex}
                style={{
                  minWidth: 0,
                  display: 'grid',
                  alignContent: 'start',
                  gridTemplateColumns: section.columns.length === 1 ? 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' : '1fr',
                  gap: 14
                }}
              >
                {column
                  .filter(field => !field.depends_on || evalDependsOn(field.depends_on, formData))
                  .map(field => ['Table', 'Table MultiSelect'].includes(field.fieldtype) ? (
                    <div key={field.fieldname} style={{ gridColumn: '1 / -1', minWidth: 0 }}>
                      {renderTable(field)}
                    </div>
                  ) : (
                    <div
                      key={field.fieldname}
                      style={{
                        minWidth: 0,
                        gridColumn: ['Text', 'Small Text', 'Long Text', 'Text Editor', 'Markdown Editor', 'Code', 'JSON', 'HTML', 'Signature'].includes(field.fieldtype) ? '1 / -1' : undefined
                      }}
                    >
                      {!['HTML', 'Heading', 'Check'].includes(field.fieldtype) && (
                        <label style={{ display: 'block', fontWeight: 600, marginBottom: 4 }}>
                          {field.label || field.fieldname}{flag(field.reqd) && ' *'}
                        </label>
                      )}
                      {field.fieldtype === 'Check' ? (
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 600, color: 'var(--text-main, #374151)' }}>
                          <LabFieldControl
                            {...{ field, linkOptionsMap, employeeList, loadLinkOptions }}
                            doc={formData}
                            parentDoc={parentDoc || formData}
                            value={formData[field.fieldname]}
                            onChange={value => onChange(field.fieldname, value)}
                          />
                          <span>{field.label || field.fieldname}{flag(field.reqd) && ' *'}</span>
                        </label>
                      ) : (
                        <LabFieldControl
                          {...{ field, linkOptionsMap, employeeList, loadLinkOptions }}
                          doc={formData}
                          parentDoc={parentDoc || formData}
                          value={formData[field.fieldname]}
                          onChange={value => onChange(field.fieldname, value)}
                        />
                      )}
                      {field.description && <small style={{ color: 'var(--text-muted)' }}>{field.description}</small>}
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </section>
      );
    })}
  </div>;
}

// Child-table section breaks become grouped column headings, never editable cells.
export function LabTableSections({ fields, visibleFields, leadingColumns = 0 }) {
  const visible = new Set(visibleFields.map(field => field.fieldname));
  const groups = [];
  let group = { label: '', count: 0 };
  groups.push(group);
  for (const field of fields) {
    if (['Section Break', 'Tab Break', 'Fold'].includes(field.fieldtype)) {
      group = { label: field.label || '', count: 0 };
      groups.push(group);
    } else if (visible.has(field.fieldname)) group.count++;
  }
  if (!groups.some(group => group.label && group.count)) return null;
  return <tr>
    {leadingColumns > 0 && <th colSpan={leadingColumns} />}
    {groups.filter(group => group.count).map((group, index) => <th key={index} colSpan={group.count} scope="colgroup" style={{ textAlign: 'left', color: 'var(--accent)' }}>{group.label}</th>)}
    <th />
  </tr>;
}

/**
 * Frappe-style child table: shows a compact summary grid that fits without horizontal scrolling,
 * and opens an inline responsive form (via LabMetadataFields) to edit all fields of a row.
 */
export function LabChildTable({
  tableField,
  childFields = [],
  rows = [],
  parentDoc = {},
  onAddRow,
  onRemoveRow,
  onRowChange,
  linkOptionsMap = {},
  employeeList = [],
  loadLinkOptions,
  allowAdd = true,
  allowRemove = true,
  emptyMessage = 'No rows added yet. Click "+ Add Row" to add entries.'
}) {
  const visibleFields = getLabTableFields(childFields);
  const isReadOnly = flag(tableField?.read_only);
  const hasSectionHeadings = childFields.some(f => ['Section Break', 'Tab Break', 'Fold'].includes(f.fieldtype) && f.label);
  const hasDependsOn = visibleFields.some(f => Boolean(f.depends_on));
  const useInlineGrid = visibleFields.length > 0
    && visibleFields.length <= 3
    && !visibleFields.some(f => WIDE_CHILD_FIELDTYPES.has(f.fieldtype))
    && !hasSectionHeadings
    && !hasDependsOn;

  // null means "not yet manually toggled", so row 0 starts expanded once rows exist.
  const [expandedRows, setExpandedRows] = useState(null);
  const resolvedExpanded = expandedRows ?? (rows.length > 0 ? { 0: true } : {});

  const summaryFields = getChildSummaryFields(visibleFields, 4);
  const effectiveChildFields = isReadOnly
    ? childFields.map(cf => ({ ...cf, read_only: 1 }))
    : childFields;
  const allExpanded = rows.length > 0 && rows.every((_, idx) => Boolean(resolvedExpanded[idx]));

  const toggleRow = rIdx => setExpandedRows({ ...resolvedExpanded, [rIdx]: !resolvedExpanded[rIdx] });

  const handleAdd = () => {
    const newIndex = rows.length;
    onAddRow();
    setExpandedRows({ ...resolvedExpanded, [newIndex]: true });
  };

  const handleRemove = (rIdx, event) => {
    event?.stopPropagation();
    const next = {};
    Object.entries(resolvedExpanded).forEach(([key, isOpen]) => {
      const idx = Number(key);
      if (!isOpen || idx === rIdx) return;
      next[idx > rIdx ? idx - 1 : idx] = true;
    });
    setExpandedRows(next);
    onRemoveRow(rIdx);
  };

  const handleToggleAll = () => {
    if (allExpanded) {
      setExpandedRows({});
      return;
    }
    const next = {};
    rows.forEach((_, idx) => { next[idx] = true; });
    setExpandedRows(next);
  };

  const stepToRow = (fromIdx, toIdx) => {
    setExpandedRows({ ...resolvedExpanded, [fromIdx]: false, [toIdx]: true });
  };

  return (
    <div key={tableField?.fieldname} style={{ border: '1px solid var(--border-color)', padding: '14px', borderRadius: '8px', backgroundColor: '#ffffff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <h4 style={{ color: 'var(--accent)', margin: 0, fontSize: '13px' }}>
            {tableField?.label || tableField?.fieldname}
          </h4>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)', backgroundColor: '#f1f5f9', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
            {rows.length} {rows.length === 1 ? 'row' : 'rows'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {!useInlineGrid && rows.length > 0 && (
            <button
              type="button"
              className="secondary-btn"
              style={{ fontSize: '11px', padding: '4px 10px' }}
              onClick={handleToggleAll}
            >
              {allExpanded ? 'Collapse All' : 'Expand All'}
            </button>
          )}
          {allowAdd && (
            <button
              type="button"
              className="secondary-btn"
              style={{ fontSize: '11px', padding: '4px 10px' }}
              onClick={handleAdd}
              disabled={isReadOnly}
            >
              + Add Row
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '11px', padding: '14px', border: '1px dashed var(--border-color)', borderRadius: '6px' }}>
          {emptyMessage}
        </div>
      ) : useInlineGrid ? (
        <div style={{ border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: allowRemove
                ? `36px repeat(${visibleFields.length}, minmax(0, 1fr)) 44px`
                : `36px repeat(${visibleFields.length}, minmax(0, 1fr))`,
              gap: '8px',
              alignItems: 'center',
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid var(--border-color)',
              padding: '8px 10px',
              fontSize: '11px',
              fontWeight: 700,
              color: '#475569'
            }}
          >
            <div style={{ textAlign: 'center' }}>#</div>
            {visibleFields.map(cf => (
              <div key={cf.fieldname} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {cf.label || cf.fieldname}{flag(cf.reqd) && ' *'}
              </div>
            ))}
            {allowRemove && <div style={{ textAlign: 'center' }}>Action</div>}
          </div>
          {rows.map((row, rIdx) => (
            <div
              key={rIdx}
              style={{
                display: 'grid',
                gridTemplateColumns: allowRemove
                  ? `36px repeat(${visibleFields.length}, minmax(0, 1fr)) 44px`
                  : `36px repeat(${visibleFields.length}, minmax(0, 1fr))`,
                gap: '8px',
                alignItems: 'center',
                padding: '8px 10px',
                borderBottom: rIdx < rows.length - 1 ? '1px solid var(--border-color)' : 'none'
              }}
            >
              <div style={{ textAlign: 'center', fontWeight: 700, color: '#64748b' }}>{rIdx + 1}</div>
              {visibleFields.map(cf => (
                <div key={cf.fieldname} className="lab-field-column" style={{ minWidth: 0 }}>
                  <LabFieldControl
                    field={{ ...cf, read_only: isReadOnly ? 1 : cf.read_only }}
                    value={row[cf.fieldname]}
                    doc={row}
                    parentDoc={parentDoc}
                    onChange={value => onRowChange(rIdx, cf.fieldname, value)}
                    linkOptionsMap={linkOptionsMap}
                    employeeList={employeeList}
                    loadLinkOptions={loadLinkOptions}
                  />
                </div>
              ))}
              {allowRemove && (
                <div style={{ textAlign: 'center' }}>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', cursor: isReadOnly ? 'not-allowed' : 'pointer', color: 'var(--danger)' }}
                    onClick={e => handleRemove(rIdx, e)}
                    title="Remove row"
                    disabled={isReadOnly}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ border: '1px solid var(--border-color)', borderRadius: '6px', overflow: 'hidden' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `36px repeat(${Math.max(summaryFields.length, 1)}, minmax(0, 1fr)) ${allowRemove ? '104px' : '76px'}`,
              gap: '8px',
              alignItems: 'center',
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid var(--border-color)',
              padding: '8px 10px',
              fontSize: '11px',
              fontWeight: 700,
              color: '#475569'
            }}
          >
            <div style={{ textAlign: 'center' }}>#</div>
            {summaryFields.length > 0 ? summaryFields.map(cf => (
              <div key={cf.fieldname} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cf.label || cf.fieldname}>
                {cf.label || cf.fieldname}
              </div>
            )) : <div>Details</div>}
            <div style={{ textAlign: 'right' }}>Actions</div>
          </div>

          {rows.map((row, rIdx) => {
            const isExpanded = Boolean(resolvedExpanded[rIdx]);
            return (
              <div
                key={rIdx}
                style={{
                  borderBottom: rIdx < rows.length - 1 ? '1px solid var(--border-color)' : 'none',
                  position: 'relative'
                }}
              >
                <div
                  onClick={() => toggleRow(rIdx)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `36px repeat(${Math.max(summaryFields.length, 1)}, minmax(0, 1fr)) ${allowRemove ? '104px' : '76px'}`,
                    gap: '8px',
                    alignItems: 'center',
                    padding: '9px 10px',
                    cursor: 'pointer',
                    backgroundColor: isExpanded ? '#fffbeb' : '#ffffff',
                    transition: 'background-color 0.15s ease'
                  }}
                >
                  <div style={{ textAlign: 'center', fontWeight: 700, color: isExpanded ? 'var(--accent)' : '#64748b' }}>
                    {rIdx + 1}
                  </div>
                  {summaryFields.length > 0 ? summaryFields.map(cf => {
                    const summary = formatChildCellSummary(cf, row[cf.fieldname], employeeList, linkOptionsMap);
                    return (
                      <div
                        key={cf.fieldname}
                        title={summary}
                        style={{
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          fontSize: '12px',
                          color: summary === '—' ? '#94a3b8' : '#1e293b',
                          fontWeight: summary === '—' ? 400 : 500
                        }}
                      >
                        {summary}
                      </div>
                    );
                  }) : (
                    <div style={{ fontSize: '12px', color: '#475569' }}>Row #{rIdx + 1}</div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      aria-expanded={isExpanded}
                      onClick={e => { e.stopPropagation(); toggleRow(rIdx); }}
                      style={{ fontSize: '11px', padding: '3px 8px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      {isExpanded ? <><ChevronUp size={12} /><span>Done</span></> : <><Pencil size={11} /><span>Edit</span></>}
                    </button>
                    {allowRemove && (
                      <button
                        type="button"
                        style={{ background: 'none', border: 'none', cursor: isReadOnly ? 'not-allowed' : 'pointer', color: 'var(--danger)', padding: '2px', display: 'inline-flex', alignItems: 'center' }}
                        onClick={e => handleRemove(rIdx, e)}
                        title="Remove row"
                        disabled={isReadOnly}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {!isExpanded && !isReadOnly && visibleFields
                  .filter(cf => flag(cf.reqd) && !flag(cf.read_only) && (!cf.depends_on || evalDependsOn(cf.depends_on, row)))
                  .map(cf => (
                    <input
                      key={cf.fieldname}
                      type="text"
                      required
                      tabIndex={-1}
                      aria-hidden="true"
                      value={row[cf.fieldname] ?? ''}
                      onChange={() => {}}
                      onInvalid={() => setExpandedRows({ ...resolvedExpanded, [rIdx]: true })}
                      style={{ position: 'absolute', left: 0, bottom: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none', padding: 0, border: 0 }}
                    />
                  ))}

                {isExpanded && (
                  <div
                    className="lab-child-row-editor"
                    style={{
                      padding: '12px 14px',
                      backgroundColor: '#f8fafc',
                      borderTop: '1px solid var(--border-color)',
                      borderLeft: '3px solid var(--accent)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a' }}>
                        {isReadOnly ? `Row #${rIdx + 1} Details` : `Editing Row #${rIdx + 1}`}
                        {visibleFields.length > 0 && <span style={{ fontWeight: 500, color: 'var(--text-muted)', marginLeft: '6px' }}>({visibleFields.length} fields)</span>}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {rows.length > 1 && (
                          <>
                            <button
                              type="button"
                              className="secondary-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              disabled={rIdx === 0}
                              onClick={() => stepToRow(rIdx, rIdx - 1)}
                            >
                              Prev
                            </button>
                            <button
                              type="button"
                              className="secondary-btn"
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                              disabled={rIdx === rows.length - 1}
                              onClick={() => stepToRow(rIdx, rIdx + 1)}
                            >
                              Next
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ fontSize: '11px', padding: '3px 8px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          onClick={() => toggleRow(rIdx)}
                        >
                          <ChevronUp size={12} /><span>Collapse</span>
                        </button>
                      </div>
                    </div>

                    {effectiveChildFields.length === 0 ? (
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', padding: '8px 0' }}>
                        Loading row fields...
                      </div>
                    ) : (
                      <LabMetadataFields
                        isCreateMode={false}
                        fields={effectiveChildFields}
                        formData={row}
                        parentDoc={parentDoc}
                        onChange={(fieldname, value) => onRowChange(rIdx, fieldname, value)}
                        linkOptionsMap={linkOptionsMap}
                        employeeList={employeeList}
                        loadLinkOptions={loadLinkOptions}
                        renderTable={() => null}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
