import type { DateDisplayFormat, ISODate } from '../types';

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function toWesternDigits(input: string): string {
  return String(input).replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC_MAP[d] ?? d);
}

/** Normalize Arabic names for tolerant comparison (without losing original data) */
export function normalizeArabicText(input: string | undefined | null): string {
  if (!input) return '';
  return toWesternDigits(String(input))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Remove tashkeel & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function todayISO(): ISODate {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidISODate(value: string | undefined | null): value is ISODate {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseISODateUTC(iso: ISODate): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function dateToISO(dt: Date): ISODate {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDisplay(iso: string | undefined | null, format: DateDisplayFormat = 'DD-MM-YYYY'): string {
  if (!iso) return '—';
  if (!isValidISODate(iso)) return iso;
  const [y, m, d] = iso.split('-');
  return format === 'DD-MM-YYYY' ? `${d}-${m}-${y}` : `${y}-${m}-${d}`;
}

export function formatDateTimeDisplay(isoDateTime: string | undefined | null, format: DateDisplayFormat = 'DD-MM-YYYY'): string {
  if (!isoDateTime) return '—';
  const dt = new Date(isoDateTime);
  if (Number.isNaN(dt.getTime())) return isoDateTime;
  const datePart = formatDateDisplay(
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`,
    format,
  );
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${datePart} ${hh}:${mm}`;
}

export function formatIQD(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(amount))} د.ع`;
}

export function formatNumber(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(amount);
}

/** Add exact calendar days to an ISO date */
export function addDays(iso: ISODate, days: number): ISODate {
  const dt = parseISODateUTC(iso);
  dt.setUTCDate(dt.getUTCDate() + Math.round(days));
  return dateToISO(dt);
}

/** Add calendar months safely clamping end-of-month (e.g., Jan 31 + 1m -> Feb 28/29) */
export function addMonths(iso: ISODate, months: number): ISODate {
  const [y, m, d] = iso.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + Math.round(months);
  const targetY = Math.floor(totalMonths / 12);
  const targetM = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
  const targetD = Math.min(d, lastDay);
  return dateToISO(new Date(Date.UTC(targetY, targetM, targetD)));
}

export function addYears(iso: ISODate, years: number): ISODate {
  return addMonths(iso, Math.round(years * 12));
}

/** Difference in calendar days: (toISO - fromISO) */
export function diffDays(fromISO: ISODate, toISO: ISODate): number {
  const a = parseISODateUTC(fromISO).getTime();
  const b = parseISODateUTC(toISO).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** Exact calendar duration breakdown (years, months, days) */
export function diffYMD(fromISO: ISODate, toISO: ISODate): { years: number; months: number; days: number; negative: boolean } {
  let negative = false;
  let start = fromISO;
  let end = toISO;
  if (diffDays(fromISO, toISO) < 0) {
    negative = true;
    start = toISO;
    end = fromISO;
  }
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  let years = ey - sy;
  let months = em - sm;
  let days = ed - sd;

  if (days < 0) {
    months -= 1;
    const prevMonthLastDay = new Date(Date.UTC(ey, em - 1, 0)).getUTCDate();
    days += prevMonthLastDay;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days, negative };
}

/**
 * Parse flexible Excel cell values into ISO YYYY-MM-DD:
 * - Date objects
 * - Excel serial numbers (1900 date system)
 * - YYYY-MM-DD / YYYY/MM/DD
 * - DD-MM-YYYY / DD/MM/YYYY (Iraqi standard!)
 * - Arabic-Indic digits
 */
export function parseFlexibleDate(raw: unknown): ISODate | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${d}`;
    return isValidISODate(iso) ? iso : null;
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1 && raw < 100000) {
    // Excel epoch (1899-12-30 accounting for the 1900 leap year bug)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000;
    const iso = dateToISO(new Date(utcMs));
    return isValidISODate(iso) ? iso : null;
  }

  const s = toWesternDigits(String(raw)).trim();
  if (!s) return null;

  // Numeric string Excel serial
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 1000 && num < 100000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.round(num) * 86_400_000;
      const iso = dateToISO(new Date(utcMs));
      return isValidISODate(iso) ? iso : null;
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\D|$)/);
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    return isValidISODate(iso) ? iso : null;
  }

  // DD-MM-YYYY or DD/MM/YYYY or DD.MM.YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\D|$)/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return isValidISODate(iso) ? iso : null;
  }

  return null;
}

/** Parse numeric amounts or grade numbers tolerating commas, IQD labels, Arabic digits */
export function parseFlexibleNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = toWesternDigits(String(raw))
    .replace(/,/g, '')
    .replace(/٬/g, '')
    .replace(/د\.ع|دينار|iqd/gi, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/** Map Arabic grade words (الأولى..العاشرة) or numbers to 1..10 */
const ARABIC_GRADE_WORDS: Array<[string, number]> = [
  ['العاشرة', 10], ['عاشرة', 10], ['العاشر', 10],
  ['التاسعة', 9], ['تاسعة', 9], ['التاسع', 9],
  ['الثامنة', 8], ['ثامنة', 8], ['الثامن', 8],
  ['السابعة', 7], ['سابعة', 7], ['السابع', 7],
  ['السادسة', 6], ['سادسة', 6], ['السادس', 6],
  ['الخامسة', 5], ['خامسة', 5], ['الخامس', 5],
  ['الرابعة', 4], ['رابعة', 4], ['الرابع', 4],
  ['الثالثة', 3], ['ثالثة', 3], ['الثالث', 3],
  ['الثانية', 2], ['ثانية', 2], ['الثاني', 2],
  ['الأولى', 1], ['الاولى', 1], ['أولى', 1], ['اولى', 1], ['الأول', 1], ['الاول', 1],
];

export function parseGradeNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const direct = parseFlexibleNumber(raw);
  if (direct !== null && Number.isInteger(direct) && direct >= 1 && direct <= 12) return direct;
  const norm = normalizeArabicText(String(raw));
  for (const [word, num] of ARABIC_GRADE_WORDS) {
    if (norm.includes(normalizeArabicText(word))) return num;
  }
  return null;
}

export function gradeLabel(grade: number | null | undefined): string {
  if (grade === null || grade === undefined) return '—';
  const map: Record<number, string> = {
    1: 'الأولى',
    2: 'الثانية',
    3: 'الثالثة',
    4: 'الرابعة',
    5: 'الخامسة',
    6: 'السادسة',
    7: 'السابعة',
    8: 'الثامنة',
    9: 'التاسعة',
    10: 'العاشرة',
  };
  return map[grade] ? `الدرجة ${map[grade]} (${grade})` : `الدرجة ${grade}`;
}
