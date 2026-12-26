import { db, logAuditEvent } from '../db/database';
import type {
  AdministrativeOrder,
  Department,
  Employee,
  Institution,
  SalaryScaleRow,
  SalaryScaleVersion,
  ServiceEvent,
} from '../types';
import { addDays, addMonths, todayISO } from './dateUtils';

/**
 * DEMO MODE ONLY!
 * Generates clearly-labeled synthetic illustrative figures solely for trying the UI and auditor.
 * NEVER represents official Iraqi government salary law or real employee records.
 */
function buildSyntheticDemoRows(): SalaryScaleRow[] {
  const rows: SalaryScaleRow[] = [];
  // Purely synthetic round illustrative amounts (labeled clearly as demo!)
  const bases: Record<number, { start: number; stepInc: number; steps: number }> = {
    10: { start: 200_000, stepInc: 5_000, steps: 11 },
    9: { start: 250_000, stepInc: 6_000, steps: 11 },
    8: { start: 300_000, stepInc: 7_000, steps: 11 },
    7: { start: 360_000, stepInc: 8_000, steps: 11 },
    6: { start: 430_000, stepInc: 9_000, steps: 11 },
    5: { start: 510_000, stepInc: 10_000, steps: 11 },
    4: { start: 600_000, stepInc: 12_000, steps: 11 },
    3: { start: 720_000, stepInc: 15_000, steps: 11 },
    2: { start: 860_000, stepInc: 18_000, steps: 11 },
    1: { start: 1_020_000, stepInc: 22_000, steps: 11 },
  };
  for (let g = 10; g >= 1; g--) {
    const cfg = bases[g];
    for (let s = 1; s <= cfg.steps; s++) {
      const nom = cfg.start + (s - 1) * cfg.stepInc;
      rows.push({
        grade: g,
        step: s,
        nominalSalary: nom,
        annualIncrement: cfg.stepInc,
        salaryAfterAllowance: nom + cfg.stepInc,
      });
    }
  }
  return rows;
}

