const NON_REPORTABLE_FIELD_TYPES = new Set([
  'button',
  'column break',
  'fold',
  'heading',
  'html',
  'image',
  'password',
  'section break',
  'signature',
  'table',
  'table multiselect',
  'tab break'
]);

export const WORK_ORDER_AGGREGATE_REPORTS = [
  {
    id: 'form21',
    doctype: 'Taste Test and Visual Inspection',
    label: 'Form 21: Taste & Visual',
    groupings: ['week', 'month'],
    childTableGroups: [
      ['taste_test_details', 'taste_test', 'tasteRows'],
      ['particle_count_details', 'visual_inspection', 'particleRows']
    ],
    categoryFields: [
      { label: '4h Taste', keys: ['h4_taste', '4th_hour_taste_result', 'fourth_hour_taste_result'] },
      { label: '36h Taste', keys: ['h36_taste', '36th_hour_taste_result'] },
      { label: '72h Taste', keys: ['h72_taste', '72nd_hour_taste_result'] },
      { label: '5-day Particles', keys: ['d5_particle', '5th_day_particle_count'] },
      { label: '10-day Particles', keys: ['d10_particle', '10th_day_particle_count'] },
      { label: '30-day Particles', keys: ['d30_particle', '30th_day_particle_count'] }
    ],
    dateKeys: ['sample_date', 'form_date', 'date', 'creation']
  },
  {
    id: 'form105',
    doctype: 'CSD RTD Line Start Sensory Evaluation',
    label: 'Form 105: CSD RTD Line Start Sensory Evaluation',
    groupings: ['week', 'month', 'quarter'],
    childTableGroups: [['evaluation_results', 'sensory_eval_details']],
    categoryFields: [
      { label: 'Overall Result', keys: ['overall_result'] },
      { label: 'Appearance', keys: ['appearance_color', 'appearance', 'appearance_status'] },
      { label: 'Packaging', keys: ['packaging'] },
      { label: 'Aroma / Odor', keys: ['odor', 'aroma', 'aroma_status'] },
      { label: 'Taste', keys: ['taste', 'taste_status'] },
      { label: 'Brix', keys: ['brix'] },
      { label: 'Gas / Carbonation', keys: ['gas', 'carbonation', 'carbonation_status'] }
    ],
    dateKeys: ['evaluation_date', 'date', 'production_date', 'creation']
  },
  {
    id: 'form72',
    doctype: 'Library Sample Record',
    label: 'Form 72: Library Sample Record',
    groupings: ['month', 'quarter', 'year'],
    childTableGroups: [['library_sample_details', 'library_samples']],
    categoryFields: [
      { label: 'Evaluation Status', keys: ['evaluation_status', 'status'] },
      { label: 'Visual Check', keys: ['visual_check'] },
      { label: 'Taste Check', keys: ['taste_check'] },
      { label: 'Sample Size', keys: ['sample_size', 'bottle_size'] },
      { label: 'Market', keys: ['market'] }
    ],
    dateKeys: ['inspection_date', 'sample_date', 'date', 'creation']
  },
  {
    id: 'form88',
    doctype: 'For Weight Check Checklist',
    label: 'Form 88: Weight Check Checklist',
    groupings: ['week', 'month'],
    childTableGroups: [['weight_check_table', 'weight_checks', 'rows']],
    numericFields: [
      { label: 'Weight 1', keys: ['weight_1', 'weight1'] },
      { label: 'Weight 2', keys: ['weight_2', 'weight2'] }
    ],
    dateKeys: ['date', 'creation']
  },
  {
    id: 'form104',
    doctype: 'Seam Checklist Form',
    label: 'Form 104: Seam Checklist Form',
    groupings: ['week', 'month'],
    childTableGroups: [['seam_checks', 'seam_rows']],
    categoryFields: [
      { label: 'Seam Scanned', keys: ['seam_scanned'] },
      { label: 'Visual Inspection', keys: ['visual_inspection'] },
      { label: 'Status', keys: ['status'] }
    ],
    numericFields: [
      { label: 'Countersink', keys: ['countersink'] },
      { label: 'Seam Thickness', keys: ['seam_thickness'] },
      { label: 'Seam Length', keys: ['seam_length'] },
      { label: 'Overlap', keys: ['overlap'] },
      { label: 'Overlap %', keys: ['overlap_pct'] },
      { label: 'Tightness %', keys: ['tightness_pct'] }
    ],
    dateKeys: ['date', 'creation']
  }
];

