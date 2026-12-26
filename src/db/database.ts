import Dexie, { type EntityTable } from 'dexie';
import type {
  AdministrativeOrder,
  AllowanceTransaction,
  AppPreferences,
  AuditActionType,
  AuditLogEntry,
  AuditReport,
  AutoBackupSnapshot,
  BackupRecord,
  CalculationRulesConfig,
  Department,
  Employee,
  ExcelTemplate,
  ImportBatchRecord,
  Institution,
  PromotionReviewState,
  PromotionTransaction,
  SalaryScaleVersion,
  SecuritySettings,
  ServiceEvent,
  ServiceEventType,
  SyncConfig,
} from '../types';
import { generateId } from '../engine/cryptoService';

export class SajadAlAlamDB extends Dexie {
  institutions!: EntityTable<Institution, 'id'>;
  departments!: EntityTable<Department, 'id'>;
  employees!: EntityTable<Employee, 'id'>;
  salaryScales!: EntityTable<SalaryScaleVersion, 'id'>;
  serviceEvents!: EntityTable<ServiceEvent, 'id'>;
  allowanceTransactions!: EntityTable<AllowanceTransaction, 'id'>;
  promotionTransactions!: EntityTable<PromotionTransaction, 'id'>;
  promotionReviews!: EntityTable<PromotionReviewState, 'id'>;
  adminOrders!: EntityTable<AdministrativeOrder, 'id'>;
  excelTemplates!: EntityTable<ExcelTemplate, 'id'>;
  auditReports!: EntityTable<AuditReport, 'id'>;
  importBatches!: EntityTable<ImportBatchRecord, 'id'>;
  auditLogs!: EntityTable<AuditLogEntry, 'id'>;
  backupRecords!: EntityTable<BackupRecord, 'id'>;
  autoSnapshots!: EntityTable<AutoBackupSnapshot, 'id'>;
  rulesConfig!: EntityTable<CalculationRulesConfig, 'id'>;
  securitySettings!: EntityTable<SecuritySettings, 'id'>;
  preferences!: EntityTable<AppPreferences, 'id'>;
  syncConfig!: EntityTable<SyncConfig, 'id'>;

  constructor() {
    super('SajadAlAlamHRDB');
    this.version(1).stores({
      institutions: 'id, name, type, sectorName, isDemo',
      departments: 'id, institutionId, name, isDemo',
      employees:
        'id, &employeeNumber, fullName, institutionId, currentGrade, currentStep, status, nextAllowanceDate, expectedPromotionDate, importBatchId, isDemo',
      salaryScales: 'id, name, effectiveFrom, isActive, isDemo',
      serviceEvents: 'id, employeeId, type, startDate, orderNumber, isDemo',
      allowanceTransactions: 'id, employeeId, employeeNumber, approvalDate, dueDate, batchId, isDemo',
      promotionTransactions: 'id, employeeId, employeeNumber, approvalDate, dueDate, batchId, isDemo',
      promotionReviews: 'id, employeeId',
      adminOrders: 'id, orderNumber, orderDate, orderType, institutionId, isDemo',
      excelTemplates: 'id, name, purpose',
      auditReports: 'id, executedAt, mode, fileName',
      importBatches: 'id, importedAt, undone',
      auditLogs: 'id, action, entityType, entityId, timestamp',
      backupRecords: 'id, createdAt, kind',
      autoSnapshots: 'id, createdAt',
      rulesConfig: 'id',
      securitySettings: 'id',
      preferences: 'id',
      syncConfig: 'id',
    });
  }
}

export const db = new SajadAlAlamDB();

export const SERVICE_EVENT_LABELS: Record<ServiceEventType, string> = {
  appointment: 'تعيين',
  commencement: 'مباشرة',
  transfer: 'نقل بين المؤسسات',
  ordinary_leave: 'إجازة اعتيادية',
  sick_leave: 'إجازة مرضية',
  unpaid_leave: 'إجازة بدون راتب',
  interruption: 'انقطاع عن الدوام',
  penalty: 'عقوبة / مانع استحقاق',
  job_change: 'تغيير وظيفي',
  allowance_granted: 'منح علاوة',
  promotion_granted: 'ترفيع وظيفي',
  appreciation_letter: 'كتاب شكر وتقدير',
  other: 'حدث إداري آخر',
};

