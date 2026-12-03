import {
  FileText,
  BarChart2,
  FlaskConical,
  Eye,
  Wine,
  Truck,
  Microscope,
  Sparkles,
  Flame,
  Package,
  Search,
  FileEdit,
  Thermometer,
  Scale,
  Radio,
  Container,
  TrendingUp,
  Factory,
  Megaphone
} from 'lucide-react';

export const LAB_FORM_TYPE_MAP = {
  form1: 'Form 1 (Micro raw)',
  form9: 'Form 9 (Chemical)',
  form11: 'Form 11 (Micro water)',
  form21: 'Form 21 (Taste/Visual)',
  form35: 'Form 35: Gold Stone Rum & Cola',
  form36: 'Form 36 (Bourbon/Cola)',
  form16: 'Form 16 (Container Loading Inspection)',
  form105: 'Form 105 (CSD RTD Line Start Sensory Evaluation)',
  form86: 'Form 86: Incubator Temperature Record',
  form88: 'Form 88: Weight Check Checklist',
  form103: 'Form 103 (Silver Log)',
  form104: 'Form 104 (Seam Checklist Form)',
  form12: 'Form 12 (Autoclave Record)',
  form85: 'Form 12 (Autoclave Record)',
  form13: 'Form 13 (Media Preparation Record)',
  form64: 'Form 64 (Rinse-Off Test for Raw Materials)',
  form72: 'Form 72 (Library Sample Record)',
  form47: 'Form 47 (Traceability of products)',
  form39: 'Form 39 (Induction)',
  form83: 'Form 83 (Microbiological Analysis)',
  form84: 'Form 84 (Sanitation)',
  form34: 'Form 34: Monitoring',
  form100: 'Form 100: Production Record Form',
  form69: 'Form 69: Mock Product Recall',
  form70: 'Form 70: Recall Review'
};

