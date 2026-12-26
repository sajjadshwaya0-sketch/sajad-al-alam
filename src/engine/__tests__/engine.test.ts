import { describe, expect, it } from 'vitest';
import {
  calculateAllowance,
  calculatePromotion,
  resolveSalaryScaleVersion,
} from '../calculationEngine';
import {
  addMonths,
  formatDateDisplay,
  normalizeArabicText,
  parseFlexibleDate,
  parseGradeNumber,
} from '../dateUtils';
import { autoMapColumns, extractHeaders, runExcelAudit } from '../excelAuditor';
import { decryptText, encryptText, hashPassword, sha256Hex, verifyPassword } from '../cryptoService';
import type {
  CalculationRulesConfig,
  Employee,
  SalaryScaleVersion,
  ServiceEvent,
} from '../../types';
import { createDefaultRulesConfig } from '../../db/database';

function makeTestScale(id: string, from: string, to: string | undefined, multiplier = 1): SalaryScaleVersion {
  const rows = [];
  for (let g = 10; g >= 1; g--) {
    const base = (11 - g) * 100_000 * multiplier;
    const inc = g <= 5 ? 10_000 * multiplier : 5_000 * multiplier;
    for (let s = 1; s <= 11; s++) {
      rows.push({
        grade: g,
        step: s,
        nominalSalary: base + (s - 1) * inc,
        annualIncrement: inc,
        salaryAfterAllowance: base + s * inc,
      });
    }
  }
  return {
    id,
    name: `جدول اختبار ${id}`,
    effectiveFrom: from,
    effectiveTo: to,
    isLocked: false,
    isActive: true,
    rows,
    createdAt: '2020-01-01T00:00:00Z',
    updatedAt: '2020-01-01T00:00:00Z',
    revision: 1,
  };
}

function makeConfiguredRules(): CalculationRulesConfig {
  const base = createDefaultRulesConfig();
  return {
    ...base,
    allowanceCycleMonths: 12,
    defaultMaxStep: 11,
    promotionGradeRules: base.promotionGradeRules.map((r) => ({ ...r, requiredYears: 4 })),
    eventImpactRules: base.eventImpactRules.map((er) =>
      er.eventType === 'unpaid_leave'
        ? {
            ...er,
            isConfigured: true,
            allowanceEffect: 'delay_days',
            promotionEffect: 'delay_days',
            allowanceValue: 1,
            promotionValue: 1,
            requiresOrderRef: true,
          }
        : er.eventType === 'penalty'
          ? {
              ...er,
              isConfigured: true,
              allowanceEffect: 'fixed_months_delay',
              promotionEffect: 'block',
              allowanceValue: 6,
              promotionValue: 0,
              requiresOrderRef: true,
            }
          : er,
    ),
    rulesConfirmed: true,
  };
}

function makeEmployee(overrides: Partial<Employee> = {}): Employee {
  return {
    id: 'emp_1',
    employeeNumber: '1001',
    fullName: 'أحمد علي كريم حسن',
    directorate: 'دائرة الصحة',
    healthSector: 'قطاع الاعلام',
    institutionId: 'inst_1',
    currentGrade: 6,
    currentStep: 3,
    nominalSalary: 510_000,
    lastAllowanceDate: '2025-05-10',
    lastPromotionDate: '2022-05-10',
    status: 'active',
    createdAt: '2020-01-01T00:00:00Z',
    updatedAt: '2020-01-01T00:00:00Z',
    revision: 1,
    ...overrides,
  };
}

