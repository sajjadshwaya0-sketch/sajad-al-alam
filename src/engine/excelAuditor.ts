import * as XLSX from 'xlsx';
import type {
  AuditClassification,
  AuditIssue,
  AuditReport,
  AuditedRowSummary,
  CalculationRulesConfig,
  Employee,
  ExcelFieldKey,
  SalaryScaleVersion,
  ServiceEvent,
} from '../types';
import {
  addDays,
  addMonths,
  diffDays,
  formatDateDisplay,
  formatIQD,
  isValidISODate,
  normalizeArabicText,
  parseFlexibleDate,
  parseFlexibleNumber,
  parseGradeNumber,
  todayISO,
} from './dateUtils';
import {
  evaluateServiceImpacts,
  findScaleRow,
  getMaxStepForGrade,
  resolvePromotionTargetStep,
  resolveSalaryScaleVersion,
} from './calculationEngine';
import { generateId } from './cryptoService';

export const EXCEL_FIELD_LABELS: Record<ExcelFieldKey, string> = {
  employeeNumber: 'الرقم الوظيفي',
  fullName: 'اسم الموظف',
  institutionName: 'المؤسسة / المركز',
  departmentName: 'القسم / الوحدة',
  jobTitle: 'العنوان الوظيفي',
  certificate: 'الشهادة',
  specialization: 'الاختصاص',
  appointmentDate: 'تاريخ التعيين',
  commencementDate: 'تاريخ المباشرة',
  currentGrade: 'الدرجة الحالية',
  currentStep: 'المرحلة الحالية',
  nextStep: 'المرحلة التالية',
  nominalSalary: 'الراتب الاسمي الحالي',
  incrementAmount: 'مقدار العلاوة السنوية',
  newSalary: 'الراتب الاسمي بعد العلاوة',
  lastAllowanceDate: 'تاريخ آخر علاوة',
  allowanceDueDate: 'تاريخ استحقاق العلاوة',
  lastPromotionDate: 'تاريخ آخر ترفيع',
  promotionDueDate: 'تاريخ استحقاق الترفيع',
  targetGrade: 'الدرجة بعد الترفيع',
  targetStep: 'المرحلة بعد الترفيع',
  salaryAfterPromotion: 'الراتب الاسمي بعد الترفيع',
  serviceDurationText: 'مدة الخدمة المحتسبة',
  operationType: 'نوع المعاملة (علاوة/ترفيع)',
  orderNumber: 'رقم الأمر الإداري',
  orderDate: 'تاريخ الأمر الإداري',
  notes: 'الملاحظات',
};

const AUTO_DETECT_SYNONYMS: Record<ExcelFieldKey, string[]> = {
  employeeNumber: ['الرقم الوظيفي', 'رقم وظيفي', 'رقم الموظف', 'id', 'emp no', 'employee number', 'رقم الحاسبة'],
  fullName: ['الاسم', 'اسم الموظف', 'الاسم الرباعي', 'الاسم الكامل', 'name', 'full name'],
  institutionName: ['المؤسسة', 'المركز', 'المستشفى', 'دائرة العمل', 'اسم المؤسسة', 'institution'],
  departmentName: ['القسم', 'الوحدة', 'الشعبة', 'department'],
  jobTitle: ['العنوان الوظيفي', 'الوظيفة', 'المسمى الوظيفي', 'job title'],
  certificate: ['الشهادة', 'التحصيل الدراسي', 'certificate'],
  specialization: ['الاختصاص', 'التخصص', 'specialization'],
  appointmentDate: ['تاريخ التعيين', 'التعيين', 'appointment'],
  commencementDate: ['تاريخ المباشرة', 'المباشرة', 'commencement'],
  currentGrade: ['الدرجة الحالية', 'الدرجة', 'الدرجه', 'grade'],
  currentStep: ['المرحلة الحالية', 'المرحلة', 'المرحله', 'step'],
  nextStep: ['المرحلة التالية', 'المرحلة الجديدة', 'المرحله الجديده', 'next step'],
  nominalSalary: ['الراتب الاسمي الحالي', 'الراتب الاسمي', 'الراتب الحالي', 'الراتب', 'nominal salary'],
  incrementAmount: ['مقدار العلاوة', 'العلاوة', 'الزيادة السنوية', 'العلاوه', 'increment'],
  newSalary: ['الراتب بعد العلاوة', 'الراتب الجديد', 'الراتب الاسمي الجديد', 'new salary'],
  lastAllowanceDate: ['تاريخ آخر علاوة', 'اخر علاوة', 'آخر علاوة', 'last allowance'],
  allowanceDueDate: ['تاريخ استحقاق العلاوة', 'استحقاق العلاوة', 'موعد العلاوة', 'allowance due'],
  lastPromotionDate: ['تاريخ آخر ترفيع', 'اخر ترفيع', 'آخر ترفيع', 'last promotion'],
  promotionDueDate: ['تاريخ استحقاق الترفيع', 'استحقاق الترفيع', 'موعد الترفيع', 'promotion due'],
  targetGrade: ['الدرجة الجديدة', 'الدرجة بعد الترفيع', 'درجة الترفيع', 'target grade'],
  targetStep: ['المرحلة بعد الترفيع', 'target step'],
  salaryAfterPromotion: ['الراتب بعد الترفيع', 'راتب الترفيع', 'salary after promotion'],
  serviceDurationText: ['مدة الخدمة', 'الخدمة المحتسبة', 'service duration'],
  operationType: ['نوع المعاملة', 'نوع العملية', 'المعاملة', 'operation'],
  orderNumber: ['رقم الأمر', 'رقم الامر', 'الأمر الإداري', 'order number'],
  orderDate: ['تاريخ الأمر', 'تاريخ الامر', 'order date'],
  notes: ['ملاحظات', 'الملاحظات', 'notes'],
};

