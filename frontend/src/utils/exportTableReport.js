const textEncoder = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatUint8Arrays(chunks) {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = 0x0021; // 1980-01-01

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const data = entry.data;
    const crc = computeCrc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, dosTime, true);
    localView.setUint16(12, dosDate, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, dosTime, true);
    centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralDir = concatUint8Arrays(centralParts);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralDir.length, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  return concatUint8Arrays([...localParts, centralDir, eocd]);
}

function escapeXml(value) {
  return String(value)
    // Strip control chars invalid in XML 1.0 before escaping entities
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnIndexToLetter(index) {
  let col = '';
  let current = index + 1;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    col = String.fromCharCode(65 + remainder) + col;
    current = Math.floor((current - 1) / 26);
  }
  return col;
}

function sanitizeSheetName(name) {
  const cleaned = String(name || 'Report').replace(/[\\/?*[\]:]/g, ' ').trim();
  return (cleaned || 'Report').slice(0, 31);
}

/**
 * Normalizes a file stem into safe filesystem characters.
 */
export function sanitizeExportFilename(name) {
  const cleaned = String(name || 'report')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'report';
}

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds the 2D export matrix containing optional metadata rows, a blank
 * separator, the table header row, and data rows.
 */
export function buildExportMatrix({ metadata = [], columns = [], rows = [] }) {
  const matrix = [];
  for (const pair of metadata) {
    if (!Array.isArray(pair) || pair.length === 0) continue;
    matrix.push([pair[0] ?? '', pair[1] ?? '']);
  }
  if (matrix.length > 0) {
    matrix.push([]);
  }
  const headerRowIndex = matrix.length;
  matrix.push(columns.map(column => column.label));
  for (const row of rows) {
    matrix.push(columns.map(column => {
      const value = typeof column.getValue === 'function' ? column.getValue(row) : row[column.key];
      return value ?? 0;
    }));
  }
  return { matrix, headerRowIndex };
}

/**
 * Serializes report metadata and rows to a UTF-8 CSV string with BOM.
 */
export function buildCsvContent(options) {
  const { matrix } = buildExportMatrix(options);
  return '\uFEFF' + matrix.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
}

function buildWorksheetXml({ matrix, headerRowIndex, columnCount }) {
  const colWidths = Array.from({ length: columnCount }, () => 12);
  for (const row of matrix) {
    row.forEach((value, colIdx) => {
      if (colIdx < columnCount && value !== null && value !== undefined) {
        const len = String(value).length + 3;
        if (len > colWidths[colIdx]) {
          colWidths[colIdx] = Math.min(44, len);
        }
      }
    });
  }

  const colsXml = colWidths.length > 0
    ? `<cols>${colWidths.map((width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>`
    : '';

  const rowsXml = matrix.map((row, rowIdx) => {
    const rowNum = rowIdx + 1;
    if (row.length === 0) return `<row r="${rowNum}"/>`;

    const isHeaderRow = rowIdx === headerRowIndex;
    const isMetadataLabel = rowIdx < headerRowIndex;
    const cellsXml = row.map((value, colIdx) => {
      if (value === null || value === undefined || value === '') return '';
      const cellRef = `${columnIndexToLetter(colIdx)}${rowNum}`;
      const styleIdx = isHeaderRow ? 2 : (isMetadataLabel && colIdx === 0 ? 1 : 0);
      if (typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${cellRef}" t="n" s="${styleIdx}"><v>${value}</v></c>`;
      }
      const text = escapeXml(value);
      const preserve = /^\s|\s$/.test(String(value)) ? ' xml:space="preserve"' : '';
      return `<c r="${cellRef}" t="inlineStr" s="${styleIdx}"><is><t${preserve}>${text}</t></is></c>`;
    }).filter(Boolean).join('');

    return `<row r="${rowNum}">${cellsXml}</row>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    colsXml +
    `<sheetData>${rowsXml}</sheetData>` +
    `</worksheet>`;
}

/**
 * Generates a valid OOXML (.xlsx) workbook byte array without external dependencies.
 */
export function buildXlsxBytes({ sheetName = 'Report', ...options }) {
  const { matrix, headerRowIndex } = buildExportMatrix(options);
  const safeSheetName = escapeXml(sanitizeSheetName(sheetName));
  const columnCount = options.columns?.length || 0;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="3">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`;

  const worksheetXml = buildWorksheetXml({ matrix, headerRowIndex, columnCount });

  return buildZipArchive([
    { name: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: textEncoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: textEncoder.encode(worksheetXml) }
  ]);
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Exports a tabular report to a `.csv` file download. Returns false when empty.
 */
export function exportReportToCsv({ filename = 'report', metadata = [], columns = [], rows = [] }) {
  if (!rows || rows.length === 0 || !columns || columns.length === 0) return false;
  const csv = buildCsvContent({ metadata, columns, rows });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `${sanitizeExportFilename(filename)}.csv`);
  return true;
}

/**
 * Exports a tabular report to an `.xlsx` file download. Returns false when empty.
 */
export function exportReportToXlsx({ filename = 'report', sheetName = 'Report', metadata = [], columns = [], rows = [] }) {
  if (!rows || rows.length === 0 || !columns || columns.length === 0) return false;
  const bytes = buildXlsxBytes({ sheetName, metadata, columns, rows });
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  triggerBlobDownload(blob, `${sanitizeExportFilename(filename)}.xlsx`);
  return true;
}
