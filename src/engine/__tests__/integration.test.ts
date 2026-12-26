import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import * as XLSX from 'xlsx';
import {
  autoMapColumns,
  extractHeaders,
  parseExcelFile,
  runExcelAudit,
} from '../excelAuditor';
import {
  calculateAllowance,
  calculatePromotion,
} from '../calculationEngine';
import { db, createDefaultRulesConfig, ensureDefaultConfigs } from '../../db/database';
import { loadDemoData, clearDemoData } from '../demoData';
import { buildBackupJson, verifyAndParseBackup, restoreFromVerifiedBackup } from '../backupService';
import type { Employee, SalaryScaleVersion, ServiceEvent } from '../../types';

function makeScale(): SalaryScaleVersion {
  const rows = [];
  for (let g = 10; g >= 1; g--) {
    const start = (11 - g) * 100_000;
    const inc = g <= 5 ? 12_000 : 6_000;
    for (let s = 1; s <= 11; s++) {
      rows.push({
        grade: g,
        step: s,
        nominalSalary: start + (s - 1) * inc,
        annualIncrement: inc,
        salaryAfterAllowance: start + s * inc,
      });
    }
  }
  return {
    id: 'official_test',
    name: 'جدول اختبار رسمي',
    effectiveFrom: '2020-01-01',
    isLocked: false,
    isActive: true,
    rows,
    createdAt: '2020-01-01T00:00:00Z',
    updatedAt: '2020-01-01T00:00:00Z',
    revision: 1,
  };
}