/**
 * Default rules config — IMPORTANT: No legal numbers are invented as authoritative law!
 * All durations and event impacts start UNCONFIGURED (or `none` with `isConfigured: false`)
 * until the administrator enters/confirms official Iraqi rules in Settings/Rules.
 */
export function createDefaultRulesConfig(): CalculationRulesConfig {
  const eventTypes: ServiceEventType[] = [
    'ordinary_leave',
    'sick_leave',
    'unpaid_leave',
    'interruption',
    'penalty',
    'appreciation_letter',
    'transfer',
    'job_change',
    'other',
  ];

  const promotionGradeRules = [];
  for (let g = 10; g >= 2; g--) {
    promotionGradeRules.push({
      fromGrade: g,
      toGrade: g - 1,
      requiredYears: null, // Must be entered/confirmed by admin — never assumed automatically
      requiredConditions: [
        'التحقق من استكمال المدة الفعلية للخدمة حسب التعليمات النافذة',
        'عدم وجود موانع قانونية أو عقوبات مؤثرة غير مستوفاة',
        'توفر العنوان الوظيفي والدرجة المالية المصدقة',
        'مصادقة لجنة الترفيعات والأمر الإداري الرسمي',
      ],
      stepRule: 'nearest_higher_salary' as const,
    });
  }

  return {
    id: 'default',
    allowanceCycleMonths: null, // Must be entered by admin (e.g., 12)
    defaultMaxStep: null,
    promotionGradeRules,
    eventImpactRules: eventTypes.map((eventType) => ({
      eventType,
      label: SERVICE_EVENT_LABELS[eventType],
      isConfigured: false,
      allowanceEffect: 'none',
      promotionEffect: 'none',
      allowanceValue: 0,
      promotionValue: 0,
      requiresOrderRef: true,
      legalBasis: '',
    })),
    alertDays: [90, 60, 30],
    rulesConfirmed: false,
    notes: 'يجب إدخال وتأكيد مدد الاستحقاق وقواعد تأثير الإجازات والعقوبات وفق التعليمات الرسمية النافذة قبل الاعتماد المالي.',
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultPreferences(): AppPreferences {
  return {
    id: 'default',
    dateFormat: 'DD-MM-YYYY',
    defaultDirectorate: '',
    defaultHealthSector: 'قطاع الاعلام',
    browserNotificationsEnabled: false,
    autoBackupEnabled: false,
    autoBackupIntervalDays: 7,
    demoModeActive: false,
  };
}

export function createDefaultSyncConfig(): SyncConfig {
  return {
    id: 'default',
    enabled: false,
    endpointUrl: '',
    deviceId: generateId('dev'),
    deviceLabel: 'جهازي الرئيسي',
    lastSyncStatus: 'idle',
    pendingConflicts: [],
  };
}

export async function ensureDefaultConfigs(): Promise<void> {
  const existingRules = await db.rulesConfig.get('default');
  if (!existingRules) await db.rulesConfig.put(createDefaultRulesConfig());

  const existingPrefs = await db.preferences.get('default');
  if (!existingPrefs) await db.preferences.put(createDefaultPreferences());

  const existingSync = await db.syncConfig.get('default');
  if (!existingSync) await db.syncConfig.put(createDefaultSyncConfig());
}

export async function logAuditEvent(params: {
  action: AuditActionType;
  actionLabel: string;
  entityType: string;
  entityId?: string;
  entityLabel?: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
}): Promise<void> {
  const entry: AuditLogEntry = {
    id: generateId('log'),
    action: params.action,
    actionLabel: params.actionLabel,
    entityType: params.entityType,
    entityId: params.entityId,
    entityLabel: params.entityLabel,
    oldValue:
      params.oldValue === undefined
        ? undefined
        : typeof params.oldValue === 'string'
          ? params.oldValue
          : JSON.stringify(params.oldValue),
    newValue:
      params.newValue === undefined
        ? undefined
        : typeof params.newValue === 'string'
          ? params.newValue
          : JSON.stringify(params.newValue),
    reason: params.reason,
    timestamp: new Date().toISOString(),
  };
  await db.auditLogs.add(entry);
}

/** Generate clean employee ID */
export function newRecordId(prefix: string): string {
  return generateId(prefix);
}
