export type ID = string;
export type ISODate = string; // YYYY-MM-DD (Gregorian)
export type ISODateTime = string; // ISO-8601 timestamp

export type DateDisplayFormat = 'DD-MM-YYYY' | 'YYYY-MM-DD';

export type PageId =
  | 'dashboard'
  | 'employees'
  | 'structure'
  | 'salary-scales'
  | 'allowances'
  | 'promotions'
  | 'service-records'
  | 'excel-auditor'
  | 'employee-import'
  | 'batch-transactions'
  | 'reports'
  | 'admin-orders'
  | 'calendar'
  | 'audit-log'
  | 'settings';

export type EmployeeStatus = 'active' | 'suspended' | 'archived';

export interface Institution {
  id: ID;
  name: string;
  code?: string;
  type: 'hospital' | 'center' | 'directorate' | 'clinic' | 'unit' | 'other';
  sectorName: string;
  parentId?: ID;
  address?: string;
  notes?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  isDemo?: boolean;
  revision?: number;
}

export interface Department {
  id: ID;
  institutionId: ID;
  name: string;
  notes?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  isDemo?: boolean;
  revision?: number;
}

export interface Employee {
  id: ID;
  employeeNumber: string; // Required, unique
  fullName: string; // Required (quad/quint name)
  directorate: string; // الدائرة
  healthSector: string; // القطاع الصحي
  institutionId: ID; // المؤسسة أو المركز
  institutionName?: string; // Denormalized display backup
  departmentName?: string; // القسم والوحدة
  jobTitle?: string; // العنوان الوظيفي
  certificate?: string; // الشهادة
  specialization?: string; // الاختصاص
  appointmentDate?: ISODate; // تاريخ التعيين
  commencementDate?: ISODate; // تاريخ المباشرة

  // Financial & career data
  currentGrade: number | null; // الدرجة الوظيفية الحالية (1-10)
  currentStep: number | null; // المرحلة الحالية
  nominalSalary: number | null; // الراتب الاسمي الحالي (IQD)
  lastAllowanceDate?: ISODate; // تاريخ آخر علاوة
  lastPromotionDate?: ISODate; // تاريخ آخر ترفيع
  nextAllowanceDate?: ISODate; // تاريخ الاستحقاق القادم للعلاوة
  expectedPromotionDate?: ISODate; // تاريخ الاستحقاق المتوقع للترفيع
  lastOrderNumber?: string; // رقم آخر أمر إداري
  lastOrderDate?: ISODate; // تاريخ آخر أمر إداري

  // Status & metadata
  status: EmployeeStatus;
  archiveReason?: string;
  archivedAt?: ISODateTime;
  notes?: string;
  importBatchId?: ID;
  isDemo?: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  revision: number;
}

export interface SalaryScaleRow {
  grade: number; // 10 down to 1
  step: number; // e.g., 1..11
  nominalSalary: number; // IQD
  annualIncrement: number; // IQD
  salaryAfterAllowance: number; // IQD (nominal + increment, or explicit)
}

export interface SalaryScaleVersion {
  id: ID;
  name: string; // e.g., "جدول الرواتب الرسمي - قانون 22 لسنة 2008"
  referenceDoc?: string;
  effectiveFrom: ISODate; // Start date
  effectiveTo?: ISODate; // End date (undefined = open-ended)
  isLocked: boolean; // Prevent destructive editing once used in approved records
  isActive: boolean;
  rows: SalaryScaleRow[];
  notes?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  isDemo?: boolean;
  revision: number;
}

export type ServiceEventType =
  | 'appointment'
  | 'commencement'
  | 'transfer'
  | 'ordinary_leave'
  | 'sick_leave'
  | 'unpaid_leave'
  | 'interruption'
  | 'penalty'
  | 'job_change'
  | 'allowance_granted'
  | 'promotion_granted'
  | 'appreciation_letter'
  | 'other';

export interface ServiceEvent {
  id: ID;
  employeeId: ID;
  employeeNumber?: string;
  type: ServiceEventType;
  title: string;
  startDate: ISODate;
  endDate?: ISODate;
  days?: number;
  orderNumber?: string;
  orderDate?: ISODate;
  fromInstitutionId?: ID;
  toInstitutionId?: ID;
  previousGrade?: number;
  newGrade?: number;
  previousStep?: number;
  newStep?: number;
  previousSalary?: number;
  newSalary?: number;
  notes?: string;
  isDemo?: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  revision: number;
}

