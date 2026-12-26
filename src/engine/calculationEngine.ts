import type {
  AllowanceCalculationResult,
  CalculationBasisItem,
  CalculationRulesConfig,
  Employee,
  EventImpactRule,
  ISODate,
  PromotionCalculationResult,
  PromotionReviewState,
  PromotionStatusCode,
  SalaryScaleRow,
  SalaryScaleVersion,
  ServiceEvent,
} from '../types';
import { addDays, addMonths, diffDays, diffYMD, formatDateDisplay, formatIQD, isValidISODate, todayISO } from './dateUtils';

/**
 * Resolve the applicable SalaryScaleVersion for a given reference date.
 * Preserves historical versions: an old calculation date always uses the scale effective then.
 */
export function resolveSalaryScaleVersion(
  scales: SalaryScaleVersion[],
  referenceDate: ISODate = todayISO(),
): SalaryScaleVersion | null {
  if (!scales.length) return null;
  const effectiveMatches = scales
    .filter((s) => {
      if (!isValidISODate(s.effectiveFrom)) return false;
      if (referenceDate < s.effectiveFrom) return false;
      if (s.effectiveTo && isValidISODate(s.effectiveTo) && referenceDate > s.effectiveTo) return false;
      return true;
    })
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

  if (effectiveMatches.length > 0) {
    const activeMatch = effectiveMatches.find((s) => s.isActive);
    return activeMatch ?? effectiveMatches[0];
  }
  return null;
}

export function findScaleRow(
  scale: SalaryScaleVersion | null | undefined,
  grade: number | null | undefined,
  step: number | null | undefined,
): SalaryScaleRow | null {
  if (!scale || grade === null || grade === undefined || step === null || step === undefined) return null;
  return scale.rows.find((r) => r.grade === grade && r.step === step) ?? null;
}

export function getMaxStepForGrade(scale: SalaryScaleVersion | null | undefined, grade: number): number | null {
  if (!scale) return null;
  const steps = scale.rows.filter((r) => r.grade === grade).map((r) => r.step);
  return steps.length ? Math.max(...steps) : null;
}

export function getStepsForGrade(scale: SalaryScaleVersion | null | undefined, grade: number): SalaryScaleRow[] {
  if (!scale) return [];
  return scale.rows.filter((r) => r.grade === grade).sort((a, b) => a.step - b.step);
}

/** Determine effective days of a service event */
export function computeEventDays(ev: ServiceEvent): number | null {
  if (typeof ev.days === 'number' && Number.isFinite(ev.days) && ev.days >= 0) return Math.round(ev.days);
  if (isValidISODate(ev.startDate) && isValidISODate(ev.endDate)) {
    const d = diffDays(ev.startDate, ev.endDate);
    if (d >= 0) return d + 1; // inclusive calendar days
  }
  return null;
}

interface ServiceImpactSummary {
  delayDays: number;
  advanceDays: number;
  blocked: boolean;
  blockReason?: string;
  basis: CalculationBasisItem[];
  warnings: string[];
}

/**
 * Evaluate documented service events strictly according to admin-configured rules.
 * NEVER auto-deducts leaves or penalties unless `rule.isConfigured === true`.
 */