export interface ParsedWorkbookInfo {
  fileName: string;
  sheetNames: string[];
  rawRowsBySheet: Record<string, unknown[][]>;
}

export async function parseExcelFile(file: File | ArrayBuffer, fileName = 'uploaded.xlsx'): Promise<ParsedWorkbookInfo> {
  const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true, raw: false });
  const rawRowsBySheet: Record<string, unknown[][]> = {};
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    rawRowsBySheet[name] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }) as unknown[][];
  }
  return { fileName, sheetNames: wb.SheetNames, rawRowsBySheet };
}

export function columnIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function extractHeaders(rows: unknown[][], headerRowIndex1Based: number): Array<{ letter: string; index: number; label: string }> {
  const headerRow = rows[headerRowIndex1Based - 1] ?? [];
  return headerRow.map((val, idx) => ({
    letter: columnIndexToLetter(idx),
    index: idx,
    label: String(val ?? '').trim() || `عمود ${columnIndexToLetter(idx)}`,
  }));
}

/** Suggest column mapping by normalizing Arabic/English header labels */
export function autoMapColumns(headers: Array<{ letter: string; index: number; label: string }>): Partial<Record<ExcelFieldKey, string>> {
  const mapping: Partial<Record<ExcelFieldKey, string>> = {};
  const usedLetters = new Set<string>();

  for (const field of Object.keys(AUTO_DETECT_SYNONYMS) as ExcelFieldKey[]) {
    const synonyms = AUTO_DETECT_SYNONYMS[field].map(normalizeArabicText);
    // Exact match pass
    let found = headers.find((h) => !usedLetters.has(h.letter) && synonyms.includes(normalizeArabicText(h.label)));
    // Partial contains pass
    if (!found) {
      found = headers.find((h) => {
        if (usedLetters.has(h.letter)) return false;
        const normLabel = normalizeArabicText(h.label);
        if (!normLabel) return false;
        return synonyms.some((syn) => normLabel.includes(syn) || (syn.length >= 4 && syn.includes(normLabel)));
      });
    }
    if (found) {
      mapping[field] = found.letter;
      usedLetters.add(found.letter);
    }
  }
  return mapping;
}

function resolveColumnIndex(headers: Array<{ letter: string; index: number; label: string }>, ref: string | undefined): number {
  if (!ref) return -1;
  const byLetter = headers.find((h) => h.letter.toUpperCase() === ref.trim().toUpperCase());
  if (byLetter) return byLetter.index;
  const normRef = normalizeArabicText(ref);
  const byLabel = headers.find((h) => normalizeArabicText(h.label) === normRef);
  return byLabel ? byLabel.index : -1;
}

export interface AuditInput {
  fileName: string;
  mode: 'audit_only' | 'import_and_update';
  rows: unknown[][];
  headerRowIndex: number; // 1-based
  dataStartRowIndex: number; // 1-based
  columnMappings: Partial<Record<ExcelFieldKey, string>>;
  templateName?: string;
  employees: Employee[];
  scales: SalaryScaleVersion[];
  serviceEvents: ServiceEvent[];
  rules: CalculationRulesConfig;
  referenceDate?: string;
}

/**
 * Pure Comprehensive Excel Auditor
 * Re-computes every allowance and promotion independently and detects all required error types.
 * Does NOT mutate database or original file!
 */
