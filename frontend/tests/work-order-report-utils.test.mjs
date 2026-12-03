import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateWorkOrderReport,
  buildWorkOrderReportFilters,
  getAggregateObservations,
  getDefaultReportColumns,
  getFilterOperators,
  getReportGroupings,
  getReportableFields,
  getWorkOrderField,
  WORK_ORDER_AGGREGATE_REPORTS
} from '../src/components/workOrderReportUtils.js';

test('only forms with an actual Work Order field qualify for the report', () => {
  const fields = [
    { fieldname: 'work_order', fieldtype: 'Data', label: 'Work Order' },
    { fieldname: 'work_order_link', fieldtype: 'Link', options: 'Work Order' },
    { fieldname: 'sample_table', fieldtype: 'Table', options: 'Samples' }
  ];

  assert.equal(getWorkOrderField(fields).fieldname, 'work_order_link');
  assert.equal(getWorkOrderField([fields[0]]).fieldname, 'work_order');
  assert.equal(getWorkOrderField([{ fieldname: 'work_order', fieldtype: 'Table' }]), null);
});

test('default report columns include useful fields even if only Work Order is marked in list view', () => {
  const fields = [
    { fieldname: 'date', label: 'Report Date', fieldtype: 'Date', in_list_view: 1 },
    { fieldname: 'work_order', label: 'Work Order', fieldtype: 'Link', options: 'Work Order' },
    { fieldname: 'inspection_result', label: 'Inspection Result', fieldtype: 'Data' },
    { fieldname: 'items', label: 'Items', fieldtype: 'Table' },
    { fieldname: 'secret', label: 'Secret', fieldtype: 'Password' }
  ];
  const reportable = getReportableFields(fields);
  const columns = getDefaultReportColumns(fields, getWorkOrderField(fields));

  assert.deepEqual(reportable.map(field => field.fieldname), ['date', 'work_order', 'inspection_result']);
  assert.deepEqual(columns.map(column => column.fieldname), ['name', 'date', 'inspection_result']);
});

test('default report columns are capped while keeping metadata fields available for customization', () => {
  const fields = Array.from({ length: 12 }, (_, index) => ({
    fieldname: `result_${index}`,
    label: `Result ${index}`,
    fieldtype: 'Data'
  }));
  fields.unshift({ fieldname: 'work_order', fieldtype: 'Link', options: 'Work Order' });

  const columns = getDefaultReportColumns(fields, getWorkOrderField(fields));
  assert.equal(columns.length, 8);
  assert.equal(columns[1].fieldname, 'result_0');
});

test('fixed work order and valid dynamic filters use Frappe filter tuples', () => {
  assert.deepEqual(
    buildWorkOrderReportFilters('Sample Form', { fieldname: 'work_order' }, 'WO-001', [
      { fieldname: 'status', operator: '=', value: 'Open' },
      { fieldname: 'title', operator: 'like', value: 'quality' },
      { fieldname: 'date', operator: '>=', value: '' },
      { fieldname: 'modified', fieldtype: 'Datetime', operator: '>=', value: '2026-03-15T08:30' }
    ]),
    [
      ['Sample Form', 'work_order', '=', 'WO-001'],
      ['Sample Form', 'status', '=', 'Open'],
      ['Sample Form', 'title', 'like', '%quality%'],
      ['Sample Form', 'modified', '>=', '2026-03-15 08:30:00']
    ]
  );
});

test('work order report filters are omitted when no work order is selected', () => {
  assert.deepEqual(
    buildWorkOrderReportFilters('Sample Form', { fieldname: 'work_order' }, ''),
    []
  );
  assert.deepEqual(
    buildWorkOrderReportFilters('Sample Form', { fieldname: 'work_order' }, null),
    []
  );
});

test('filter operators follow the field type', () => {
  assert.deepEqual(getFilterOperators('Date'), ['=', '!=', '>', '>=', '<', '<=']);
  assert.deepEqual(getFilterOperators('Check'), ['=', '!=']);
  assert.deepEqual(getFilterOperators('Data'), ['=', '!=', 'like']);
});

test('aggregate report definitions are limited to the five requested forms', () => {
  assert.deepEqual(
    WORK_ORDER_AGGREGATE_REPORTS.map(report => report.id),
    ['form21', 'form105', 'form72', 'form88', 'form104']
  );
  assert.deepEqual(getReportGroupings('form88'), ['week', 'month']);
  assert.deepEqual(getReportGroupings('form72'), ['month', 'quarter', 'year']);
});

test('Form 21 aggregates milestone outcomes by the child sample date', () => {
  const result = aggregateWorkOrderReport([{
    name: 'TV-1',
    taste_test_details: [{ sample_date: '2026-03-02', '4th_hour_taste_result': 'Pass' }],
    visual_inspection: [
      { sample_date: '2026-03-03', '5th_day_particle_count': 8, '10th_day_particle_count': 12 },
      { sample_date: '2026-03-04', '5th_day_particle_count': 10, '10th_day_particle_count': 15 }
    ]
  }], 'form21', '2026-03-02', '2026-03-08');

  assert.equal(result.rows.length, 4);
  assert.equal(result.rows[0].rowType, 'day');
  assert.equal(result.rows[0].records, 1);
  assert.equal(result.rows[0].observations, 1);
  assert.equal(result.rows[0]['metric:4h Taste'], 'Pass (1)');
  assert.equal(result.rows[1]['metric:5-day Particles'], '8');
  assert.equal(result.rows[1]['metric:10-day Particles'], '12');
  assert.equal(result.rows[2]['metric:5-day Particles'], '10');
  assert.equal(result.rows[2]['metric:10-day Particles'], '15');
  assert.equal(result.rows[3].rowType, 'week-total');
  assert.equal(result.rows[3].records, 1);
  assert.equal(result.rows[3].observations, 3);
  assert.equal(result.rows[3]['metric:5-day Particles'], '8–10');
  assert.equal(result.rows[3]['metric:10-day Particles'], '12–15');
  assert.equal(result.columns.filter(column => column.label === '10-day Particles').length, 1);
});

