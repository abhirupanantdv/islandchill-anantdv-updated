const flag = value => value === true || value === 1 || value === '1';
const layoutTypes = new Set(['Section Break', 'Column Break', 'Tab Break', 'Fold']);
export const isLabValueField = field => !layoutTypes.has(field.fieldtype) && !flag(field.hidden) && field.fieldname !== 'amended_from';

export function getLabTableFields(fields) {
  let hiddenSection = false;
  let hiddenTab = false;
  return fields.filter(field => {
    if (field.fieldtype === 'Tab Break') { hiddenTab = flag(field.hidden); hiddenSection = false; }
    if (field.fieldtype === 'Section Break' || field.fieldtype === 'Fold') hiddenSection = flag(field.hidden);
    return !hiddenTab && !hiddenSection && isLabValueField(field);
  });
}

export function getLabFieldDefault(field) {
  if (field.default === undefined || field.default === null || field.default === '') return undefined;
  if (field.fieldtype === 'Check') return flag(field.default) ? 1 : 0;
  if (field.default === 'Today' && field.fieldtype === 'Date') return new Date().toLocaleDateString('en-CA');
  if (field.default === 'Now' && field.fieldtype === 'Datetime') {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  }
  return field.default;
}

export function getLabRowDefaults(fields) {
  return Object.fromEntries(fields.filter(isLabValueField)
    .map(field => [field.fieldname, getLabFieldDefault(field)])
    .filter(([, value]) => value !== undefined));
}

export function normalizeLabField(field) {
  return { ...field, label: field.label || (layoutTypes.has(field.fieldtype) ? '' : field.fieldname || '') };
}

export const isLabSignatureImage = value => typeof value === 'string' && /^(data:image\/(png|jpeg|webp|gif);base64,|\/(private\/)?files\/)/i.test(value);

export const WIDE_CHILD_FIELDTYPES = new Set([
  'Text', 'Small Text', 'Long Text', 'Text Editor', 'Markdown Editor', 'Code', 'JSON', 'HTML', 'Signature'
]);

/** Pick up to maxColumns compact fields for child-table summary rows without horizontal overflow. */
export function getChildSummaryFields(visibleFields = [], maxColumns = 4) {
  const compact = visibleFields.filter(f => !WIDE_CHILD_FIELDTYPES.has(f.fieldtype));
  const listView = compact.filter(f => flag(f.in_list_view));
  if (listView.length >= maxColumns) return listView.slice(0, maxColumns);
  const picked = [...listView];
  const seen = new Set(picked.map(f => f.fieldname));
  for (const field of compact) {
    if (picked.length >= maxColumns) break;
    if (!seen.has(field.fieldname)) {
      picked.push(field);
      seen.add(field.fieldname);
    }
  }
  return picked.length > 0 ? picked : visibleFields.slice(0, maxColumns);
}

/** Format a child-row cell value for compact read-only display in the summary grid. */
export function formatChildCellSummary(field, value, employeeList = [], linkOptionsMap = {}) {
  if (field.fieldtype === 'Check') return flag(value) ? 'Yes' : 'No';
  if (field.fieldtype === 'Signature') return value ? 'Signed' : '—';
  if (value === undefined || value === null || value === '') return '—';
  if (field.fieldtype === 'Link' && field.options === 'Employee') {
    const match = (employeeList || []).find(emp => emp.name === value)
      || (linkOptionsMap?.Employee || []).find(rec => (typeof rec === 'object' ? rec?.name === value : false));
    if (match && typeof match === 'object') return match.employee_name || match.title || value;
  }
  if (field.fieldtype === 'Link' && field.options) {
    const match = (linkOptionsMap?.[field.options] || []).find(rec => (typeof rec === 'object' ? rec?.name === value : false));
    if (match && typeof match === 'object') return match.employee_name || match.title || value;
  }
  return String(value);
}
