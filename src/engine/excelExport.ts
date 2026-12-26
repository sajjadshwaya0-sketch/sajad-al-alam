import * as XLSX from 'xlsx';

export interface ExportSheet {
  name: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'تقرير';
}

export function exportToExcel(fileName: string, sheets: ExportSheet[]): void {
  const wb = XLSX.utils.book_new();
  // Set workbook RTL view
  wb.Workbook = { Views: [{ RTL: true }] };

  for (const sheet of sheets) {
    const aoa = [sheet.headers, ...sheet.rows.map((r) => r.map((cell) => (cell === undefined || cell === null ? '' : cell)))];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!views'] = [{ rightToLeft: true }];

    // Auto-calculate comfortable column widths
    const colWidths = sheet.headers.map((h, colIdx) => {
      let maxLen = String(h).length;
      for (let i = 0; i < Math.min(sheet.rows.length, 200); i++) {
        const val = sheet.rows[i]?.[colIdx];
        const len = val === null || val === undefined ? 0 : String(val).length;
        if (len > maxLen) maxLen = len;
      }
      return { wch: Math.min(Math.max(maxLen + 4, 12), 46) };
    });
    ws['!cols'] = colWidths;

    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(sheet.name));
  }

  const finalName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  XLSX.writeFile(wb, finalName, { bookType: 'xlsx' });
}

export function exportToCsv(fileName: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))];
  // Include UTF-8 BOM so Microsoft Excel opens Arabic properly
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