test('Forms 105 and 72 aggregate category values without interpreting their codes', () => {
  const sensory = aggregateWorkOrderReport([{
    name: 'SE-1',
    evaluation_date: '2026-03-05',
    evaluation_results: [
      { appearance_color: 'WI', taste: 'JO' },
      { appearance_color: 'WI', taste: 'RA' }
    ]
  }], 'form105', '2026-03-01', '2026-03-31');
  const library = aggregateWorkOrderReport([{
    name: 'LSR-1',
    sample_date: '2026-03-07',
    library_sample_details: [{ inspection_date: '2026-03-08', status: 'Pass' }]
  }], 'form72', '2026-03-01', '2026-03-31');

  assert.equal(sensory.rows[0].rowType, 'day');
  assert.equal(sensory.rows[0]['metric:Appearance'], 'WI (2)');
  assert.equal(sensory.rows[1].rowType, 'week-total');
  assert.equal(sensory.rows[1]['metric:Taste'], 'JO (1) · RA (1)');
  assert.equal(library.rows[0]['metric:Evaluation Status'], 'Pass (1)');
  assert.equal(library.rows[1].rowType, 'week-total');
});

test('Form 88 shows one low-to-high range per numeric measure', () => {
  const result = aggregateWorkOrderReport([{
    name: 'WC-1',
    weight_check_table: [
      { date: '2026-03-02', weight_1: 600, weight_2: 602 },
      { date: '2026-03-03', weight_1: 604, weight_2: 606 }
    ]
  }], 'form88', '2026-03-01', '2026-03-08');

  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0].rowType, 'day');
  assert.equal(result.rows[0]['metric:Weight 1'], '600');
  assert.equal(result.rows[1]['metric:Weight 1'], '604');
  assert.equal(result.rows[2].rowType, 'week-total');
  assert.equal(result.rows[2].records, 1);
  assert.equal(result.rows[2].observations, 2);
  assert.equal(result.rows[2]['metric:Weight 1'], '600–604');
  assert.equal(result.rows[2]['metric:Weight 2'], '602–606');
  assert.equal(result.columns.filter(column => column.label === 'Weight 1').length, 1);
});

test('Form 104 aggregates pass/fail categories and numeric seam measurements', () => {
  const result = aggregateWorkOrderReport([{
    name: 'SCF-1',
    date: '2026-03-02',
    seam_checks: [
      { seam_scanned: 'P', visual_inspection: 'F', overlap_pct: 85 },
      { seam_scanned: 'P', visual_inspection: 'P', overlap_pct: 90 }
    ]
  }], 'form104', '2026-03-01', '2026-03-08');

  assert.equal(result.rows[0].rowType, 'day');
  assert.equal(result.rows[0]['metric:Seam Scanned'], 'P (2)');
  assert.equal(result.rows[0]['metric:Visual Inspection'], 'F (1) · P (1)');
  assert.equal(result.rows[1].rowType, 'week-total');
  assert.equal(result.rows[1]['metric:Overlap %'], '85–90');
});

test('observations outside the selected date range are excluded', () => {
  const observations = getAggregateObservations([
    { name: 'SE-1', evaluation_date: '2026-02-28' },
    { name: 'SE-2', evaluation_date: '2026-03-01' }
  ], 'form105');
  assert.deepEqual(observations.map(item => item.recordId), ['SE-1', 'SE-2']);

  const result = aggregateWorkOrderReport([
    { name: 'SE-1', evaluation_date: '2026-02-28' },
    { name: 'SE-2', evaluation_date: '2026-03-01' }
  ], 'form105', '2026-03-01', '2026-03-31');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].records, 1);
  assert.equal(result.rows[0].rowType, 'day');
  assert.equal(result.rows[1].rowType, 'week-total');
});

test('daily rows and weekly totals are separated at Monday week boundaries', () => {
  const result = aggregateWorkOrderReport([
    { name: 'SE-1', evaluation_date: '2026-03-08', evaluation_results: [{ taste: 'Pass' }] },
    { name: 'SE-2', evaluation_date: '2026-03-09', evaluation_results: [{ taste: 'Fail' }] }
  ], 'form105', '2026-03-08', '2026-03-09');

  assert.deepEqual(result.rows.map(row => row.rowType), ['day', 'week-total', 'day', 'week-total']);
  assert.equal(result.rows[1].records, 1);
  assert.equal(result.rows[1]['metric:Taste'], 'Pass (1)');
  assert.equal(result.rows[3].records, 1);
  assert.equal(result.rows[3]['metric:Taste'], 'Fail (1)');
});