describe('Date & Arabic Text Utilities', () => {
  it('parses DD-MM-YYYY, YYYY/MM/DD, Arabic digits, and Excel serial dates', () => {
    expect(parseFlexibleDate('15-03-2026')).toBe('2026-03-15');
    expect(parseFlexibleDate('١٥/٠٣/٢٠٢٦')).toBe('2026-03-15');
    expect(parseFlexibleDate('2026/01/05')).toBe('2026-01-05');
    expect(parseFlexibleDate(46000)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatDateDisplay('2026-12-23', 'DD-MM-YYYY')).toBe('23-12-2026');
  });

  it('clamps end-of-month safely including leap years', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29'); // leap year
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
  });

  it('normalizes Arabic names and parses grade words', () => {
    expect(normalizeArabicText('أحمد إبراهيم فاطمة')).toBe(normalizeArabicText('احمد ابراهيم فاطمه'));
    expect(parseGradeNumber('السادسة')).toBe(6);
    expect(parseGradeNumber('الدرجة الأولى')).toBe(1);
    expect(parseGradeNumber('4')).toBe(4);
  });
});

describe('Independent Calculation Engine', () => {
  it('calculates annual allowance progression and financial increment accurately', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const rules = makeConfiguredRules();
    const emp = makeEmployee({ currentGrade: 6, currentStep: 3, nominalSalary: 510_000, lastAllowanceDate: '2025-05-10' });

    const res = calculateAllowance(emp, [scale], [], rules, '2026-05-10');
    expect(res.nextStep).toBe(4);
    expect(res.currentSalary).toBe(510_000);
    expect(res.annualIncrement).toBe(5_000);
    expect(res.nextSalary).toBe(515_000);
    expect(res.adjustedDueDate).toBe('2026-05-10');
    expect(res.status).toBe('due_now');
    expect(res.canApprove).toBe(true);
  });

  it('delays due date for documented unpaid leave ONLY when rule is configured', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const emp = makeEmployee({ lastAllowanceDate: '2025-05-10' });
    const leaveEvent: ServiceEvent = {
      id: 'ev_1',
      employeeId: emp.id,
      type: 'unpaid_leave',
      title: 'إجازة بدون راتب',
      startDate: '2025-08-01',
      endDate: '2025-08-20',
      days: 20,
      orderNumber: '991',
      createdAt: '2025-08-01T00:00:00Z',
      updatedAt: '2025-08-01T00:00:00Z',
      revision: 1,
    };

    // Unconfigured default rules MUST NOT auto-deduct!
    const defaultRules = { ...createDefaultRulesConfig(), allowanceCycleMonths: 12 };
    const resUnconf = calculateAllowance(emp, [scale], [leaveEvent], defaultRules, '2026-05-15');
    expect(resUnconf.delayDays).toBe(0);
    expect(resUnconf.adjustedDueDate).toBe('2026-05-10');

    // Configured rule delays by 20 days
    const confRules = makeConfiguredRules();
    const resConf = calculateAllowance(emp, [scale], [leaveEvent], confRules, '2026-05-15');
    expect(resConf.delayDays).toBe(20);
    expect(resConf.adjustedDueDate).toBe('2026-05-30');
    expect(resConf.canApprove).toBe(false);
  });

  it('never treats passing 4 years as automatic promotion approval', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const rules = makeConfiguredRules();
    const emp = makeEmployee({ currentGrade: 6, currentStep: 3, lastPromotionDate: '2022-05-10' });

    const res = calculatePromotion(emp, [scale], [], rules, '2026-05-15');
    expect(res.targetGrade).toBe(5);
    expect(res.statusCode).toBe('preliminary_due');
    expect(res.canApprove).toBe(false); // Must check conditions first!

    // Once all conditions checked explicitly -> conditions_met & canApprove
    const allChecked: Record<string, boolean> = {};
    for (const c of res.requiredConditions) allChecked[c] = true;
    const resChecked = calculatePromotion(emp, [scale], [], rules, '2026-05-15', {
      id: emp.id,
      employeeId: emp.id,
      checkedConditions: allChecked,
      updatedAt: '2026-05-15T00:00:00Z',
    });
    expect(resChecked.statusCode).toBe('conditions_met');
    expect(resChecked.canApprove).toBe(true);
  });

  it('resolves historical salary scale versions by effective date without altering past history', () => {
    const oldScale = makeTestScale('old_2020', '2020-01-01', '2024-12-31', 1);
    const newScale = makeTestScale('new_2025', '2025-01-01', undefined, 2);

    expect(resolveSalaryScaleVersion([oldScale, newScale], '2023-06-01')?.id).toBe('old_2020');
    expect(resolveSalaryScaleVersion([oldScale, newScale], '2026-01-01')?.id).toBe('new_2025');

    const emp = makeEmployee({ currentGrade: 6, currentStep: 1, lastAllowanceDate: '2022-01-01' });
    const rules = makeConfiguredRules();
    expect(calculateAllowance(emp, [oldScale, newScale], [], rules, '2023-01-01').currentSalary).toBe(500_000);
    expect(calculateAllowance(emp, [oldScale, newScale], [], rules, '2026-01-01').currentSalary).toBe(1_000_000);
  });

  it('returns incomplete_data / missing_rules instead of inventing defaults', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const empMissing = makeEmployee({
      lastAllowanceDate: undefined,
      lastPromotionDate: undefined,
      commencementDate: undefined,
      appointmentDate: undefined,
    });
    const res = calculateAllowance(empMissing, [scale], [], makeConfiguredRules(), '2026-05-10');
    expect(res.status).toBe('incomplete_data');
    expect(res.canApprove).toBe(false);

    const resNoRules = calculateAllowance(makeEmployee(), [scale], [], createDefaultRulesConfig(), '2026-05-10');
    expect(resNoRules.status).toBe('missing_rules');
  });
});