export async function loadDemoData(): Promise<void> {
  const now = new Date().toISOString();
  const today = todayISO();

  const scale: SalaryScaleVersion = {
    id: 'demo_scale_v1',
    name: '[تجريبي] جدول رواتب توضيحي للاختبار فقط',
    referenceDoc: 'أرقام اصطناعية للتجربة — ليست جدولاً رسمياً',
    effectiveFrom: '2020-01-01',
    isLocked: false,
    isActive: true,
    rows: buildSyntheticDemoRows(),
    notes: 'استبدل هذا الجدول بالجدول الرسمي المعتمد قبل الاستخدام الفعلي.',
    createdAt: now,
    updatedAt: now,
    isDemo: true,
    revision: 1,
  };

  const institutions: Institution[] = [
    {
      id: 'demo_inst_1',
      name: '[تجريبي] مركز الإعلام الصحي الرئيسي',
      code: 'MED-01',
      type: 'center',
      sectorName: 'قطاع الاعلام',
      createdAt: now,
      updatedAt: now,
      isDemo: true,
      revision: 1,
    },
    {
      id: 'demo_inst_2',
      name: '[تجريبي] مستشفى النور العام',
      code: 'HSP-02',
      type: 'hospital',
      sectorName: 'قطاع الاعلام',
      createdAt: now,
      updatedAt: now,
      isDemo: true,
      revision: 1,
    },
    {
      id: 'demo_inst_3',
      name: '[تجريبي] وحدة الرعاية الأولية - الحي الشرقي',
      code: 'PHC-03',
      type: 'clinic',
      sectorName: 'قطاع الاعلام',
      createdAt: now,
      updatedAt: now,
      isDemo: true,
      revision: 1,
    },
  ];

  const departments: Department[] = [
    { id: 'demo_dep_1', institutionId: 'demo_inst_1', name: 'وحدة العلاوات والترفيعات', createdAt: now, updatedAt: now, isDemo: true, revision: 1 },
    { id: 'demo_dep_2', institutionId: 'demo_inst_1', name: 'شعبة الموارد البشرية', createdAt: now, updatedAt: now, isDemo: true, revision: 1 },
    { id: 'demo_dep_3', institutionId: 'demo_inst_2', name: 'قسم الطوارئ', createdAt: now, updatedAt: now, isDemo: true, revision: 1 },
    { id: 'demo_dep_4', institutionId: 'demo_inst_3', name: 'وحدة المختبر', createdAt: now, updatedAt: now, isDemo: true, revision: 1 },
  ];

  const findNom = (g: number, s: number) => scale.rows.find((r) => r.grade === g && r.step === s)?.nominalSalary ?? 0;

  const employees: Employee[] = [
    {
      id: 'demo_emp_1',
      employeeNumber: 'DEMO-1001',
      fullName: 'أحمد كريم حسن علي',
      directorate: 'دائرة صحة نموذجية',
      healthSector: 'قطاع الاعلام',
      institutionId: 'demo_inst_1',
      institutionName: institutions[0].name,
      departmentName: 'وحدة العلاوات والترفيعات',
      jobTitle: 'مبرمج أقدم',
      certificate: 'بكالوريوس',
      specialization: 'علوم حاسوب',
      appointmentDate: '2019-03-01',
      commencementDate: '2019-03-10',
      currentGrade: 6,
      currentStep: 4,
      nominalSalary: findNom(6, 4),
      lastAllowanceDate: addMonths(today, -12),
      lastPromotionDate: addMonths(today, -49),
      nextAllowanceDate: today,
      expectedPromotionDate: addMonths(today, -1),
      lastOrderNumber: '1204',
      lastOrderDate: addMonths(today, -12),
      status: 'active',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
    {
      id: 'demo_emp_2',
      employeeNumber: 'DEMO-1002',
      fullName: 'زينب مهدي جاسم محمد',
      directorate: 'دائرة صحة نموذجية',
      healthSector: 'قطاع الاعلام',
      institutionId: 'demo_inst_2',
      institutionName: institutions[1].name,
      departmentName: 'قسم الطوارئ',
      jobTitle: 'معاون طبي',
      certificate: 'دبلوم فني',
      specialization: 'تمريض',
      appointmentDate: '2021-06-15',
      commencementDate: '2021-06-20',
      currentGrade: 7,
      currentStep: 3,
      nominalSalary: findNom(7, 3),
      lastAllowanceDate: addDays(addMonths(today, -12), 25),
      lastPromotionDate: addMonths(today, -36),
      nextAllowanceDate: addDays(today, 25),
      expectedPromotionDate: addMonths(today, 12),
      lastOrderNumber: '2081',
      lastOrderDate: addDays(addMonths(today, -12), 25),
      status: 'active',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
    {
      id: 'demo_emp_3',
      employeeNumber: 'DEMO-1003',
      fullName: 'حيدر صادق نوري عباس',
      directorate: 'دائرة صحة نموذجية',
      healthSector: 'قطاع الاعلام',
      institutionId: 'demo_inst_3',
      institutionName: institutions[2].name,
      departmentName: 'وحدة المختبر',
      jobTitle: 'بايولوجي',
      certificate: 'بكالوريوس',
      specialization: 'تحليلات مرضية',
      appointmentDate: '2016-09-01',
      commencementDate: '2016-09-05',
      currentGrade: 5,
      currentStep: 2,
      nominalSalary: findNom(5, 2),
      lastAllowanceDate: addDays(addMonths(today, -12), 55),
      lastPromotionDate: addMonths(today, -47),
      nextAllowanceDate: addDays(today, 55),
      expectedPromotionDate: addMonths(today, 1),
      lastOrderNumber: '3310',
      lastOrderDate: addDays(addMonths(today, -12), 55),
      status: 'active',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
    {
      id: 'demo_emp_4',
      employeeNumber: 'DEMO-1004',
      fullName: 'مريم طارق عبد الله',
      directorate: 'دائرة صحة نموذجية',
      healthSector: 'قطاع الاعلام',
      institutionId: 'demo_inst_1',
      institutionName: institutions[0].name,
      departmentName: 'شعبة الموارد البشرية',
      jobTitle: 'مدير حسابات',
      certificate: 'بكالوريوس',
      specialization: 'محاسبة',
      appointmentDate: '2014-01-12',
      commencementDate: '2014-01-20',
      currentGrade: 4,
      currentStep: 5,
      nominalSalary: findNom(4, 5),
      lastAllowanceDate: addDays(addMonths(today, -12), -15),
      lastPromotionDate: addMonths(today, -50),
      nextAllowanceDate: addDays(today, -15),
      expectedPromotionDate: addMonths(today, -2),
      lastOrderNumber: '412',
      lastOrderDate: addDays(addMonths(today, -12), -15),
      status: 'active',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
  ];

  const events: ServiceEvent[] = [
    {
      id: 'demo_ev_1',
      employeeId: 'demo_emp_1',
      employeeNumber: 'DEMO-1001',
      type: 'unpaid_leave',
      title: '[تجريبي] إجازة بدون راتب',
      startDate: addMonths(today, -5),
      endDate: addDays(addMonths(today, -5), 14),
      days: 15,
      orderNumber: 'ت/981',
      orderDate: addMonths(today, -5),
      notes: 'مثال لاختبار تأثير الإجازة على تأجيل تاريخ الاستحقاق بعد ضبط القاعدة.',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
    {
      id: 'demo_ev_2',
      employeeId: 'demo_emp_2',
      employeeNumber: 'DEMO-1002',
      type: 'appreciation_letter',
      title: '[تجريبي] كتاب شكر وتقدير',
      startDate: addMonths(today, -3),
      days: 30,
      orderNumber: 'ش/442',
      orderDate: addMonths(today, -3),
      notes: 'مثال لاختبار القدم (التقديم) عند تفعيل القاعدة في الإعدادات.',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
  ];

  const orders: AdministrativeOrder[] = [
    {
      id: 'demo_ord_1',
      orderNumber: 'DEMO/1204',
      orderDate: addMonths(today, -12),
      orderType: 'allowance',
      movementType: 'علاوة سنوية (تجريبي)',
      institutionId: 'demo_inst_1',
      institutionName: institutions[0].name,
      employeeIds: ['demo_emp_1'],
      employeeNames: [employees[0].fullName],
      notes: 'أمر إداري تجريبي لأغراض العرض والاختبار.',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    },
  ];

  await db.transaction(
    'rw',
    [db.salaryScales, db.institutions, db.departments, db.employees, db.serviceEvents, db.adminOrders, db.rulesConfig, db.preferences],
    async () => {
      await db.salaryScales.put(scale);
      await db.institutions.bulkPut(institutions);
      await db.departments.bulkPut(departments);
      await db.employees.bulkPut(employees);
      await db.serviceEvents.bulkPut(events);
      await db.adminOrders.bulkPut(orders);

      const rules = await db.rulesConfig.get('default');
      if (rules && rules.allowanceCycleMonths === null) {
        await db.rulesConfig.put({
          ...rules,
          allowanceCycleMonths: 12,
          defaultMaxStep: 11,
          promotionGradeRules: rules.promotionGradeRules.map((r) => ({ ...r, requiredYears: 4 })),
          eventImpactRules: rules.eventImpactRules.map((er) =>
            er.eventType === 'unpaid_leave'
              ? { ...er, isConfigured: true, allowanceEffect: 'delay_days', promotionEffect: 'delay_days', allowanceValue: 1, promotionValue: 1, legalBasis: '[تجريبي] تأجيل يوم بيوم' }
              : er,
          ),
          notes: 'تنبيه: القيم الحالية للوضع التجريبي فقط — يرجى مراجعتها وتعديلها حسب التعليمات الرسمية.',
          updatedAt: now,
        });
      }

      const prefs = await db.preferences.get('default');
      if (prefs) await db.preferences.put({ ...prefs, demoModeActive: true });
    },
  );

  await logAuditEvent({
    action: 'demo_load',
    actionLabel: 'تفعيل الوضع التجريبي (بيانات توضيحية مؤقتة)',
    entityType: 'system',
    newValue: { employees: employees.length, institutions: institutions.length },
  });
}

export async function clearDemoData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.salaryScales, db.institutions, db.departments, db.employees, db.serviceEvents, db.adminOrders, db.allowanceTransactions, db.promotionTransactions, db.preferences],
    async () => {
      await db.employees.filter((e) => Boolean(e.isDemo)).delete();
      await db.institutions.filter((i) => Boolean(i.isDemo)).delete();
      await db.departments.filter((d) => Boolean(d.isDemo)).delete();
      await db.salaryScales.filter((s) => Boolean(s.isDemo)).delete();
      await db.serviceEvents.filter((e) => Boolean(e.isDemo)).delete();
      await db.adminOrders.filter((o) => Boolean(o.isDemo)).delete();
      await db.allowanceTransactions.filter((t) => Boolean(t.isDemo)).delete();
      await db.promotionTransactions.filter((t) => Boolean(t.isDemo)).delete();

      const prefs = await db.preferences.get('default');
      if (prefs) await db.preferences.put({ ...prefs, demoModeActive: false });
    },
  );

  await logAuditEvent({
    action: 'demo_clear',
    actionLabel: 'حذف جميع البيانات التجريبية بالكامل',
    entityType: 'system',
  });
}