export function evaluateServiceImpacts(
  events: ServiceEvent[],
  rules: CalculationRulesConfig,
  windowStart: ISODate,
  windowEnd: ISODate,
  mode: 'allowance' | 'promotion',
): ServiceImpactSummary {
  let delayDays = 0;
  let advanceDays = 0;
  let blocked = false;
  let blockReason: string | undefined;
  const basis: CalculationBasisItem[] = [];
  const warnings: string[] = [];

  const ruleMap = new Map<string, EventImpactRule>();
  for (const r of rules.eventImpactRules) {
    ruleMap.set(r.eventType, r);
  }

  const relevantEvents = events
    .filter((ev) => {
      if (!isValidISODate(ev.startDate)) return false;
      const evEnd = isValidISODate(ev.endDate) ? ev.endDate : ev.startDate;
      return evEnd >= windowStart && ev.startDate <= windowEnd;
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  for (const ev of relevantEvents) {
    const rule = ruleMap.get(ev.type);
    if (!rule) continue;

    // If not configured yet, warn when it's a potentially impactful event type
    if (!rule.isConfigured) {
      if (['unpaid_leave', 'interruption', 'penalty', 'sick_leave', 'appreciation_letter'].includes(ev.type)) {
        warnings.push(
          `الحدث «${ev.title}» (${rule.label}) بتاريخ ${formatDateDisplay(ev.startDate)} لم تُضبط قاعدته القانونية بعد، لذا لم يُحتسب له أي أثر تلقائي.`,
        );
        basis.push({
          label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
          value: 'قاعدة غير مضبوطة — لم يُحتسب أثر',
          kind: 'warning',
        });
      }
      continue;
    }

    const effect = mode === 'allowance' ? rule.allowanceEffect : rule.promotionEffect;
    const value = mode === 'allowance' ? rule.allowanceValue : rule.promotionValue;
    if (effect === 'none') continue;

    if (rule.requiresOrderRef && !ev.orderNumber?.trim()) {
      warnings.push(
        `الحدث «${ev.title}» (${rule.label}) يفتقر إلى رقم الأمر الإداري، لذا لم يُحتسب أثره حسب سياسة التوثيق المعتمدة.`,
      );
      basis.push({
        label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
        value: 'غير موثق بأمر إداري — مستثنى',
        kind: 'warning',
      });
      continue;
    }

    const evDays = computeEventDays(ev);

    if (effect === 'block') {
      blocked = true;
      blockReason = `مانع استحقاق موثق: ${ev.title} (أمر ${ev.orderNumber || '—'})`;
      basis.push({
        label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
        value: 'مانع ترقية/ترفيع نشط',
        kind: 'delay',
      });
      continue;
    }

    if (effect === 'delay_days') {
      if (evDays === null) {
        warnings.push(`الحدث «${ev.title}» لا يحتوي على عدد أيام أو تاريخ نهاية، تعذر احتساب مدة التأجيل.`);
        continue;
      }
      const delta = Math.round(evDays * (value || 1));
      delayDays += delta;
      basis.push({
        label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
        value: `تأجيل +${delta} يوم`,
        kind: 'delay',
      });
    } else if (effect === 'advance_days') {
      const delta = Math.round((evDays ?? 1) * (value || 1));
      advanceDays += delta;
      basis.push({
        label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
        value: `تقديم -${delta} يوم`,
        kind: 'positive',
      });
    } else if (effect === 'fixed_months_delay') {
      const months = Math.round(value || 0);
      const delta = months * 30;
      delayDays += delta;
      basis.push({
        label: `${rule.label} (${formatDateDisplay(ev.startDate)})`,
        value: `تأجيل ثابت +${months} شهر (${delta} يوم تقريباً)`,
        kind: 'delay',
      });
    }
  }

  return { delayDays, advanceDays, blocked, blockReason, basis, warnings };
}

/**
 * Pure Annual Allowance Calculator
 * - Never assumes default dates or salary amounts when missing.
 * - Exposes full transparent calculation basis (`basis[]`).
 */
export function calculateAllowance(
  employee: Employee,
  scales: SalaryScaleVersion[],
  serviceEvents: ServiceEvent[],
  rules: CalculationRulesConfig,
  referenceDate: ISODate = todayISO(),
): AllowanceCalculationResult {
  const missingFields: string[] = [];
  const warnings: string[] = [];
  const basis: CalculationBasisItem[] = [];

  // Determine base date for allowance calculation
  let baseDateUsed: ISODate | undefined;
  let baseDateLabel: string | undefined;

  if (isValidISODate(employee.lastAllowanceDate)) {
    baseDateUsed = employee.lastAllowanceDate;
    baseDateLabel = 'تاريخ آخر علاوة';
  } else if (isValidISODate(employee.lastPromotionDate)) {
    baseDateUsed = employee.lastPromotionDate;
    baseDateLabel = 'تاريخ آخر ترفيع';
  } else if (isValidISODate(employee.commencementDate)) {
    baseDateUsed = employee.commencementDate;
    baseDateLabel = 'تاريخ المباشرة';
  } else if (isValidISODate(employee.appointmentDate)) {
    baseDateUsed = employee.appointmentDate;
    baseDateLabel = 'تاريخ التعيين';
    warnings.push('تم الاعتماد على تاريخ التعيين لعدم توفر تاريخ آخر علاوة أو مباشرة؛ يُنصح بالتحقق.');
  } else {
    missingFields.push('تاريخ آخر علاوة / المباشرة / التعيين');
  }

  if (employee.currentGrade === null || employee.currentGrade === undefined) missingFields.push('الدرجة الوظيفية الحالية');
  if (employee.currentStep === null || employee.currentStep === undefined) missingFields.push('المرحلة الحالية');

  const scale = resolveSalaryScaleVersion(scales, referenceDate);

  if (baseDateUsed) {
    basis.push({
      label: baseDateLabel ?? 'التاريخ الأساسي',
      value: formatDateDisplay(baseDateUsed),
      kind: 'info',
    });
  } else {
    basis.push({ label: 'التاريخ الأساسي', value: 'غير متوفر', kind: 'missing' });
  }

  // Check rules configured
  if (rules.allowanceCycleMonths === null || rules.allowanceCycleMonths <= 0) {
    warnings.push('لم تُحدَّد دورة العلاوة السنوية (عدد الأشهر) في إعدادات القواعد الرسمية بعد.');
    basis.push({
      label: 'دورة العلاوة السنوية',
      value: 'غير معرّفة في الإعدادات',
      kind: 'missing',
    });
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale?.id,
      scaleVersionName: scale?.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      nextStep: null,
      currentSalary: employee.nominalSalary,
      annualIncrement: null,
      nextSalary: null,
      baseDateUsed,
      baseDateLabel,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      status: 'missing_rules',
      statusLabel: 'قواعد الحساب غير معرّفة',
      missingFields,
      warnings,
      basis,
      canApprove: false,
    };
  }

  basis.push({
    label: 'دورة العلاوة المعتمدة',
    value: `${rules.allowanceCycleMonths} شهراً`,
    kind: 'info',
  });

  if (missingFields.length > 0 || !baseDateUsed || employee.currentGrade === null || employee.currentStep === null) {
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale?.id,
      scaleVersionName: scale?.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      nextStep: null,
      currentSalary: employee.nominalSalary,
      annualIncrement: null,
      nextSalary: null,
      baseDateUsed,
      baseDateLabel,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      status: 'incomplete_data',
      statusLabel: 'بيانات ناقصة',
      missingFields,
      warnings,
      basis,
      canApprove: false,
    };
  }

  if (!scale) {
    warnings.push('لا يوجد جدول رواتب معتمد نافذ في التاريخ المرجعي.');
    basis.push({ label: 'جدول الرواتب النافذ', value: 'غير متوفر', kind: 'missing' });
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      nextStep: null,
      currentSalary: employee.nominalSalary,
      annualIncrement: null,
      nextSalary: null,
      baseDateUsed,
      baseDateLabel,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      status: 'missing_scale',
      statusLabel: 'جدول الرواتب غير متوفر',
      missingFields: ['جدول الرواتب الرسمي النافذ'],
      warnings,
      basis,
      canApprove: false,
    };
  }

  basis.push({
    label: 'جدول الرواتب المستخدم',
    value: `${scale.name} (نفاذ: ${formatDateDisplay(scale.effectiveFrom)})`,
    kind: 'info',
  });

  const currentRow = findScaleRow(scale, employee.currentGrade, employee.currentStep);
  if (!currentRow) {
    missingFields.push(`الصف المالي للدرجة ${employee.currentGrade} المرحلة ${employee.currentStep}`);
    warnings.push(
      `الدرجة ${employee.currentGrade} المرحلة ${employee.currentStep} غير موجودة في جدول الرواتب «${scale.name}».`,
    );
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale.id,
      scaleVersionName: scale.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      nextStep: null,
      currentSalary: employee.nominalSalary,
      annualIncrement: null,
      nextSalary: null,
      baseDateUsed,
      baseDateLabel,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      status: 'missing_scale',
      statusLabel: 'درجة/مرحلة غير موجودة بالجدول',
      missingFields,
      warnings,
      basis,
      canApprove: false,
    };
  }

  // Check if current salary in employee record mismatches official table
  if (employee.nominalSalary !== null && Math.round(employee.nominalSalary) !== Math.round(currentRow.nominalSalary)) {
    warnings.push(
      `الراتب المسجل في ملف الموظف (${formatIQD(employee.nominalSalary)}) يختلف عن جدول الرواتب المعتمد (${formatIQD(currentRow.nominalSalary)}).`,
    );
  }

  const maxStep = getMaxStepForGrade(scale, employee.currentGrade) ?? rules.defaultMaxStep;
  const nextStep = maxStep !== null && employee.currentStep >= maxStep ? null : employee.currentStep + 1;
  const nextRow = nextStep !== null ? findScaleRow(scale, employee.currentGrade, nextStep) : null;

  const rawDueDate = addMonths(baseDateUsed, rules.allowanceCycleMonths);
  const serviceImpact = evaluateServiceImpacts(
    serviceEvents.filter((e) => e.employeeId === employee.id),
    rules,
    baseDateUsed,
    rawDueDate > referenceDate ? rawDueDate : referenceDate,
    'allowance',
  );
  warnings.push(...serviceImpact.warnings);
  basis.push(...serviceImpact.basis);

  const netShiftDays = serviceImpact.delayDays - serviceImpact.advanceDays;
  const adjustedDueDate = addDays(rawDueDate, netShiftDays);
  const remainingDays = diffDays(referenceDate, adjustedDueDate);

  basis.push({
    label: 'تاريخ الاستحقاق الأولي',
    value: formatDateDisplay(rawDueDate),
    kind: 'info',
  });
  if (netShiftDays !== 0) {
    basis.push({
      label: 'صافي تعديل الخدمة والإجازات',
      value: netShiftDays > 0 ? `تأجيل ${netShiftDays} يوم` : `تقديم ${Math.abs(netShiftDays)} يوم`,
      kind: netShiftDays > 0 ? 'delay' : 'positive',
    });
  }
  basis.push({
    label: 'تاريخ الاستحقاق المعدل',
    value: formatDateDisplay(adjustedDueDate),
    kind: remainingDays <= 0 ? 'positive' : 'info',
  });

  if (nextStep === null) {
    basis.push({
      label: 'المرحلة التالية',
      value: `وصل الموظف إلى آخر مرحلة في الدرجة (${maxStep})`,
      kind: 'warning',
    });
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale.id,
      scaleVersionName: scale.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      nextStep: null,
      currentSalary: currentRow.nominalSalary,
      annualIncrement: 0,
      nextSalary: currentRow.nominalSalary,
      baseDateUsed,
      baseDateLabel,
      rawDueDate,
      adjustedDueDate,
      delayDays: serviceImpact.delayDays,
      advanceDays: serviceImpact.advanceDays,
      remainingDays,
      status: 'max_step',
      statusLabel: 'وصل لأعلى مرحلة',
      missingFields,
      warnings,
      basis,
      canApprove: false,
    };
  }

  const increment = currentRow.annualIncrement;
  const nextSalary = nextRow ? nextRow.nominalSalary : currentRow.salaryAfterAllowance || currentRow.nominalSalary + increment;

  basis.push({
    label: 'الانتقال المالي',
    value: `من ${formatIQD(currentRow.nominalSalary)} إلى ${formatIQD(nextSalary)} (زيادة ${formatIQD(increment)})`,
    kind: 'positive',
  });

  const maxAlert = Math.max(...(rules.alertDays.length ? rules.alertDays : [90]), 30);
  let status: AllowanceCalculationResult['status'];
  let statusLabel: string;

  if (serviceImpact.blocked) {
    status = 'not_due';
    statusLabel = 'مؤجل بسبب مانع استحقاق';
  } else if (remainingDays < 0) {
    status = 'overdue';
    statusLabel = 'متأخر الاستحقاق';
  } else if (remainingDays === 0) {
    status = 'due_now';
    statusLabel = 'مستحق الآن';
  } else if (remainingDays <= maxAlert) {
    status = 'approaching';
    statusLabel = 'اقترب موعد الاستحقاق';
  } else {
    status = 'not_due';
    statusLabel = 'غير مستحق حالياً';
  }

  return {
    employeeId: employee.id,
    employeeNumber: employee.employeeNumber,
    fullName: employee.fullName,
    scaleVersionId: scale.id,
    scaleVersionName: scale.name,
    currentGrade: employee.currentGrade,
    currentStep: employee.currentStep,
    nextStep,
    currentSalary: currentRow.nominalSalary,
    annualIncrement: increment,
    nextSalary,
    baseDateUsed,
    baseDateLabel,
    rawDueDate,
    adjustedDueDate,
    delayDays: serviceImpact.delayDays,
    advanceDays: serviceImpact.advanceDays,
    remainingDays,
    status,
    statusLabel,
    missingFields,
    warnings,
    basis,
    canApprove: !serviceImpact.blocked && remainingDays <= 0,
  };
}