export interface EventImpactRule {
  eventType: ServiceEventType;
  label: string;
  /** Whether the user has explicitly configured/confirmed this rule */
  isConfigured: boolean;
  /** Effect on allowance due date */
  allowanceEffect: 'none' | 'delay_days' | 'advance_days' | 'fixed_months_delay' | 'reset';
  /** Effect on promotion due date */
  promotionEffect: 'none' | 'delay_days' | 'advance_days' | 'fixed_months_delay' | 'block';
  /** Fixed months (if fixed_months_delay) or multiplier for days (if delay_days/advance_days) */
  allowanceValue: number;
  promotionValue: number;
  /** Whether this rule requires an administrative order number to count */
  requiresOrderRef: boolean;
  legalBasis?: string;
}

export interface PromotionGradeRule {
  fromGrade: number;
  toGrade: number;
  /** Required years of service — configurable, NOT hardcoded as legal fact */
  requiredYears: number | null;
  /** Required conditions/checklist labels */
  requiredConditions: string[];
  /** How target step is determined on promotion */
  stepRule: 'first_step' | 'same_step' | 'nearest_higher_salary' | 'manual';
}

export interface CalculationRulesConfig {
  id: 'default';
  /** Months between annual allowances (user configurable, null if unconfigured) */
  allowanceCycleMonths: number | null;
  /** Default step cap if not determined from salary scale */
  defaultMaxStep: number | null;
  /** Promotion rules per grade transition */
  promotionGradeRules: PromotionGradeRule[];
  /** Configurable impact per service event type */
  eventImpactRules: EventImpactRule[];
  /** Alert threshold days before due date */
  alertDays: number[]; // e.g., [90, 60, 30]
  /** Whether rules have been officially reviewed/confirmed by the admin */
  rulesConfirmed: boolean;
  notes?: string;
  updatedAt: ISODateTime;
}

export type PromotionStatusCode =
  | 'not_due' // 1. غير مستحق
  | 'approaching' // 2. اقترب موعد الاستحقاق
  | 'preliminary_due' // 3. مستحق مبدئياً ويحتاج إلى تدقيق
  | 'under_review' // 4. قيد المراجعة
  | 'conditions_met' // 5. مستوفٍ للشروط
  | 'completed' // 6. مكتمل الترفيع
  | 'not_eligible'; // 7. غير مستوفٍ للشروط مع بيان السبب

export interface CalculationBasisItem {
  label: string;
  value: string;
  kind: 'info' | 'positive' | 'delay' | 'warning' | 'missing';
}

export interface AllowanceCalculationResult {
  employeeId: ID;
  employeeNumber: string;
  fullName: string;
  scaleVersionId?: ID;
  scaleVersionName?: string;
  currentGrade: number | null;
  currentStep: number | null;
  nextStep: number | null;
  currentSalary: number | null;
  annualIncrement: number | null;
  nextSalary: number | null;
  baseDateUsed?: ISODate;
  baseDateLabel?: string;
  rawDueDate?: ISODate;
  adjustedDueDate?: ISODate;
  delayDays: number;
  advanceDays: number;
  remainingDays: number | null;
  status:
    | 'due_now'
    | 'overdue'
    | 'approaching'
    | 'not_due'
    | 'max_step'
    | 'incomplete_data'
    | 'missing_scale'
    | 'missing_rules';
  statusLabel: string;
  missingFields: string[];
  warnings: string[];
  basis: CalculationBasisItem[];
  canApprove: boolean;
}

export interface PromotionCalculationResult {
  employeeId: ID;
  employeeNumber: string;
  fullName: string;
  scaleVersionId?: ID;
  scaleVersionName?: string;
  currentGrade: number | null;
  currentStep: number | null;
  targetGrade: number | null;
  targetStep: number | null;
  lastPromotionDate?: ISODate;
  baseDateUsed?: ISODate;
  serviceYearsCounted: number | null;
  serviceMonthsCounted: number | null;
  serviceDaysCounted: number | null;
  requiredYears: number | null;
  delayDays: number;
  advanceDays: number;
  expectedDueDate?: ISODate;
  remainingDays: number | null;
  currentSalary: number | null;
  expectedSalaryAfterPromotion: number | null;
  financialDifference: number | null;
  statusCode: PromotionStatusCode;
  statusLabel: string;
  reason?: string;
  requiredConditions: string[];
  missingFields: string[];
  warnings: string[];
  basis: CalculationBasisItem[];
  canApprove: boolean;
}