describe('Smart Excel Auditor', () => {
  it('detects allowance, promotion, duplicate, premature, and mismatch errors', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const rules = makeConfiguredRules();
    const emp1 = makeEmployee({ id: 'e1', employeeNumber: '1001', fullName: 'أحمد علي كريم', currentGrade: 6, currentStep: 3, nominalSalary: 510_000, lastAllowanceDate: '2025-05-10', lastPromotionDate: '2022-05-10' });
    const emp2 = makeEmployee({ id: 'e2', employeeNumber: '1002', fullName: 'زينب مهدي جاسم', currentGrade: 7, currentStep: 2, nominalSalary: 405_000, lastAllowanceDate: '2025-05-10', lastPromotionDate: '2024-01-01' });

    const header = ['الرقم الوظيفي', 'اسم الموظف', 'نوع المعاملة', 'الدرجة الحالية', 'المرحلة الحالية', 'المرحلة التالية', 'الراتب الاسمي', 'مقدار العلاوة', 'الراتب بعد العلاوة', 'تاريخ آخر علاوة', 'تاريخ استحقاق العلاوة', 'الدرجة الجديدة', 'تاريخ استحقاق الترفيع'];
    const rows = [
      header,
      // Row 2: wrong increment (9000 instead of 5000) & wrong new salary & premature allowance
      ['1001', 'أحمد علي كريم', 'علاوة', 6, 3, 4, 510000, 9000, 519000, '10-05-2025', '01-05-2026', '', ''],
      // Row 3: duplicate employee number 1001
      ['1001', 'أحمد علي كريم', 'علاوة', 6, 3, 4, 510000, 5000, 515000, '10-05-2025', '10-05-2026', '', ''],
      // Row 4: promotion to wrong grade (4 instead of 6) & premature promotion (2026 instead of 2028)
      ['1002', 'زينب مهدي جاسم', 'ترفيع', 7, 2, '', 405000, '', '', '', '', 4, '01-01-2026'],
    ];

    const mappings = autoMapColumns(extractHeaders(rows, 1));
    const report = runExcelAudit({
      fileName: 'test-audit.xlsx',
      mode: 'audit_only',
      rows,
      headerRowIndex: 1,
      dataStartRowIndex: 2,
      columnMappings: mappings,
      employees: [emp1, emp2],
      scales: [scale],
      serviceEvents: [],
      rules,
      referenceDate: '2026-05-10',
    });

    expect(report.totalRows).toBe(3);
    expect(report.confirmedErrorCount).toBe(3);
    const issueTypes = report.issues.map((i) => i.issueType);
    expect(issueTypes.some((t) => t.includes('مقدار العلاوة'))).toBe(true);
    expect(issueTypes.some((t) => t.includes('قبل موعد الاستحقاق'))).toBe(true);
    expect(issueTypes.some((t) => t.includes('مكرر'))).toBe(true);
    expect(issueTypes.some((t) => t.includes('درجة ترفيع غير صحيحة'))).toBe(true);
    expect(issueTypes.some((t) => t.includes('قبل اكتمال المدة'))).toBe(true);
  });

  it('audits a large 1,000-row Excel dataset swiftly without errors', () => {
    const scale = makeTestScale('v1', '2020-01-01', undefined, 1);
    const rules = makeConfiguredRules();
    const emps: Employee[] = [];
    const header = ['الرقم الوظيفي', 'اسم الموظف', 'نوع المعاملة', 'الدرجة الحالية', 'المرحلة الحالية', 'المرحلة التالية', 'الراتب الاسمي', 'مقدار العلاوة', 'الراتب بعد العلاوة', 'تاريخ آخر علاوة', 'تاريخ استحقاق العلاوة'];
    const rows: unknown[][] = [header];

    for (let i = 1; i <= 1000; i++) {
      const emp = makeEmployee({
        id: `e_${i}`,
        employeeNumber: String(10000 + i),
        fullName: `موظف اختبار رقم ${i}`,
        currentGrade: 6,
        currentStep: 2,
        nominalSalary: 505_000,
        lastAllowanceDate: '2025-01-01',
      });
      emps.push(emp);
      rows.push([
        emp.employeeNumber,
        emp.fullName,
        'علاوة',
        6,
        2,
        3,
        505000,
        i === 500 ? 9999 : 5000, // Inject 1 error at row 500
        i === 500 ? 514999 : 510000,
        '01-01-2025',
        '01-01-2026',
      ]);
    }

    const report = runExcelAudit({
      fileName: 'large-1000.xlsx',
      mode: 'audit_only',
      rows,
      headerRowIndex: 1,
      dataStartRowIndex: 2,
      columnMappings: autoMapColumns(extractHeaders(rows, 1)),
      employees: emps,
      scales: [scale],
      serviceEvents: [],
      rules,
      referenceDate: '2026-01-01',
    });

    expect(report.totalRows).toBe(1000);
    expect(report.validCheckedCount).toBe(999);
    expect(report.confirmedErrorCount).toBe(1);
  });
});

describe('Security & Backup Cryptography', () => {
  it('hashes and verifies password securely with PBKDF2-SHA256', async () => {
    const hashed = await hashPassword('SajadSecret2026!');
    expect(await verifyPassword('SajadSecret2026!', hashed.hashHex, hashed.saltHex, hashed.iterations)).toBe(true);
    expect(await verifyPassword('WrongPass', hashed.hashHex, hashed.saltHex, hashed.iterations)).toBe(false);
  });

  it('encrypts, decrypts, and verifies SHA-256 backup payload integrity', async () => {
    const sample = JSON.stringify({ employees: [{ name: 'أحمد علي', salary: 510000 }] });
    const checksum = await sha256Hex(sample);
    const envelope = await encryptText(sample, 'BackupPass#99');
    expect(envelope.algorithm).toBe('AES-GCM-256');
    const decrypted = await decryptText(envelope, 'BackupPass#99');
    expect(decrypted).toBe(sample);
    expect(await sha256Hex(decrypted)).toBe(checksum);
    await expect(decryptText(envelope, 'BadPass')).rejects.toThrow();
  });
});
