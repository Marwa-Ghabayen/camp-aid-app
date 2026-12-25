function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Reads an uploaded Excel (.xlsx/.xls) or CSV file and returns CSV text,
 * so one parser handles both. The sheet named in `preferredSheets` is read (else the first sheet).
 * Numbers are read as raw values (400123456, not 4.00123E+8) and date cells become YYYY-MM-DD.
 */
export const FAMILY_SHEET_NAMES = ['العائلات', 'families'];
export const MEMBER_SHEET_NAMES = ['الأفراد', 'أفراد الأسر', 'members'];

function normSheet(name: string): string {
  return name.trim().toLowerCase().replace(/[أإآ]/g, 'ا');
}

export async function fileToCsvText(file: File, preferredSheets: string[] = []): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return file.text();

  const XLSX = await import('xlsx');
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellNF: true });
  const wanted = preferredSheets.map(normSheet);
  const sheetName =
    workbook.SheetNames.find((n) => wanted.includes(normSheet(n))) ?? workbook.SheetNames[0];
  if (!sheetName) return '';
  const sheet = workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) return '';

  const range = XLSX.utils.decode_range(sheet['!ref']);
  const lines: string[] = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    let hasValue = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      let text = '';
      if (cell) {
        if (cell.t === 'n' && typeof cell.v === 'number') {
          if (cell.z && XLSX.SSF.is_date(String(cell.z))) {
            const d = XLSX.SSF.parse_date_code(cell.v);
            text = `${String(d.y).padStart(4, '0')}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
          } else {
            text = String(cell.v);
          }
        } else if (cell.v != null) {
          text = String(cell.w ?? cell.v);
        }
      }
      text = text.trim();
      if (text) hasValue = true;
      cells.push(csvCell(text));
    }
    if (hasValue) lines.push(cells.join(','));
  }
  return lines.join('\n');
}