export const PROMOTION_STATUS_LABELS: Record<PromotionStatusCode, string> = {
  not_due: 'غير مستحق',
  approaching: 'اقترب موعد الاستحقاق',
  preliminary_due: 'مستحق مبدئياً ويحتاج إلى تدقيق',
  under_review: 'قيد المراجعة',
  conditions_met: 'مستوفٍ للشروط',
  completed: 'مكتمل الترفيع',
  not_eligible: 'غير مستوفٍ للشروط',
};

/** Resolve target step inside the target grade when promoting */
export function resolvePromotionTargetStep(
  scale: SalaryScaleVersion,
  currentSalary: number,
  currentStep: number,
  targetGrade: number,
  stepRule: 'first_step' | 'same_step' | 'nearest_higher_salary' | 'manual',
): number | null {
  const rows = getStepsForGrade(scale, targetGrade);
  if (!rows.length) return null;

  if (stepRule === 'first_step') return rows[0].step;
  if (stepRule === 'same_step') {
    const exact = rows.find((r) => r.step === currentStep);
    return exact ? exact.step : rows[rows.length - 1].step;
  }
  if (stepRule === 'nearest_higher_salary') {
    const higher = rows.find((r) => r.nominalSalary > currentSalary);
    return higher ? higher.step : rows[rows.length - 1].step;
  }
  return rows[0].step;
}