export interface PromotionReviewState {
  id: ID; // employeeId
  employeeId: ID;
  checkedConditions: Record<string, boolean>;
  statusOverride?: 'under_review' | 'conditions_met' | 'not_eligible' | 'completed';
  overrideReason?: string;
  orderNumber?: string;
  orderDate?: ISODate;
  updatedAt: ISODateTime;
}

export interface AllowanceTransaction {
  id: ID;
  employeeId: ID;
  employeeNumber: string;
  fullName: string;
  scaleVersionId: ID;
  scaleVersionName: string;
  previousGrade: number;
  previousStep: number;
  newStep: number;
  previousSalary: number;
  incrementAmount: number;
  newSalary: number;
  dueDate: ISODate;
  approvalDate: ISODate;
  orderNumber?: string;
  orderDate?: ISODate;
  batchId?: ID;
  notes?: string;
  basisSnapshot: CalculationBasisItem[];
  createdAt: ISODateTime;
  isDemo?: boolean;
}

export interface PromotionTransaction {
  id: ID;
  employeeId: ID;
  employeeNumber: string;
  fullName: string;
  scaleVersionId: ID;
  scaleVersionName: string;
  previousGrade: number;
  newGrade: number;
  previousStep: number;
  newStep: number;
  previousSalary: number;
  newSalary: number;
  difference: number;
  dueDate: ISODate;
  approvalDate: ISODate;
  orderNumber?: string;
  orderDate?: ISODate;
  batchId?: ID;
  notes?: string;
  basisSnapshot: CalculationBasisItem[];
  createdAt: ISODateTime;
  isDemo?: boolean;
}

export interface AdministrativeOrder {
  id: ID;
  orderNumber: string;
  orderDate: ISODate;
  orderType: 'allowance' | 'promotion' | 'transfer' | 'leave' | 'penalty' | 'appointment' | 'other';
  movementType?: string;
  institutionId?: ID;
  institutionName?: string;
  employeeIds: ID[];
  employeeNames?: string[];
  notes?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachmentDataUrl?: string; // Stored locally inside IndexedDB
  isDemo?: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  revision: number;
}

/* ============================================================================
   Excel Auditor & Template Mapping
   ============================================================================ */

export type ExcelFieldKey =
  | 'employeeNumber'
  | 'fullName'
  | 'institutionName'
  | 'departmentName'
  | 'jobTitle'
  | 'certificate'
  | 'specialization'
  | 'appointmentDate'
  | 'commencementDate'
  | 'currentGrade'
  | 'currentStep'
  | 'nextStep'
  | 'nominalSalary'
  | 'incrementAmount'
  | 'newSalary'
  | 'lastAllowanceDate'
  | 'allowanceDueDate'
  | 'lastPromotionDate'
  | 'promotionDueDate'
  | 'targetGrade'
  | 'targetStep'
  | 'salaryAfterPromotion'
  | 'serviceDurationText'
  | 'operationType'
  | 'orderNumber'
  | 'orderDate'
  | 'notes';