const getFirstValue = (record, keys) => {
  for (const key of keys) {
    const value = record?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
};

const getChildRows = (record, tableGroups) => tableGroups.flatMap(keys => {
  for (const key of keys) {
    if (Array.isArray(record?.[key]) && record[key].length > 0) return record[key];
  }
  return [];
});

const parseDateOnly = value => {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
};

const parseNumericValue = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function getReportGroupings(reportId) {
  return WORK_ORDER_AGGREGATE_REPORTS.find(report => report.id === reportId)?.groupings || [];
}

export function getAggregateObservations(records, reportId) {
  const config = WORK_ORDER_AGGREGATE_REPORTS.find(report => report.id === reportId);
  if (!config) return [];

  return (records || []).flatMap((rawRecord, recordIndex) => {
    const record = rawRecord?.data || rawRecord || {};
    const recordId = record.name || record.id || `${reportId}-${recordIndex}`;
    const childRows = getChildRows(record, config.childTableGroups);
    const sourceRows = childRows.length > 0 ? childRows : [record];

    return sourceRows.map(row => {
      const categories = {};
      const numbers = {};
      for (const field of config.categoryFields || []) {
        const value = getFirstValue(row, field.keys) ?? getFirstValue(record, field.keys);
        if (value === null) continue;
        const number = parseNumericValue(value);
        if (number !== null) {
          numbers[field.label] = number;
        } else {
          categories[field.label] = String(value).trim();
        }
      }

      for (const field of config.numericFields || []) {
        const value = getFirstValue(row, field.keys) ?? getFirstValue(record, field.keys);
        const number = parseNumericValue(value);
        if (number !== null) numbers[field.label] = number;
      }

      const date = parseDateOnly(
        getFirstValue(row, config.dateKeys) ??
        getFirstValue(record, config.dateKeys)
      );
      return { recordId, date, categories, numbers };
    }).filter(observation => observation.date);
  });
}

function getGroupStartDate(date, grouping) {
  const [year, month, day] = date.split('-').map(Number);
  if (grouping === 'year') return `${year}-01-01`;
  if (grouping === 'quarter') {
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return `${year}-${String(quarterStartMonth).padStart(2, '0')}-01`;
  }
  if (grouping === 'month') return `${year}-${String(month).padStart(2, '0')}-01`;

  const dateObj = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (dateObj.getUTCDay() + 6) % 7;
  dateObj.setUTCDate(dateObj.getUTCDate() - mondayOffset);
  return dateObj.toISOString().slice(0, 10);
}

function formatReportDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function getWeekEndDate(startDate) {
  const endDate = new Date(`${startDate}T00:00:00Z`);
  endDate.setUTCDate(endDate.getUTCDate() + 6);
  return endDate.toISOString().slice(0, 10);
}

function makeAggregateBucket(startDate) {
  return {
    startDate,
    recordIds: new Set(),
    observationCount: 0,
    categories: new Map(),
    numbers: new Map()
  };
}

function addObservationToBucket(bucket, observation) {
  bucket.recordIds.add(observation.recordId);
  bucket.observationCount += 1;
  Object.entries(observation.categories).forEach(([label, value]) => {
    const values = bucket.categories.get(label) || new Map();
    values.set(value, (values.get(value) || 0) + 1);
    bucket.categories.set(label, values);
  });
  Object.entries(observation.numbers).forEach(([label, value]) => {
    const values = bucket.numbers.get(label) || [];
    values.push(value);
    bucket.numbers.set(label, values);
  });
}

function getMetricValues(bucket, labels) {
  const row = {};
  labels.forEach(label => {
    const values = bucket.numbers.get(label) || [];
    const minimum = values.length ? Math.min(...values) : null;
    const maximum = values.length ? Math.max(...values) : null;
    const numericRange = minimum === null
      ? ''
      : minimum === maximum
        ? String(values[0])
        : `${minimum}–${maximum}`;
    const categoryCounts = [...(bucket.categories.get(label) || new Map()).entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([value, count]) => `${value} (${count})`)
      .join(' · ');
    row[`metric:${label}`] = [numericRange, categoryCounts].filter(Boolean).join(' · ') || '—';
  });
  return row;
}

export function aggregateWorkOrderReport(records, reportId, fromDate, toDate) {
  const observations = getAggregateObservations(records, reportId)
    .filter(observation => observation.date >= fromDate && observation.date <= toDate);
  const dailyBuckets = new Map();
  const weeklyBuckets = new Map();

  observations.forEach(observation => {
    const weekStart = getGroupStartDate(observation.date, 'week');
    const dailyBucket = dailyBuckets.get(observation.date) || makeAggregateBucket(observation.date);
    const weeklyBucket = weeklyBuckets.get(weekStart) || makeAggregateBucket(weekStart);
    addObservationToBucket(dailyBucket, observation);
    addObservationToBucket(weeklyBucket, observation);
    dailyBuckets.set(observation.date, dailyBucket);
    weeklyBuckets.set(weekStart, weeklyBucket);
  });

  const config = WORK_ORDER_AGGREGATE_REPORTS.find(report => report.id === reportId);
  const metricLabels = [...new Set([
    ...(config?.categoryFields || []),
    ...(config?.numericFields || [])
  ].map(field => field.label))].filter(label =>
    [...dailyBuckets.values()].some(bucket =>
      bucket.categories.has(label) || bucket.numbers.has(label)
    )
  );
  const columns = [
    { key: 'period', label: 'Period' },
    { key: 'records', label: 'Form Records' },
    { key: 'observations', label: 'Checks / Samples' },
    ...metricLabels.map(label => ({ key: `metric:${label}`, label }))
  ];

  const rows = [...weeklyBuckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([weekStart, weeklyBucket]) => {
      const dailyRows = [...dailyBuckets.values()]
        .filter(bucket => getGroupStartDate(bucket.startDate, 'week') === weekStart)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))
        .map(bucket => ({
          rowType: 'day',
          rowKey: `day-${bucket.startDate}`,
          period: formatReportDate(bucket.startDate),
          records: bucket.recordIds.size,
          observations: bucket.observationCount,
          ...getMetricValues(bucket, metricLabels)
        }));
      const weeklyRow = {
        rowType: 'week-total',
        rowKey: `week-${weekStart}`,
        period: `Week total · ${formatReportDate(weekStart)} – ${formatReportDate(getWeekEndDate(weekStart))}`,
        records: weeklyBucket.recordIds.size,
        observations: weeklyBucket.observationCount,
        ...getMetricValues(weeklyBucket, metricLabels)
      };
      return [...dailyRows, weeklyRow];
    });

  return { columns, rows, observationCount: observations.length };
}