export const ALL_LAB_FORM_TEMPLATES = [
  { id: 'form1', icon: FileText, doctype: 'Microbiological Analysis of Primary Raw Materials', name: 'Form 1: Raw Materials Micro', desc: 'Microbiological analysis of primary packaging raw materials (Preforms, Closures, BIB bags).' },
  { id: 'form9', icon: BarChart2, doctype: 'Chemical Test', name: 'Form 9: Chemical Test', desc: 'pH, TDS levels check for Raw/Product Water, post-CIP levels, and conductivity calibration.' },
  { id: 'form11', icon: FlaskConical, doctype: 'Microbiologiocal Analysis Raw and Product Water', name: 'Form 11: Water Micro', desc: 'Cultivate SPC Agar incubation, TCC and E-Coli counts for Silver Ion, BH, and 0.45um Filter.' },
  { id: 'form21', icon: Eye, doctype: 'Taste Test and Visual Inspection', name: 'Form 21: Taste & Visual', desc: 'Log 4h/36h/72h taste properties and 5d/10d/30d visual particle shelf-life checks.' },
  { id: 'form35', icon: Wine, doctype: 'Gold Stone Rum and Cola', name: 'Form 35: Gold Stone Rum & Cola', desc: 'Tank batch records, ingredients checklist (Ethanol, Rum/Lemon/Cola flavours), Brix mixer %, alcohol test, and pH levels.' },
  { id: 'form36', icon: Wine, doctype: 'Bourbon Whiskey And Cola Product Tank Record', name: 'Form 36: Bourbon Whiskey & Cola', desc: 'Tank batch records, ingredients checklist, Brix % checks, alcohol test, and gas pressure.' },
  { id: 'form16', icon: Truck, doctype: 'Container Loading Inspection', name: 'Form 16: Container Loading Inspection', desc: 'Container loading inspection log, cleanliness, damage, seals, shipping line, and cargo verification.' },
  { id: 'form105', icon: FlaskConical, doctype: 'CSD RTD Line Start Sensory Evaluation', name: 'Form 105: CSD RTD Line Start Sensory Evaluation', desc: 'CSD & RTD line start sensory evaluation log, appearance, aroma, taste, carbonation, and overall quality check.' },
  { id: 'form83', icon: Microscope, doctype: 'Microbiological Analysis', name: 'Form 83: Microbiological Analysis', desc: 'Microbiological analysis log sheet for raw materials, water, and finished products.' },
  { id: 'form84', icon: Sparkles, doctype: 'Sanitation Record', name: 'Form 84: Sanitation', desc: 'Sanitation check log sheet for equipment, line CIP, and plant cleanliness.' },
  { id: 'form12', icon: Flame, doctype: 'Autoclave Record', name: 'Form 12: Autoclave Record', desc: 'Autoclave sterilization log, pressure, temperature, cycle duration, and indicator checks.' },
  { id: 'form13', icon: FlaskConical, doctype: 'Media Preparation Record', name: 'Form 13: Media Preparation Record', desc: 'Media and culture agar preparation log, lot/batch numbers, sterilization temp, pH checks, and sterility verification.' },
  { id: 'form64', icon: FlaskConical, doctype: 'Rinse-Off Test for Raw Materials', name: 'Form 64: Rinse-Off Test for Raw Materials', desc: 'Rinse-off microbiological testing log for preforms, closures, bottles, and raw material contact surfaces.' },
  { id: 'form72', icon: Package, doctype: 'Library Sample Record', name: 'Form 72: Library Sample Record', desc: 'Retention library sample log, bottle size, batch codes, storage location, shelf life, and periodic evaluation.' },
  { id: 'form47', icon: Search, doctype: 'Traceability of products', name: 'Form 47: Traceability of products', desc: 'Product batch traceability log, raw material lot numbers, water source batch, line assignment, and dispatch tracking.' },
  { id: 'form39', icon: FileEdit, doctype: 'Induction', name: 'Form 39: Induction', desc: 'Employee, visitor, and contractor site safety & hygiene induction log and verification.' },
  { id: 'form86', icon: Thermometer, doctype: 'Incubator Temperature Record', name: 'Form 86: Incubator Temperature Record', desc: 'Record incubator daily temp & check times for Incubator No. 1 and Incubator No. 2.' },
  { id: 'form88', icon: Scale, doctype: 'For Weight Check Checklist', altDoctypes: ['Weight Check'], name: 'Form 88: Weight Check Checklist', desc: 'Execute and log weight checks for finished products (twice daily frequency).' },
  { id: 'form103', icon: Radio, doctype: 'Silver Photometer Log', altDoctypes: ['Silver Photometer Log and Calibration'], name: 'Form 103: Silver Photometer Log', desc: 'Daily photometer readings for Silver Ion (spec >10ppb) and standard calibration tests.' },
  { id: 'form104', icon: Container, doctype: 'Seam Checklist Form', name: 'Form 104: Seam Checklist Form', desc: 'Can seam inspection checklist, cover/body thickness, countersink, overlap %, seam height and visual check.' },
  { id: 'form34', icon: TrendingUp, doctype: 'Monitoring', name: 'Form 34: Monitoring', desc: 'Monitoring log sheet for quality checks, parameters, and process control points.' },
  { id: 'form100', icon: Factory, doctype: 'Production Record', name: 'Form 100: Production Record Form', desc: 'Daily production batch logs, line speeds, shift metrics, and output counts.' },
  { id: 'form69', icon: Megaphone, doctype: 'Mock Product Recall', name: 'Form 69: Mock Product Recall', desc: 'Mock product recall exercise details, traceability, recovery %, and incident log.' },
  { id: 'form70', icon: FileEdit, doctype: 'Recall Review', name: 'Form 70: Recall Review', desc: 'Post-recall review meeting findings, root cause, resolution actions, and cost analysis.' }
];

export const SANITATION_LAB_FORM_IDS = ['form9', 'form21', 'form34'];
export const WAREHOUSE_FORM_IDS = ['form16', 'form47', 'form69', 'form70'];
export const QUALITY_ASSURANCE_FORM_IDS = ['form21', 'form105', 'form104', 'form88', 'form72'];
export const HR_FORM_IDS = ['form39'];

export const MOVED_FROM_LAB_IDS = new Set([
  ...SANITATION_LAB_FORM_IDS,
  ...WAREHOUSE_FORM_IDS,
  ...QUALITY_ASSURANCE_FORM_IDS,
  ...HR_FORM_IDS
]);

export function matchesLabFormTemplate(record, tpl) {
  if (!record || !tpl) return false;
  if (record.templateId === tpl.id) return true;
  if (record.type === tpl.name) return true;
  if (LAB_FORM_TYPE_MAP[tpl.id] && record.type === LAB_FORM_TYPE_MAP[tpl.id]) return true;
  if (tpl.doctype && (record.doctype === tpl.doctype || record.type === tpl.doctype)) return true;
  if (Array.isArray(tpl.altDoctypes) && (tpl.altDoctypes.includes(record.doctype) || tpl.altDoctypes.includes(record.type))) return true;
  if (record.type && record.type.toLowerCase().includes(tpl.id.toLowerCase())) return true;
  return false;
}

export function extractRecordDate(record) {
  if (!record) return '';
  const raw = record.date || record.date_of_analysis || record.posting_date || record.timestamp || record.creation || '';
  if (!raw) return '';
  const str = String(raw).trim();
  const m = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}