export function runExcelAudit(input: AuditInput): AuditReport {
  const refDate = input.referenceDate && isValidISODate(input.referenceDate) ? input.referenceDate : todayISO();
  const headers = extractHeaders(input.rows, input.headerRowIndex);
  const scale = resolveSalaryScaleVersion(input.scales, refDate);

  const colIdx = {} as Record<ExcelFieldKey, number>;
  for (const k of Object.keys(EXCEL_FIELD_LABELS) as ExcelFieldKey[]) {
    colIdx[k] = resolveColumnIndex(headers, input.columnMappings[k]);
  }

  const empByNum = new Map<string, Employee>();
  const empByNormName = new Map<string, Employee[]>();
  for (const emp of input.employees) {
    empByNum.set(normalizeArabicText(emp.employeeNumber), emp);
    const nn = normalizeArabicText(emp.fullName);
    if (nn) {
      const list = empByNormName.get(nn) ?? [];
      list.push(emp);
      empByNormName.set(nn, list);
    }
  }

  const issues: AuditIssue[] = [];
  const auditedRows: AuditedRowSummary[] = [];

  const seenEmpNums = new Map<string, number>();
  const seenAllowanceOps = new Map<string, number>();
  const seenPromotionOps = new Map<string, number>();

  const getCell = (row: unknown[], key: ExcelFieldKey): unknown => {
    const idx = colIdx[key];
    return idx >= 0 && idx < row.length ? row[idx] : undefined;
  };
  const getCellStr = (row: unknown[], key: ExcelFieldKey): string => {
    const v = getCell(row, key);
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return formatDateDisplay(parseFlexibleDate(v));
    return String(v).trim();
  };

  const addIssue = (issue: Omit<AuditIssue, 'id' | 'resolution'>) => {
    issues.push({
      ...issue,
      id: generateId('iss'),
      resolution: 'pending',
    });
  };

  for (let i = input.dataStartRowIndex - 1; i < input.rows.length; i++) {
    const row = input.rows[i];
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;

    const rowNumber = i + 1;
    const rowStartIssueCount = issues.length;

    const rawRecord: Record<string, string> = {};
    for (const k of Object.keys(EXCEL_FIELD_LABELS) as ExcelFieldKey[]) {
      if (colIdx[k] >= 0) rawRecord[k] = getCellStr(row, k);
    }

    const empNum = getCellStr(row, 'employeeNumber');
    const empNumNorm = normalizeArabicText(empNum);
    const fullName = getCellStr(row, 'fullName');
    const fullNameNorm = normalizeArabicText(fullName);

    // ─── 1. Basic Data Checks ───
    if (!empNum) {
      addIssue({
        rowNumber,
        employeeNumber: '—',
        fullName: fullName || '—',
        category: 'data',
        classification: 'missing_data',
        issueType: 'الرقم الوظيفي مفقود',
        fieldKey: 'employeeNumber',
        excelValue: 'فارغ',
        calculatedValue: 'مطلوب للمطابقة',
        reason: 'لا يمكن مطابقة الموظف بدقة دون الرقم الوظيفي.',
        suggestedCorrection: 'إدخال الرقم الوظيفي الصحيح قبل الاعتماد.',
      });
    } else if (seenEmpNums.has(empNumNorm)) {
      addIssue({
        rowNumber,
        employeeNumber: empNum,
        fullName: fullName || '—',
        category: 'data',
        classification: 'confirmed_error',
        issueType: 'الرقم الوظيفي مكرر داخل الملف',
        fieldKey: 'employeeNumber',
        excelValue: empNum,
        calculatedValue: `ظهر سابقاً في الصف ${seenEmpNums.get(empNumNorm)}`,
        reason: 'تكرار الرقم الوظيفي قد يؤدي إلى صرف علاوة أو ترفيع مرتين لنفس الموظف.',
        suggestedCorrection: 'حذف أو دمج الصف المكرر والتحقق من الرقم الوظيفي الصحيح.',
      });
    } else {
      seenEmpNums.set(empNumNorm, rowNumber);
    }

    if (!fullName || fullName.split(/\s+/).filter(Boolean).length < 2) {
      addIssue({
        rowNumber,
        employeeNumber: empNum || '—',
        fullName: fullName || 'فارغ',
        category: 'data',
        classification: fullName ? 'needs_review' : 'missing_data',
        issueType: fullName ? 'اسم الموظف ناقص' : 'اسم الموظف مفقود',
        fieldKey: 'fullName',
        excelValue: fullName || 'فارغ',
        calculatedValue: 'الاسم الرباعي أو الخماسي',
        reason: 'الاسم غير مكتمل مما يصعّب التحقق الإداري ومنع التشابه.',
        suggestedCorrection: 'استكمال الاسم الرباعي أو الخماسي وفق الإضبارة.',
      });
    }

    // ─── 2. Match with System Database ───
    let matched: Employee | undefined;
    let matchMethod: AuditedRowSummary['matchMethod'] = 'unmatched';

    if (empNumNorm && empByNum.has(empNumNorm)) {
      matched = empByNum.get(empNumNorm);
      matchMethod = 'employee_number';
    } else if (fullNameNorm && empByNormName.has(fullNameNorm)) {
      const candidates = empByNormName.get(fullNameNorm)!;
      if (candidates.length === 1) {
        matched = candidates[0];
        matchMethod = 'name_only';
        addIssue({
          rowNumber,
          employeeId: matched.id,
          employeeNumber: empNum || matched.employeeNumber,
          fullName,
          category: 'data',
          classification: 'needs_review',
          issueType: 'مطابقة بالاسم فقط (الرقم الوظيفي غير مطابق)',
          fieldKey: 'employeeNumber',
          excelValue: empNum || 'فارغ',
          calculatedValue: matched.employeeNumber,
          reason: 'تم العثور على موظف بنفس الاسم لكن الرقم الوظيفي لم يطابق السجل.',
          suggestedCorrection: `التأكد أن الموظف المقصود هو نفسه وتحديث الرقم الوظيفي إلى ${matched.employeeNumber}.`,
        });
      }
    }

    if (!matched && empNum) {
      addIssue({
        rowNumber,
        employeeNumber: empNum,
        fullName: fullName || '—',
        category: 'data',
        classification: 'needs_review',
        issueType: 'موظف غير موجود في قاعدة البيانات',
        fieldKey: 'employeeNumber',
        excelValue: empNum,
        calculatedValue: 'غير مسجل بالنظام',
        reason: 'هذا الموظف موجود في ملف Excel لكنه غير مضاف في قاعدة البيانات المحلية.',
        suggestedCorrection: 'إضافة الموظف يدوياً أو استخدام وضع الاستيراد والتحديث بعد التحقق.',
      });
    }

    // Parse financial & date fields from Excel
    const excelGradeRaw = getCell(row, 'currentGrade');
    const excelGrade = parseGradeNumber(excelGradeRaw);
    const excelStepRaw = getCell(row, 'currentStep');
    const excelStep = parseFlexibleNumber(excelStepRaw);
    const excelNextStep = parseFlexibleNumber(getCell(row, 'nextStep'));
    const excelNominalSalary = parseFlexibleNumber(getCell(row, 'nominalSalary'));
    const excelIncrement = parseFlexibleNumber(getCell(row, 'incrementAmount'));
    const excelNewSalary = parseFlexibleNumber(getCell(row, 'newSalary'));

    const excelLastAllowanceRaw = getCell(row, 'lastAllowanceDate');
    const excelLastAllowance = parseFlexibleDate(excelLastAllowanceRaw);
    const excelAllowanceDueRaw = getCell(row, 'allowanceDueDate');
    const excelAllowanceDue = parseFlexibleDate(excelAllowanceDueRaw);

    const excelLastPromoRaw = getCell(row, 'lastPromotionDate');
    const excelLastPromo = parseFlexibleDate(excelLastPromoRaw);
    const excelPromoDueRaw = getCell(row, 'promotionDueDate');
    const excelPromoDue = parseFlexibleDate(excelPromoDueRaw);

    const excelTargetGrade = parseGradeNumber(getCell(row, 'targetGrade'));
    const excelTargetStep = parseFlexibleNumber(getCell(row, 'targetStep'));
    const excelSalaryAfterPromo = parseFlexibleNumber(getCell(row, 'salaryAfterPromotion'));
    const opTypeNorm = normalizeArabicText(getCellStr(row, 'operationType'));

    // Check invalid non-empty dates
    const checkDateInvalid = (raw: unknown, parsed: string | null, label: string, fieldKey: ExcelFieldKey) => {
      const hasRaw = raw !== null && raw !== undefined && String(raw).trim() !== '';
      if (hasRaw && !parsed) {
        addIssue({
          rowNumber,
          employeeId: matched?.id,
          employeeNumber: empNum || matched?.employeeNumber || '—',
          fullName: fullName || matched?.fullName || '—',
          category: 'data',
          classification: 'confirmed_error',
          issueType: `تاريخ غير صحيح (${label})`,
          fieldKey,
          excelValue: String(raw),
          calculatedValue: 'صيغة ميلادية صحيحة (يوم-شهر-سنة)',
          reason: `تعذّر تفسير قيمة «${label}» كتاريخ ميلادي صالح.`,
          suggestedCorrection: 'تصحيح التاريخ بالصيغة يوم-شهر-سنة (مثال: 15-03-2026).',
        });
      }
    };
    checkDateInvalid(excelLastAllowanceRaw, excelLastAllowance, 'تاريخ آخر علاوة', 'lastAllowanceDate');
    checkDateInvalid(excelAllowanceDueRaw, excelAllowanceDue, 'تاريخ استحقاق العلاوة', 'allowanceDueDate');
    checkDateInvalid(excelLastPromoRaw, excelLastPromo, 'تاريخ آخر ترفيع', 'lastPromotionDate');
    checkDateInvalid(excelPromoDueRaw, excelPromoDue, 'تاريخ استحقاق الترفيع', 'promotionDueDate');

    // Cross-check DB vs Excel mismatch
    if (matched) {
      if (fullName && normalizeArabicText(matched.fullName) !== fullNameNorm) {
        addIssue({
          rowNumber,
          employeeId: matched.id,
          employeeNumber: empNum,
          fullName,
          category: 'data',
          classification: 'needs_review',
          issueType: 'اختلاف الاسم بين Excel وقاعدة البيانات',
          fieldKey: 'fullName',
          excelValue: fullName,
          calculatedValue: matched.fullName,
          reason: 'الاسم الوارد في الملف يختلف عن الاسم المسجل لنفس الرقم الوظيفي في النظام.',
          suggestedCorrection: 'مراجعة الإضبارة وتوحيد الاسم.',
          proposedPatch: { fullName: matched.fullName },
        });
      }
      if (excelGrade !== null && matched.currentGrade !== null && excelGrade !== matched.currentGrade) {
        addIssue({
          rowNumber,
          employeeId: matched.id,
          employeeNumber: empNum,
          fullName: fullName || matched.fullName,
          category: 'data',
          classification: 'needs_review',
          issueType: 'اختلاف الدرجة بين Excel وقاعدة البيانات',
          fieldKey: 'currentGrade',
          excelValue: String(excelGrade),
          calculatedValue: String(matched.currentGrade),
          reason: 'الدرجة في ملف Excel لا تطابق الدرجة المسجلة في ملف الموظف.',
          suggestedCorrection: `التحقق من أحدث أمر إداري (النظام: ${matched.currentGrade}، الملف: ${excelGrade}).`,
          proposedPatch: { currentGrade: excelGrade },
        });
      }
      if (excelStep !== null && matched.currentStep !== null && Math.round(excelStep) !== matched.currentStep) {
        addIssue({
          rowNumber,
          employeeId: matched.id,
          employeeNumber: empNum,
          fullName: fullName || matched.fullName,
          category: 'data',
          classification: 'needs_review',
          issueType: 'اختلاف المرحلة بين Excel وقاعدة البيانات',
          fieldKey: 'currentStep',
          excelValue: String(excelStep),
          calculatedValue: String(matched.currentStep),
          reason: 'المرحلة في ملف Excel لا تطابق المرحلة المسجلة في النظام.',
          suggestedCorrection: `التحقق من آخر علاوة معتمدة (النظام: ${matched.currentStep}، الملف: ${excelStep}).`,
          proposedPatch: { currentStep: Math.round(excelStep) },
        });
      }
    }

    // Use Excel values where present, fallback to matched employee DB values
    const grade = excelGrade ?? matched?.currentGrade ?? null;
    const step = excelStep !== null ? Math.round(excelStep) : (matched?.currentStep ?? null);
    const empEvents = matched ? input.serviceEvents.filter((e) => e.employeeId === matched!.id) : [];

    // ─── 3. Validate Grade & Step against Salary Scale ───
    if (grade !== null && scale) {
      const gradeExists = scale.rows.some((r) => r.grade === grade);
      if (!gradeExists) {
        addIssue({
          rowNumber,
          employeeId: matched?.id,
          employeeNumber: empNum || '—',
          fullName: fullName || matched?.fullName || '—',
          category: 'data',
          classification: 'confirmed_error',
          issueType: 'درجة غير موجودة في جدول الرواتب',
          fieldKey: 'currentGrade',
          excelValue: String(grade),
          calculatedValue: 'غير مدرجة في الجدول المعتمد',
          reason: `الدرجة (${grade}) غير معرفة ضمن جدول الرواتب «${scale.name}».`,
          suggestedCorrection: 'التحقق من رقم الدرجة أو استكمال جدول الرواتب الرسمي.',
        });
      } else if (step !== null) {
        const scaleRow = findScaleRow(scale, grade, step);
        if (!scaleRow) {
          addIssue({
            rowNumber,
            employeeId: matched?.id,
            employeeNumber: empNum || '—',
            fullName: fullName || matched?.fullName || '—',
            category: 'data',
            classification: 'confirmed_error',
            issueType: 'مرحلة غير متوافقة مع الدرجة',
            fieldKey: 'currentStep',
            excelValue: `درجة ${grade} / مرحلة ${step}`,
            calculatedValue: `الحد الأقصى للدرجة: ${getMaxStepForGrade(scale, grade) ?? '—'}`,
            reason: `المرحلة (${step}) غير موجودة للدرجة (${grade}) في جدول الرواتب المعتمد.`,
            suggestedCorrection: 'تصحيح المرحلة بما يطابق جدول الرواتب.',
          });
        } else {
          // Validate current nominal salary
          if (excelNominalSalary !== null && Math.round(excelNominalSalary) !== Math.round(scaleRow.nominalSalary)) {
            addIssue({
              rowNumber,
              employeeId: matched?.id,
              employeeNumber: empNum || '—',
              fullName: fullName || matched?.fullName || '—',
              category: 'allowance',
              classification: 'confirmed_error',
              issueType: 'خطأ في الراتب الاسمي الحالي',
              fieldKey: 'nominalSalary',
              excelValue: formatIQD(excelNominalSalary),
              calculatedValue: formatIQD(scaleRow.nominalSalary),
              reason: `الراتب الاسمي في الملف لا يطابق جدول الرواتب للدرجة ${grade} المرحلة ${step}.`,
              suggestedCorrection: `تعديل الراتب الاسمي إلى ${formatIQD(scaleRow.nominalSalary)}.`,
              proposedPatch: { nominalSalary: scaleRow.nominalSalary },
            });
          }

          // ─── 4. Allowance Audit ───
          const looksLikeAllowance =
            opTypeNorm.includes('علاو') ||
            excelNextStep !== null ||
            excelIncrement !== null ||
            excelNewSalary !== null ||
            excelAllowanceDue !== null;

          if (looksLikeAllowance) {
            const maxStep = getMaxStepForGrade(scale, grade);
            const expectedNextStep = maxStep !== null && step >= maxStep ? null : step + 1;

            if (excelNextStep !== null && expectedNextStep !== null && Math.round(excelNextStep) !== expectedNextStep) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'allowance',
                classification: 'confirmed_error',
                issueType: 'خطأ في المرحلة التالية',
                fieldKey: 'nextStep',
                excelValue: String(excelNextStep),
                calculatedValue: String(expectedNextStep),
                reason: `بعد المرحلة ${step} يجب أن تكون المرحلة التالية ${expectedNextStep} وليس ${excelNextStep}.`,
                suggestedCorrection: `تعديل المرحلة التالية إلى ${expectedNextStep}.`,
              });
            }

            if (excelIncrement !== null && Math.round(excelIncrement) !== Math.round(scaleRow.annualIncrement)) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'allowance',
                classification: 'confirmed_error',
                issueType: 'خطأ في مقدار العلاوة السنوية',
                fieldKey: 'incrementAmount',
                excelValue: formatIQD(excelIncrement),
                calculatedValue: formatIQD(scaleRow.annualIncrement),
                reason: `مقدار العلاوة للدرجة ${grade} حسب الجدول هو ${formatIQD(scaleRow.annualIncrement)}.`,
                suggestedCorrection: `تعديل مقدار العلاوة إلى ${formatIQD(scaleRow.annualIncrement)}.`,
              });
            }

            const expectedNextRow = expectedNextStep !== null ? findScaleRow(scale, grade, expectedNextStep) : null;
            const expectedAfterAllowance = expectedNextRow
              ? expectedNextRow.nominalSalary
              : scaleRow.salaryAfterAllowance || scaleRow.nominalSalary + scaleRow.annualIncrement;

            if (excelNewSalary !== null && Math.round(excelNewSalary) !== Math.round(expectedAfterAllowance)) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'allowance',
                classification: 'confirmed_error',
                issueType: 'خطأ في الراتب الاسمي بعد العلاوة',
                fieldKey: 'newSalary',
                excelValue: formatIQD(excelNewSalary),
                calculatedValue: formatIQD(expectedAfterAllowance),
                reason: `الناتج الصحيح للراتب بعد العلاوة هو ${formatIQD(expectedAfterAllowance)}.`,
                suggestedCorrection: `تعديل الراتب بعد العلاوة إلى ${formatIQD(expectedAfterAllowance)}.`,
                proposedPatch: { nominalSalary: expectedAfterAllowance },
              });
            }

            // Allowance due date & premature allowance check
            const baseAllowanceDate =
              excelLastAllowance ??
              matched?.lastAllowanceDate ??
              matched?.lastPromotionDate ??
              matched?.commencementDate ??
              matched?.appointmentDate;

            if (baseAllowanceDate && input.rules.allowanceCycleMonths) {
              const rawDue = addMonths(baseAllowanceDate, input.rules.allowanceCycleMonths);
              const impact = evaluateServiceImpacts(
                empEvents,
                input.rules,
                baseAllowanceDate,
                excelAllowanceDue && excelAllowanceDue > rawDue ? excelAllowanceDue : rawDue,
                'allowance',
              );
              const expectedDue = addDays(rawDue, impact.delayDays - impact.advanceDays);

              // Check duplicate allowance in same cycle
              if (empNumNorm) {
                const dupKey = `${empNumNorm}__${expectedDue.slice(0, 7)}`;
                if (seenAllowanceOps.has(dupKey)) {
                  addIssue({
                    rowNumber,
                    employeeId: matched?.id,
                    employeeNumber: empNum,
                    fullName: fullName || matched?.fullName || '—',
                    category: 'allowance',
                    classification: 'confirmed_error',
                    issueType: 'تكرار العلاوة لنفس الاستحقاق',
                    fieldKey: 'allowanceDueDate',
                    excelValue: formatDateDisplay(excelAllowanceDue || expectedDue),
                    calculatedValue: `مكرر مع الصف ${seenAllowanceOps.get(dupKey)}`,
                    reason: 'تم رصد عمليتي علاوة متكررتين لنفس الموظف ونفس شهر الاستحقاق.',
                    suggestedCorrection: 'حذف العملية المكررة من الكشف.',
                  });
                } else {
                  seenAllowanceOps.set(dupKey, rowNumber);
                }
              }

              if (excelAllowanceDue && excelAllowanceDue !== expectedDue) {
                const deltaDays = diffDays(excelAllowanceDue, expectedDue);
                const isPremature = deltaDays > 0;
                const causedByEvents = impact.delayDays > 0 && excelAllowanceDue === rawDue;
                addIssue({
                  rowNumber,
                  employeeId: matched?.id,
                  employeeNumber: empNum || '—',
                  fullName: fullName || matched?.fullName || '—',
                  category: 'allowance',
                  classification: 'confirmed_error',
                  issueType: causedByEvents
                    ? 'عدم مراعاة فترات الخدمة والإجازات المؤثرة في العلاوة'
                    : isPremature
                      ? 'احتساب العلاوة قبل موعد الاستحقاق'
                      : 'خطأ في تاريخ استحقاق العلاوة',
                  fieldKey: 'allowanceDueDate',
                  excelValue: formatDateDisplay(excelAllowanceDue),
                  calculatedValue: formatDateDisplay(expectedDue),
                  reason: causedByEvents
                    ? `التاريخ في الملف (${formatDateDisplay(excelAllowanceDue)}) لم يحتسب تأجيل الخدمة الموثق (+${impact.delayDays} يوم).`
                    : `الفرق عن التاريخ المحسوب (${formatDateDisplay(expectedDue)}) هو ${Math.abs(deltaDays)} يوم${isPremature ? ' (قبل الموعد)' : ' (بعد الموعد)'}.`,
                  suggestedCorrection: `تعديل تاريخ استحقاق العلاوة إلى ${formatDateDisplay(expectedDue)}.`,
                  proposedPatch: { nextAllowanceDate: expectedDue },
                });
              } else if (!excelAllowanceDue && opTypeNorm.includes('علاو')) {
                addIssue({
                  rowNumber,
                  employeeId: matched?.id,
                  employeeNumber: empNum || '—',
                  fullName: fullName || matched?.fullName || '—',
                  category: 'allowance',
                  classification: 'missing_data',
                  issueType: 'تاريخ استحقاق العلاوة مفقود',
                  fieldKey: 'allowanceDueDate',
                  excelValue: 'فارغ',
                  calculatedValue: formatDateDisplay(expectedDue),
                  reason: 'لم يتم ذكر تاريخ استحقاق العلاوة في الكشف.',
                  suggestedCorrection: `التاريخ المحسوب هو ${formatDateDisplay(expectedDue)}؛ يرجى التحقق وإضافته.`,
                });
              }
            } else if (excelAllowanceDue && !input.rules.allowanceCycleMonths) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'allowance',
                classification: 'missing_data',
                issueType: 'تعذر التحقق من تاريخ العلاوة (دورة العلاوة غير مضبوطة)',
                fieldKey: 'allowanceDueDate',
                excelValue: formatDateDisplay(excelAllowanceDue),
                calculatedValue: 'غير معرّف في الإعدادات',
                reason: 'يرجى ضبط دورة العلاوة السنوية في إعدادات القواعد لإجراء التدقيق الزمني.',
                suggestedCorrection: 'افتح صفحة جداول الرواتب والقواعد لضبط دورة العلاوة.',
              });
            }
          }

          // ─── 5. Promotion Audit ───
          const looksLikePromotion =
            opTypeNorm.includes('ترفيع') ||
            excelTargetGrade !== null ||
            excelSalaryAfterPromo !== null ||
            excelPromoDue !== null;

          if (looksLikePromotion) {
            const expectedTargetGrade = grade > 1 ? grade - 1 : null;
            if (excelTargetGrade !== null && expectedTargetGrade !== null && excelTargetGrade !== expectedTargetGrade) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'promotion',
                classification: 'confirmed_error',
                issueType: 'اختيار درجة ترفيع غير صحيحة',
                fieldKey: 'targetGrade',
                excelValue: String(excelTargetGrade),
                calculatedValue: String(expectedTargetGrade),
                reason: `الترفيع من الدرجة ${grade} يجب أن يكون إلى الدرجة ${expectedTargetGrade}.`,
                suggestedCorrection: `تصحيح الدرجة المستهدفة إلى ${expectedTargetGrade}.`,
              });
            }

            if (excelTargetGrade !== null && grade === 1) {
              addIssue({
                rowNumber,
                employeeId: matched?.id,
                employeeNumber: empNum || '—',
                fullName: fullName || matched?.fullName || '—',
                category: 'promotion',
                classification: 'confirmed_error',
                issueType: 'محاولة ترفيع من الدرجة الأولى',
                fieldKey: 'targetGrade',
                excelValue: String(excelTargetGrade),
                calculatedValue: 'غير ممكن',
                reason: 'الموظف في الدرجة الأولى (أعلى درجة).',
                suggestedCorrection: 'إزالة المعاملة ومراجعة ملف الموظف.',
              });
            }

            if (expectedTargetGrade !== null) {
              const gradeRule = input.rules.promotionGradeRules.find((r) => r.fromGrade === grade);
              const expectedTargetStep = resolvePromotionTargetStep(
                scale,
                scaleRow.nominalSalary,
                step,
                expectedTargetGrade,
                gradeRule?.stepRule ?? 'nearest_higher_salary',
              );

              if (excelTargetStep !== null && expectedTargetStep !== null && Math.round(excelTargetStep) !== expectedTargetStep) {
                addIssue({
                  rowNumber,
                  employeeId: matched?.id,
                  employeeNumber: empNum || '—',
                  fullName: fullName || matched?.fullName || '—',
                  category: 'promotion',
                  classification: 'confirmed_error',
                  issueType: 'خطأ في المرحلة بعد الترفيع',
                  fieldKey: 'targetStep',
                  excelValue: String(excelTargetStep),
                  calculatedValue: String(expectedTargetStep),
                  reason: `وفق قاعدة الترفيع المعتمدة، المرحلة المتوقعة في الدرجة ${expectedTargetGrade} هي ${expectedTargetStep}.`,
                  suggestedCorrection: `تعديل المرحلة بعد الترفيع إلى ${expectedTargetStep}.`,
                });
              }

              const targetRow = expectedTargetStep !== null ? findScaleRow(scale, expectedTargetGrade, expectedTargetStep) : null;
              if (excelSalaryAfterPromo !== null && targetRow && Math.round(excelSalaryAfterPromo) !== Math.round(targetRow.nominalSalary)) {
                addIssue({
                  rowNumber,
                  employeeId: matched?.id,
                  employeeNumber: empNum || '—',
                  fullName: fullName || matched?.fullName || '—',
                  category: 'promotion',
                  classification: 'confirmed_error',
                  issueType: 'خطأ في الراتب الاسمي بعد الترفيع',
                  fieldKey: 'salaryAfterPromotion',
                  excelValue: formatIQD(excelSalaryAfterPromo),
                  calculatedValue: formatIQD(targetRow.nominalSalary),
                  reason: `الراتب الاسمي للدرجة ${expectedTargetGrade} المرحلة ${expectedTargetStep} في الجدول هو ${formatIQD(targetRow.nominalSalary)}.`,
                  suggestedCorrection: `تصحيح الراتب بعد الترفيع إلى ${formatIQD(targetRow.nominalSalary)}.`,
                });
              }

              const basePromoDate =
                excelLastPromo ?? matched?.lastPromotionDate ?? matched?.commencementDate ?? matched?.appointmentDate;

              if (basePromoDate && gradeRule?.requiredYears) {
                const rawPromoDue = addMonths(basePromoDate, Math.round(gradeRule.requiredYears * 12));
                const promoImpact = evaluateServiceImpacts(
                  empEvents,
                  input.rules,
                  basePromoDate,
                  excelPromoDue && excelPromoDue > rawPromoDue ? excelPromoDue : rawPromoDue,
                  'promotion',
                );
                const expectedPromoDue = addDays(rawPromoDue, promoImpact.delayDays - promoImpact.advanceDays);

                if (empNumNorm) {
                  const pKey = `${empNumNorm}__G${expectedTargetGrade}`;
                  if (seenPromotionOps.has(pKey)) {
                    addIssue({
                      rowNumber,
                      employeeId: matched?.id,
                      employeeNumber: empNum,
                      fullName: fullName || matched?.fullName || '—',
                      category: 'promotion',
                      classification: 'confirmed_error',
                      issueType: 'تكرار الترفيع لنفس الدرجة',
                      fieldKey: 'targetGrade',
                      excelValue: String(expectedTargetGrade),
                      calculatedValue: `مكرر مع الصف ${seenPromotionOps.get(pKey)}`,
                      reason: 'رُصد ترفيع مكرر لنفس الموظف ونفس الدرجة المستهدفة.',
                      suggestedCorrection: 'حذف السجل المكرر.',
                    });
                  } else {
                    seenPromotionOps.set(pKey, rowNumber);
                  }
                }

                if (excelPromoDue && excelPromoDue !== expectedPromoDue) {
                  const delta = diffDays(excelPromoDue, expectedPromoDue);
                  const premature = delta > 0;
                  const missedLeaves = promoImpact.delayDays > 0 && excelPromoDue === rawPromoDue;
                  addIssue({
                    rowNumber,
                    employeeId: matched?.id,
                    employeeNumber: empNum || '—',
                    fullName: fullName || matched?.fullName || '—',
                    category: 'promotion',
                    classification: 'confirmed_error',
                    issueType: missedLeaves
                      ? 'عدم مراعاة الإجازات أو الانقطاعات المؤثرة في الترفيع'
                      : premature
                        ? 'ترفيع قبل اكتمال المدة المطلوبة'
                        : 'خطأ في تاريخ استحقاق الترفيع',
                    fieldKey: 'promotionDueDate',
                    excelValue: formatDateDisplay(excelPromoDue),
                    calculatedValue: formatDateDisplay(expectedPromoDue),
                    reason: missedLeaves
                      ? `لم يحتسب الملف تأجيل الخدمة الموثق (+${promoImpact.delayDays} يوم).`
                      : `التاريخ في الملف يختلف بـ ${Math.abs(delta)} يوم عن الموعد المحسوب (${formatDateDisplay(expectedPromoDue)}).`,
                    suggestedCorrection: `تعديل تاريخ استحقاق الترفيع إلى ${formatDateDisplay(expectedPromoDue)}.`,
                    proposedPatch: { expectedPromotionDate: expectedPromoDue },
                  });
                }

                if (promoImpact.blocked) {
                  addIssue({
                    rowNumber,
                    employeeId: matched?.id,
                    employeeNumber: empNum || '—',
                    fullName: fullName || matched?.fullName || '—',
                    category: 'promotion',
                    classification: 'needs_review',
                    issueType: 'وجود مانع استحقاق موثق للترفيع',
                    fieldKey: 'promotionDueDate',
                    excelValue: formatDateDisplay(excelPromoDue),
                    calculatedValue: 'مانع نشط',
                    reason: promoImpact.blockReason || 'يوجد حدث مانع للترفيع في سجل الخدمة.',
                    suggestedCorrection: 'مراجعة سجل الخدمة والعقوبات قبل اعتماد الترفيع.',
                  });
                }
              } else if (excelPromoDue && !gradeRule?.requiredYears) {
                addIssue({
                  rowNumber,
                  employeeId: matched?.id,
                  employeeNumber: empNum || '—',
                  fullName: fullName || matched?.fullName || '—',
                  category: 'promotion',
                  classification: 'missing_data',
                  issueType: 'تعذر التحقق من مدة الترفيع (القاعدة غير مضبوطة)',
                  fieldKey: 'promotionDueDate',
                  excelValue: formatDateDisplay(excelPromoDue),
                  calculatedValue: 'غير معرّفة',
                  reason: `لم تُضبط مدة الترفيع من الدرجة ${grade} إلى ${expectedTargetGrade} في إعدادات النظام.`,
                  suggestedCorrection: 'ضبط مدد الترفيع الرسمية في صفحة جداول الرواتب والقواعد.',
                });
              }
            }
          }

          // Conflicting dates between allowance and promotion
          if (excelLastAllowance && excelAllowanceDue && excelAllowanceDue <= excelLastAllowance) {
            addIssue({
              rowNumber,
              employeeId: matched?.id,
              employeeNumber: empNum || '—',
              fullName: fullName || matched?.fullName || '—',
              category: 'promotion',
              classification: 'confirmed_error',
              issueType: 'تعارض التواريخ بين العمليات',
              fieldKey: 'allowanceDueDate',
              excelValue: `آخر علاوة: ${formatDateDisplay(excelLastAllowance)} / الاستحقاق: ${formatDateDisplay(excelAllowanceDue)}`,
              calculatedValue: 'تاريخ الاستحقاق يجب أن يكون بعد تاريخ آخر علاوة',
              reason: 'تاريخ الاستحقاق أقل من أو يساوي تاريخ آخر علاوة.',
              suggestedCorrection: 'تصحيح أحد التاريخين.',
            });
          }
          if (excelLastPromo && excelPromoDue && excelPromoDue <= excelLastPromo) {
            addIssue({
              rowNumber,
              employeeId: matched?.id,
              employeeNumber: empNum || '—',
              fullName: fullName || matched?.fullName || '—',
              category: 'promotion',
              classification: 'confirmed_error',
              issueType: 'تعارض التواريخ بين عمليات الترفيع',
              fieldKey: 'promotionDueDate',
              excelValue: `آخر ترفيع: ${formatDateDisplay(excelLastPromo)} / الاستحقاق: ${formatDateDisplay(excelPromoDue)}`,
              calculatedValue: 'تاريخ الاستحقاق يجب أن يكون بعد تاريخ آخر ترفيع',
              reason: 'تاريخ استحقاق الترفيع أقل من أو يساوي تاريخ آخر ترفيع.',
              suggestedCorrection: 'تصحيح أحد التاريخين.',
            });
          }
        }
      }
    } else if (!scale) {
      addIssue({
        rowNumber,
        employeeId: matched?.id,
        employeeNumber: empNum || '—',
        fullName: fullName || matched?.fullName || '—',
        category: 'data',
        classification: 'missing_data',
        issueType: 'جدول الرواتب غير متوفر للفحص المالي',
        fieldKey: 'nominalSalary',
        excelValue: formatIQD(excelNominalSalary),
        calculatedValue: 'يتطلب جدول رواتب معتمد',
        reason: 'لا يمكن الجزم بصحة الرواتب أو العلاوات دون جدول رواتب نافذ في النظام.',
        suggestedCorrection: 'أدخل أو استورد جدول الرواتب الرسمي ثم أعد التدقيق.',
      });
    } else if (grade === null) {
      addIssue({
        rowNumber,
        employeeId: matched?.id,
        employeeNumber: empNum || '—',
        fullName: fullName || matched?.fullName || '—',
        category: 'data',
        classification: 'missing_data',
        issueType: 'الدرجة الوظيفية غير محددة',
        fieldKey: 'currentGrade',
        excelValue: String(excelGradeRaw ?? 'فارغ'),
        calculatedValue: 'الدرجة 1-10',
        reason: 'الدرجة الوظيفية مطلوبة للتحقق من الراتب والعلاوة والترفيع.',
        suggestedCorrection: 'إضافة الدرجة الوظيفية في الملف.',
      });
    }

    const rowIssues = issues.slice(rowStartIssueCount);
    let classification: AuditClassification = 'valid_checked';
    if (rowIssues.some((x) => x.classification === 'confirmed_error')) classification = 'confirmed_error';
    else if (rowIssues.some((x) => x.classification === 'missing_data')) classification = 'missing_data';
    else if (rowIssues.some((x) => x.classification === 'needs_review')) classification = 'needs_review';

    auditedRows.push({
      rowNumber,
      employeeNumber: empNum || '—',
      fullName: fullName || matched?.fullName || '—',
      matchedEmployeeId: matched?.id,
      matchMethod,
      classification,
      issueCount: rowIssues.length,
      raw: rawRecord,
    });
  }

  return {
    id: generateId('aud'),
    fileName: input.fileName,
    mode: input.mode,
    templateName: input.templateName,
    scaleVersionName: scale?.name,
    executedAt: new Date().toISOString(),
    totalRows: auditedRows.length,
    validCheckedCount: auditedRows.filter((r) => r.classification === 'valid_checked').length,
    confirmedErrorCount: auditedRows.filter((r) => r.classification === 'confirmed_error').length,
    needsReviewCount: auditedRows.filter((r) => r.classification === 'needs_review').length,
    missingDataCount: auditedRows.filter((r) => r.classification === 'missing_data').length,
    issues,
    rows: auditedRows,
    notes: scale
      ? `تم التدقيق وفق جدول الرواتب «${scale.name}» والقواعد المضبوطة حالياً في النظام. التصنيف «صحيحة وفق الفحوص المنفذة» لا يعني الصحة المطلقة للبيانات غير المشمولة في الملف.`
      : 'تنبيه: لم يتوفر جدول رواتب معتمد نافذ، لذا اقتصرت الفحوص على سلامة البيانات الأساسية.',
  };
}