export interface ExcelTemplate {
  id: ID;
  name: string;
  purpose: 'audit' | 'import' | 'both';
  sheetName?: string;
  headerRowIndex: number; // 1-based row index in Excel
  dataStartRowIndex: number; // 1-based row index in Excel
  columnMappings: Partial<Record<ExcelFieldKey, string>>; // fieldKey -> header label or column letter (e.g. "A")
  notes?: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export type AuditClassification =
  | 'confirmed_error' // أخطاء مؤكدة
  | 'needs_review' // ملاحظات تحتاج إلى تدقيق
  | 'missing_data' // بيانات ناقصة
  | 'valid_checked'; // بيانات صحيحة وفق الفحوص المنفذة

export type AuditCategory = 'allowance' | 'promotion' | 'data';

export type AuditIssueResolution = 'pending' | 'accepted' | 'ignored';

export interface AuditIssue {
  id: ID;
  rowNumber: number; // 1-based Excel row
  employeeId?: ID;
  employeeNumber: string;
  fullName: string;
  category: AuditCategory;
  classification: Exclude<AuditClassification, 'valid_checked'>;
  issueType: string;
  fieldKey?: ExcelFieldKey;
  excelValue: string;
  calculatedValue: string;
  reason: string;
  suggestedCorrection: string;
  resolution: AuditIssueResolution;
  resolutionNote?: string;
  resolvedAt?: ISODateTime;
  /** Structured patch to apply if user explicitly clicks "اعتماد التصحيح" */
  proposedPatch?: Partial<Employee>;
}

export interface AuditedRowSummary {
  rowNumber: number;
  employeeNumber: string;
  fullName: string;
  matchedEmployeeId?: ID;
  matchMethod: 'employee_number' | 'name_only' | 'unmatched';
  classification: AuditClassification;
  issueCount: number;
  raw: Record<string, string>;
}

export interface AuditReport {
  id: ID;
  fileName: string;
  mode: 'audit_only' | 'import_and_update';
  templateName?: string;
  scaleVersionName?: string;
  executedAt: ISODateTime;
  totalRows: number;
  validCheckedCount: number;
  confirmedErrorCount: number;
  needsReviewCount: number;
  missingDataCount: number;
  issues: AuditIssue[];
  rows: AuditedRowSummary[];
  notes?: string;
}

/* ============================================================================
   Import Batch (with full Undo)
   ============================================================================ */

export interface ImportBatchRecord {
  id: ID;
  fileName: string;
  importedAt: ISODateTime;
  addedEmployeeIds: ID[];
  updatedSnapshots: Array<{ employeeId: ID; before: Employee }>;
  skippedCount: number;
  undone: boolean;
  undoneAt?: ISODateTime;
}

/* ============================================================================
   Immutable Audit Log
   ============================================================================ */

export type AuditActionType =
  | 'employee_add'
  | 'employee_update'
  | 'employee_archive'
  | 'employee_restore'
  | 'employee_transfer'
  | 'grade_step_change'
  | 'salary_change'
  | 'allowance_approve'
  | 'promotion_approve'
  | 'excel_import'
  | 'excel_import_undo'
  | 'audit_correction_accept'
  | 'audit_issue_ignore'
  | 'scale_change'
  | 'rules_change'
  | 'order_add'
  | 'service_event_add'
  | 'service_event_delete'
  | 'institution_change'
  | 'backup_create'
  | 'backup_restore'
  | 'security_change'
  | 'demo_load'
  | 'demo_clear'
  | 'sync_event';

export interface AuditLogEntry {
  id: ID;
  action: AuditActionType;
  actionLabel: string;
  entityType: string;
  entityId?: ID;
  entityLabel?: string;
  oldValue?: string;
  newValue?: string;
  reason?: string;
  timestamp: ISODateTime;
}

/* ============================================================================
   Backup, Security & Sync Settings
   ============================================================================ */

export interface BackupRecord {
  id: ID;
  fileName: string;
  createdAt: ISODateTime;
  encrypted: boolean;
  checksumSha256: string;
  recordCounts: Record<string, number>;
  sizeBytes: number;
  kind: 'manual' | 'auto_snapshot';
}

export interface AutoBackupSnapshot {
  id: ID;
  createdAt: ISODateTime;
  checksumSha256: string;
  payloadJson: string;
}

export interface SecuritySettings {
  id: 'default';
  passwordHashHex: string;
  passwordSaltHex: string;
  iterations: number;
  autoLockMinutes: number; // 0 = disabled
  passwordUpdatedAt: ISODateTime;
}

export interface AppPreferences {
  id: 'default';
  dateFormat: DateDisplayFormat;
  defaultDirectorate: string;
  defaultHealthSector: string;
  browserNotificationsEnabled: boolean;
  autoBackupEnabled: boolean;
  autoBackupIntervalDays: number;
  lastAutoBackupAt?: ISODateTime;
  demoModeActive: boolean;
}

export interface SyncConfig {
  id: 'default';
  enabled: boolean;
  endpointUrl: string; // e.g., http://localhost:4100 or https://your-server
  deviceId: string;
  deviceLabel: string;
  encryptInTransitNote?: string;
  lastSyncAt?: ISODateTime;
  lastSyncStatus: 'idle' | 'syncing' | 'success' | 'error' | 'offline';
  lastSyncMessage?: string;
  pendingConflicts: SyncConflict[];
}

export interface SyncConflict {
  id: ID;
  table: string;
  recordId: ID;
  localRevision: number;
  remoteRevision: number;
  localUpdatedAt: ISODateTime;
  remoteUpdatedAt: ISODateTime;
  localRecord: unknown;
  remoteRecord: unknown;
  summary: string;
}