export function getWorkOrderField(fields = []) {
  const isWorkOrderField = field => {
    if (!field || field.hidden || NON_REPORTABLE_FIELD_TYPES.has(String(field.fieldtype || '').toLowerCase())) {
      return false;
    }

    const fieldName = String(field.fieldname || '').toLowerCase();
    const isNamedWorkOrder = /(^|_)work_order(_|$)/.test(fieldName);
    return (
      String(field.fieldtype || '').toLowerCase() === 'link' &&
      String(field.options || '').toLowerCase() === 'work order'
    ) || isNamedWorkOrder;
  };
  const linkField = fields.find(field =>
    isWorkOrderField(field) &&
    String(field.fieldtype || '').toLowerCase() === 'link' &&
    String(field.options || '').toLowerCase() === 'work order'
  );
  return linkField || fields.find(isWorkOrderField) || null;
}

export function getReportableFields(fields = []) {
  return fields.filter(field =>
    field?.fieldname &&
    !field.hidden &&
    !NON_REPORTABLE_FIELD_TYPES.has(String(field.fieldtype || '').toLowerCase())
  );
}

export function getDefaultReportColumns(fields, workOrderField) {
  const reportableFields = getReportableFields(fields);
  const isWorkOrderField = field => field.fieldname === workOrderField?.fieldname;
  const selectableFields = reportableFields.filter(field =>
    field.fieldname !== 'name' &&
    !isWorkOrderField(field) &&
    !['owner', 'modified_by', 'docstatus', 'idx', 'parent', 'parenttype', 'parentfield'].includes(field.fieldname)
  );
  const listViewFields = selectableFields.filter(field => field.in_list_view);
  const preferredFields = ['date', 'posting_date', 'creation', 'modified', 'status', 'title', 'subject'];
  const fallbacks = preferredFields
    .map(fieldname => selectableFields.find(field => field.fieldname === fieldname))
    .filter(Boolean);
  const selectedFields = [...new Set([...listViewFields, ...fallbacks, ...selectableFields])]
    .slice(0, 7);
  const columns = [{ fieldname: 'name', label: 'ID', fieldtype: 'Data' }];

  for (const field of selectedFields) {
    if (!field?.fieldname || field.fieldname === 'name' || columns.some(column => column.fieldname === field.fieldname)) {
      continue;
    }
    columns.push({
      fieldname: field.fieldname,
      label: field.label || field.fieldname,
      fieldtype: field.fieldtype || 'Data',
      sortable: true
    });
  }
  return columns;
}

export function buildWorkOrderReportFilters(doctype, workOrderField, workOrder, filters = []) {
  if (!doctype || !workOrderField?.fieldname || !workOrder) return [];

  const result = [[doctype, workOrderField.fieldname, '=', workOrder]];
  filters.forEach(filter => {
    if (!filter?.fieldname || !filter.operator || filter.value === '' || filter.value === null || filter.value === undefined) {
      return;
    }
    let value = filter.operator === 'like' ? `%${filter.value}%` : filter.value;
    if (String(filter.fieldtype).toLowerCase() === 'datetime' && typeof value === 'string') {
      value = value.replace('T', ' ');
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) value += ':00';
    }
    result.push([doctype, filter.fieldname, filter.operator, value]);
  });
  return result;
}

export function getFilterOperators(fieldtype = '') {
  const normalizedType = String(fieldtype).toLowerCase();
  if (['int', 'float', 'currency', 'percent', 'date', 'datetime'].includes(normalizedType)) {
    return ['=', '!=', '>', '>=', '<', '<='];
  }
  if (normalizedType === 'check' || normalizedType === 'select') {
    return ['=', '!='];
  }
  return ['=', '!=', 'like'];
}