describe('Real Binary XLSX Import & Audit Roundtrip', () => {
  it('parses an Arabic binary .xlsx file with custom header row (row 3) and detects all error classes', async () => {
    const scale = makeScale();
    const baseRules = createDefaultRulesConfig();
    const rules = {
      ...baseRules,
      allowanceCycleMonths: 12,
      defaultMaxStep: 11,
      promotionGradeRules: baseRules.promotionGradeRules.map((r) => ({ ...r, requiredYears: 4 })),
      eventImpactRules: baseRules.eventImpactRules.map((er) =>
        er.eventType === 'unpaid_leave'
          ? { ...er, isConfigured: true, allowanceEffect: 'delay_days' as const, promotionEffect: 'delay_days' as const, allowanceValue: 1, promotionValue: 1, requiresOrderRef: true }
          : er.eventType === 'penalty'
            ? { ...er, isConfigured: true, allowanceEffect: 'fixed_months_delay' as const, promotionEffect: 'block' as const, allowanceValue: 6, promotionValue: 0, requiresOrderRef: true }
            : er.eventType === 'appreciation_letter'
              ? { ...er, isConfigured: true, allowanceEffect: 'advance_days' as const, promotionEffect: 'advance_days' as const, allowanceValue: 1, promotionValue: 1, requiresOrderRef: true }
              : er,
      ),
      rulesConfirmed: true,
    };

    const employees: Employee[] = [
      {
        id: 'emp_a',
        employeeNumber: '2001',
        fullName: 'محمد جاسم كاظم علي',
        directorate: 'دائرة الصحة',
        healthSector: 'قطاع الاعلام',
        institutionId: 'i1',
        currentGrade: 6, // start 500,000, inc 6,000 -> step 2 = 506,000
        currentStep: 2,
        nominalSalary: 506_000,
        lastAllowanceDate: '2025-02-01',
        lastPromotionDate: '2022-02-01',
        status: 'active',
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: '2020-01-01T00:00:00Z',
        revision: 1,
      },
      {
        id: 'emp_b',
        employeeNumber: '2002',
        fullName: 'فاطمة حسين ناصر',
        directorate: 'دائرة الصحة',
        healthSector: 'قطاع الاعلام',
        institutionId: 'i1',
        currentGrade: 5, // start 600,000, inc 12,000 -> step 1 = 600,000
        currentStep: 1,
        nominalSalary: 600_000,
        lastAllowanceDate: '2025-03-01',
        lastPromotionDate: '2021-03-01',
        status: 'active',
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: '2020-01-01T00:00:00Z',
        revision: 1,
      },
      {
        id: 'emp_c',
        employeeNumber: '2003',
        fullName: 'علي رضا محمود',
        directorate: 'دائرة الصحة',
        healthSector: 'قطاع الاعلام',
        institutionId: 'i1',
        currentGrade: 7, // start 400,000, inc 6,000 -> step 3 = 412,000
        currentStep: 3,
        nominalSalary: 412_000,
        lastAllowanceDate: '2025-04-01',
        lastPromotionDate: '2022-04-01',
        status: 'active',
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: '2020-01-01T00:00:00Z',
        revision: 1,
      },
    ];

    const serviceEvents: ServiceEvent[] = [
      // emp_a has 10 days unpaid leave -> allowance due should be 2026-02-11, NOT 2026-02-01
      {
        id: 'ev_leave',
        employeeId: 'emp_a',
        type: 'unpaid_leave',
        title: 'إجازة بدون راتب',
        startDate: '2025-06-01',
        endDate: '2025-06-10',
        days: 10,
        orderNumber: 'أ/55',
        createdAt: '2025-06-01T00:00:00Z',
        updatedAt: '2025-06-01T00:00:00Z',
        revision: 1,
      },
      // emp_b has documented penalty -> blocks promotion
      {
        id: 'ev_penalty',
        employeeId: 'emp_b',
        type: 'penalty',
        title: 'عقوبة توبيخ',
        startDate: '2025-01-15',
        orderNumber: 'ع/12',
        createdAt: '2025-01-15T00:00:00Z',
        updatedAt: '2025-01-15T00:00:00Z',
        revision: 1,
      },
    ];

    // Build real binary XLSX workbook with 2 title rows before header on row 3!
    const aoa: unknown[][] = [
      ['جمهورية العراق — قطاع الاعلام'],
      ['كشف تدقيق العلاوات والترفيعات — شهر شباط 2026'],
      ['الرقم الوظيفي', 'اسم الموظف', 'نوع المعاملة', 'الدرجة الحالية', 'المرحلة الحالية', 'المرحلة التالية', 'الراتب الاسمي', 'مقدار العلاوة', 'الراتب بعد العلاوة', 'تاريخ آخر علاوة', 'تاريخ استحقاق العلاوة', 'الدرجة الجديدة', 'تاريخ استحقاق الترفيع'],
      // Row 4: emp_a ignores 10-day unpaid leave (says 01-02-2026 instead of 11-02-2026)
      ['2001', 'محمد جاسم كاظم علي', 'علاوة', 6, 2, 3, 506000, 6000, 512000, '01-02-2025', '01-02-2026', '', ''],
      // Row 5: emp_b has active penalty blocking promotion + wrong post-allowance salary
      ['2002', 'فاطمة حسين ناصر', 'ترفيع', 5, 1, '', 600000, '', '', '', '', 4, '01-03-2025'],
      // Row 6: emp_c is completely valid per performed checks
      ['2003', 'علي رضا محمود', 'علاوة', 7, 3, 4, 412000, 6000, 418000, '01-04-2025', '01-04-2026', '', ''],
      // Row 7: non-existent employee + invalid date
      ['9999', 'موظف غير مسجل بالنظام', 'علاوة', 6, 1, 2, 500000, 6000, 506000, 'تاريخ-خطأ', '01-05-2026', '', ''],
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'الكشف الموحد');
    const binary = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    // Parse back using the app's real parseExcelFile()
    const parsed = await parseExcelFile(binary, 'كشف-علاوات-شباط-2026.xlsx');
    expect(parsed.sheetNames).toEqual(['الكشف الموحد']);
    const sheetRows = parsed.rawRowsBySheet['الكشف الموحد'];
    const headers = extractHeaders(sheetRows, 3);
    const mappings = autoMapColumns(headers);

    const report = runExcelAudit({
      fileName: parsed.fileName,
      mode: 'audit_only',
      rows: sheetRows,
      headerRowIndex: 3,
      dataStartRowIndex: 4,
      columnMappings: mappings,
      employees,
      scales: [scale],
      serviceEvents,
      rules,
      referenceDate: '2026-04-01',
    });

    expect(report.totalRows).toBe(4);
    expect(report.validCheckedCount).toBe(1); // emp_c
    expect(report.issues.some((i) => i.employeeNumber === '2001' && i.issueType.includes('الإجازات'))).toBe(true);
    expect(report.issues.some((i) => i.employeeNumber === '2002' && i.issueType.includes('مانع'))).toBe(true);
    expect(report.issues.some((i) => i.employeeNumber === '9999' && i.issueType.includes('غير موجود'))).toBe(true);
    expect(report.issues.some((i) => i.employeeNumber === '9999' && i.issueType.includes('تاريخ غير صحيح'))).toBe(true);

    // Verify pure engine handles appreciation letter advance (قدم 30 يوماً)
    const empWithThanks: Employee = { ...employees[2], lastAllowanceDate: '2025-05-01' };
    const thanksEvent: ServiceEvent = {
      id: 'ev_thanks',
      employeeId: empWithThanks.id,
      type: 'appreciation_letter',
      title: 'كتاب شكر وتقدير',
      startDate: '2025-09-01',
      days: 30,
      orderNumber: 'ش/77',
      createdAt: '2025-09-01T00:00:00Z',
      updatedAt: '2025-09-01T00:00:00Z',
      revision: 1,
    };
    const advCalc = calculateAllowance(empWithThanks, [scale], [thanksEvent], rules, '2026-04-01');
    expect(advCalc.advanceDays).toBe(30);
    expect(advCalc.adjustedDueDate).toBe('2026-04-01');
    expect(advCalc.status).toBe('due_now');

    // Verify penalty blocks promotion directly
    const promoBlocked = calculatePromotion(employees[1], [scale], serviceEvents, rules, '2026-04-01');
    expect(promoBlocked.statusCode).toBe('not_eligible');
    expect(promoBlocked.canApprove).toBe(false);
    expect(promoBlocked.reason).toContain('مانع');
  });
});