/**
 * Pure Promotion Calculator
 * - NEVER treats passing 4 years as automatic approval!
 * - Uses admin-configured required years, conditions, and step rules.
 * - Exposes all 7 exact statuses required by the user.
 */
export function calculatePromotion(
  employee: Employee,
  scales: SalaryScaleVersion[],
  serviceEvents: ServiceEvent[],
  rules: CalculationRulesConfig,
  referenceDate: ISODate = todayISO(),
  reviewState?: PromotionReviewState,
): PromotionCalculationResult {
  const missingFields: string[] = [];
  const warnings: string[] = [];
  const basis: CalculationBasisItem[] = [];

  if (employee.currentGrade === null || employee.currentGrade === undefined) missingFields.push('الدرجة الوظيفية الحالية');
  if (employee.currentStep === null || employee.currentStep === undefined) missingFields.push('المرحلة الحالية');

  let baseDateUsed: ISODate | undefined;
  if (isValidISODate(employee.lastPromotionDate)) {
    baseDateUsed = employee.lastPromotionDate;
    basis.push({ label: 'تاريخ آخر ترفيع', value: formatDateDisplay(baseDateUsed), kind: 'info' });
  } else if (isValidISODate(employee.commencementDate)) {
    baseDateUsed = employee.commencementDate;
    basis.push({ label: 'تاريخ المباشرة (لعدم وجود ترفيع سابق)', value: formatDateDisplay(baseDateUsed), kind: 'info' });
  } else if (isValidISODate(employee.appointmentDate)) {
    baseDateUsed = employee.appointmentDate;
    basis.push({ label: 'تاريخ التعيين (لعدم وجود ترفيع/مباشرة)', value: formatDateDisplay(baseDateUsed), kind: 'warning' });
    warnings.push('تم استخدام تاريخ التعيين كأساس للمدة لعدم وجود تاريخ ترفيع أو مباشرة؛ يرجى التدقيق.');
  } else {
    missingFields.push('تاريخ آخر ترفيع / المباشرة / التعيين');
    basis.push({ label: 'تاريخ الأساس للترفيع', value: 'غير متوفر', kind: 'missing' });
  }

  const scale = resolveSalaryScaleVersion(scales, referenceDate);

  if (employee.currentGrade === 1) {
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale?.id,
      scaleVersionName: scale?.name,
      currentGrade: 1,
      currentStep: employee.currentStep,
      targetGrade: null,
      targetStep: null,
      lastPromotionDate: employee.lastPromotionDate,
      baseDateUsed,
      serviceYearsCounted: null,
      serviceMonthsCounted: null,
      serviceDaysCounted: null,
      requiredYears: null,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      currentSalary: employee.nominalSalary,
      expectedSalaryAfterPromotion: null,
      financialDifference: null,
      statusCode: 'not_eligible',
      statusLabel: PROMOTION_STATUS_LABELS.not_eligible,
      reason: 'الموظف في الدرجة الأولى (أعلى درجة في السلم الوظيفي).',
      requiredConditions: [],
      missingFields,
      warnings,
      basis: [...basis, { label: 'الدرجة المستهدفة', value: 'لا توجد درجة أعلى من الأولى', kind: 'warning' }],
      canApprove: false,
    };
  }

  const targetGrade = employee.currentGrade !== null ? employee.currentGrade - 1 : null;
  const gradeRule =
    employee.currentGrade !== null
      ? rules.promotionGradeRules.find((r) => r.fromGrade === employee.currentGrade)
      : undefined;

  const requiredYears = gradeRule?.requiredYears ?? null;
  const requiredConditions = gradeRule?.requiredConditions ?? [];

  if (missingFields.length > 0 || !baseDateUsed || employee.currentGrade === null || targetGrade === null) {
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale?.id,
      scaleVersionName: scale?.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      targetGrade,
      targetStep: null,
      lastPromotionDate: employee.lastPromotionDate,
      baseDateUsed,
      serviceYearsCounted: null,
      serviceMonthsCounted: null,
      serviceDaysCounted: null,
      requiredYears,
      delayDays: 0,
      advanceDays: 0,
      remainingDays: null,
      currentSalary: employee.nominalSalary,
      expectedSalaryAfterPromotion: null,
      financialDifference: null,
      statusCode: 'not_eligible',
      statusLabel: PROMOTION_STATUS_LABELS.not_eligible,
      reason: `بيانات ناقصة: ${missingFields.join('، ')}`,
      requiredConditions,
      missingFields,
      warnings,
      basis,
      canApprove: false,
    };
  }

  const serviceImpact = evaluateServiceImpacts(
    serviceEvents.filter((e) => e.employeeId === employee.id),
    rules,
    baseDateUsed,
    referenceDate,
    'promotion',
  );
  warnings.push(...serviceImpact.warnings);
  basis.push(...serviceImpact.basis);

  // Calculate counted service duration adjusted by documented service events
  const netShiftDays = serviceImpact.delayDays - serviceImpact.advanceDays;
  const effectiveReference = addDays(referenceDate, -netShiftDays);
  const ymd = diffYMD(baseDateUsed, effectiveReference);
  const serviceYearsCounted = ymd.negative ? 0 : ymd.years;
  const serviceMonthsCounted = ymd.negative ? 0 : ymd.months;
  const serviceDaysCounted = ymd.negative ? 0 : ymd.days;

  basis.push({
    label: 'مدة الخدمة المحتسبة',
    value: `${serviceYearsCounted} سنة و${serviceMonthsCounted} شهر و${serviceDaysCounted} يوم`,
    kind: 'info',
  });

  // Lookup financial amounts if scale exists
  const currentRow = scale ? findScaleRow(scale, employee.currentGrade, employee.currentStep) : null;
  const currentSalary = currentRow?.nominalSalary ?? employee.nominalSalary ?? null;
  let targetStep: number | null = null;
  let expectedSalaryAfterPromotion: number | null = null;
  let financialDifference: number | null = null;

  if (scale && currentSalary !== null && employee.currentStep !== null) {
    targetStep = resolvePromotionTargetStep(
      scale,
      currentSalary,
      employee.currentStep,
      targetGrade,
      gradeRule?.stepRule ?? 'nearest_higher_salary',
    );
    const targetRow = findScaleRow(scale, targetGrade, targetStep);
    if (targetRow) {
      expectedSalaryAfterPromotion = targetRow.nominalSalary;
      financialDifference = targetRow.nominalSalary - currentSalary;
      basis.push({
        label: 'التدرج المالي المتوقع',
        value: `الدرجة ${targetGrade} المرحلة ${targetStep} — ${formatIQD(expectedSalaryAfterPromotion)} (فرق ${formatIQD(financialDifference)})`,
        kind: 'positive',
      });
    } else {
      warnings.push(`لم يتم العثور على الراتب الاسمي للدرجة ${targetGrade} المرحلة ${targetStep} في الجدول.`);
    }
  } else if (!scale) {
    warnings.push('لا يوجد جدول رواتب معتمد نافذ؛ تعذر احتساب الراتب بعد الترفيع.');
  }

  if (requiredYears === null || requiredYears <= 0) {
    warnings.push(
      `لم تُحدَّد مدة الترفيع الرسمية للانتقال من الدرجة ${employee.currentGrade} إلى الدرجة ${targetGrade} في إعدادات القواعد.`,
    );
    basis.push({
      label: 'مدة الاستحقاق الرسمية للترفيع',
      value: 'غير معرّفة في الإعدادات',
      kind: 'missing',
    });
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      fullName: employee.fullName,
      scaleVersionId: scale?.id,
      scaleVersionName: scale?.name,
      currentGrade: employee.currentGrade,
      currentStep: employee.currentStep,
      targetGrade,
      targetStep,
      lastPromotionDate: employee.lastPromotionDate,
      baseDateUsed,
      serviceYearsCounted,
      serviceMonthsCounted,
      serviceDaysCounted,
      requiredYears: null,
      delayDays: serviceImpact.delayDays,
      advanceDays: serviceImpact.advanceDays,
      remainingDays: null,
      currentSalary,
      expectedSalaryAfterPromotion,
      financialDifference,
      statusCode: 'not_eligible',
      statusLabel: PROMOTION_STATUS_LABELS.not_eligible,
      reason: `مدة الترفيع الرسمية من الدرجة ${employee.currentGrade} إلى ${targetGrade} غير معرّفة في القواعد.`,
      requiredConditions,
      missingFields: [`مدة الترفيع (الدرجة ${employee.currentGrade} ← ${targetGrade})`],
      warnings,
      basis,
      canApprove: false,
    };
  }

  const rawDueDate = addMonths(baseDateUsed, Math.round(requiredYears * 12));
  const expectedDueDate = addDays(rawDueDate, netShiftDays);
  const remainingDays = diffDays(referenceDate, expectedDueDate);

  basis.push({
    label: 'مدة الترفيع المعتمدة في الإعدادات',
    value: `${requiredYears} سنوات`,
    kind: 'info',
  });
  basis.push({
    label: 'تاريخ الاستحقاق المتوقع للترفيع',
    value: formatDateDisplay(expectedDueDate),
    kind: remainingDays <= 0 ? 'positive' : 'info',
  });

  // Explicit status resolution across all 7 required statuses
  let statusCode: PromotionStatusCode;
  let reason: string | undefined;

  const maxAlert = Math.max(...(rules.alertDays.length ? rules.alertDays : [90]), 30);
  const allConditionsChecked =
    requiredConditions.length > 0 &&
    requiredConditions.every((c) => reviewState?.checkedConditions?.[c] === true);

  if (reviewState?.statusOverride === 'completed') {
    statusCode = 'completed';
    reason = reviewState.overrideReason || 'تم إتمام الترفيع بموافقة إدارية.';
  } else if (serviceImpact.blocked) {
    statusCode = 'not_eligible';
    reason = serviceImpact.blockReason;
  } else if (reviewState?.statusOverride === 'not_eligible') {
    statusCode = 'not_eligible';
    reason = reviewState.overrideReason || 'مُعلّم كغير مستوفٍ للشروط بعد التدقيق.';
  } else if (remainingDays > maxAlert) {
    statusCode = 'not_due';
    reason = `متبقٍ ${remainingDays} يوماً لاستكمال المدة.`;
  } else if (remainingDays > 0) {
    statusCode = 'approaching';
    reason = `اقترب موعد الاستحقاق (متبقٍ ${remainingDays} يوماً).`;
  } else if (reviewState?.statusOverride === 'conditions_met' && allConditionsChecked) {
    statusCode = 'conditions_met';
    reason = 'تم استكمال المدة والتأشير على استيفاء جميع الشروط؛ بانتظار الاعتماد النهائي.';
  } else if (reviewState?.statusOverride === 'under_review') {
    statusCode = 'under_review';
    reason = 'المعاملة قيد المراجعة الإدارية والتدقيق.';
  } else if (allConditionsChecked) {
    statusCode = 'conditions_met';
    reason = 'تم التحقق من كافة الشروط؛ جاهز للاعتماد الصريح من قبل المدير.';
  } else {
    // NEVER treat completing 4 years as automatic approval!
    statusCode = 'preliminary_due';
    reason = 'اكتملت المدة مبدئياً لكن الترفيع لا يُعتمد تلقائياً — يحتاج إلى تدقيق واستيفاء قائمة الشروط.';
  }

  return {
    employeeId: employee.id,
    employeeNumber: employee.employeeNumber,
    fullName: employee.fullName,
    scaleVersionId: scale?.id,
    scaleVersionName: scale?.name,
    currentGrade: employee.currentGrade,
    currentStep: employee.currentStep,
    targetGrade,
    targetStep,
    lastPromotionDate: employee.lastPromotionDate,
    baseDateUsed,
    serviceYearsCounted,
    serviceMonthsCounted,
    serviceDaysCounted,
    requiredYears,
    delayDays: serviceImpact.delayDays,
    advanceDays: serviceImpact.advanceDays,
    expectedDueDate,
    remainingDays,
    currentSalary,
    expectedSalaryAfterPromotion,
    financialDifference,
    statusCode,
    statusLabel: PROMOTION_STATUS_LABELS[statusCode],
    reason,
    requiredConditions,
    missingFields,
    warnings,
    basis,
    canApprove: statusCode === 'conditions_met' && targetStep !== null && expectedSalaryAfterPromotion !== null && !!scale,
  };
}