describe('IndexedDB Persistence, Demo Isolation & Backup Integrity', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await ensureDefaultConfigs();
  });

  it('keeps real employee records completely untouched when clearing demo data', async () => {
    await db.employees.add({
      id: 'real_emp_1',
      employeeNumber: 'REAL-500',
      fullName: 'سجاد علي حسين',
      directorate: 'دائرة الصحة',
      healthSector: 'قطاع الاعلام',
      institutionId: 'real_inst_1',
      currentGrade: 5,
      currentStep: 1,
      nominalSalary: 600_000,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revision: 1,
    });

    await loadDemoData();
    expect(await db.employees.count()).toBe(5); // 1 real + 4 demo
    expect((await db.preferences.get('default'))?.demoModeActive).toBe(true);

    await clearDemoData();
    const remaining = await db.employees.toArray();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].employeeNumber).toBe('REAL-500');
    expect((await db.preferences.get('default'))?.demoModeActive).toBe(false);
  });

  it('builds, verifies SHA-256 integrity, and restores full IndexedDB backup', async () => {
    await loadDemoData();
    const backup = await buildBackupJson();
    expect(backup.counts.employees).toBe(4);

    // Wipe DB then restore from backup
    await clearDemoData();
    expect(await db.employees.count()).toBe(0);

    const preview = await verifyAndParseBackup(backup.json);
    expect(preview.integrityValid).toBe(true);
    await restoreFromVerifiedBackup(preview);
    expect(await db.employees.count()).toBe(4);

    // Tampered backup MUST fail integrity check
    const tampered = backup.json.replace('DEMO-1001', 'DEMO-9999');
    const tamperedPreview = await verifyAndParseBackup(tampered);
    expect(tamperedPreview.integrityValid).toBe(false);
    await expect(restoreFromVerifiedBackup(tamperedPreview)).rejects.toThrow();
  });
});
