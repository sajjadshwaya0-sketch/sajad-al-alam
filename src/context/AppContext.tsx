import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { db, createDefaultPreferences, createDefaultRulesConfig, createDefaultSyncConfig, ensureDefaultConfigs } from '../db/database';
import type {
  AdministrativeOrder,
  AllowanceTransaction,
  AppPreferences,
  AuditLogEntry,
  AuditReport,
  BackupRecord,
  CalculationRulesConfig,
  Department,
  Employee,
  ExcelTemplate,
  ImportBatchRecord,
  Institution,
  PageId,
  PromotionReviewState,
  PromotionTransaction,
  SalaryScaleVersion,
  SecuritySettings,
  ServiceEvent,
  SyncConfig,
} from '../types';
import { generateId } from '../engine/cryptoService';
import { formatDateDisplay } from '../engine/dateUtils';
import { saveAutoSnapshotIfDue } from '../engine/backupService';

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

interface AppContextValue {
  ready: boolean;
  page: PageId;
  setPage: (p: PageId) => void;
  focusEmployeeId: string | null;
  openEmployeeProfile: (id: string) => void;
  clearFocusEmployee: () => void;

  // Live DB data
  institutions: Institution[];
  departments: Department[];
  employees: Employee[];
  salaryScales: SalaryScaleVersion[];
  serviceEvents: ServiceEvent[];
  allowanceTransactions: AllowanceTransaction[];
  promotionTransactions: PromotionTransaction[];
  promotionReviews: PromotionReviewState[];
  adminOrders: AdministrativeOrder[];
  excelTemplates: ExcelTemplate[];
  auditReports: AuditReport[];
  importBatches: ImportBatchRecord[];
  auditLogs: AuditLogEntry[];
  backupRecords: BackupRecord[];
  rulesConfig: CalculationRulesConfig;
  preferences: AppPreferences;
  syncConfig: SyncConfig;
  securitySettings: SecuritySettings | null;

  refreshAll: () => Promise<void>;
  notify: (text: string, type?: ToastMessage['type']) => void;
  fmtDate: (iso?: string | null) => string;

  // Connectivity & Security
  isOnline: boolean;
  isLocked: boolean;
  hasPasswordSetup: boolean;
  unlockApp: () => void;
  lockApp: () => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<PageId>('dashboard');
  const [focusEmployeeId, setFocusEmployeeId] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [isLocked, setIsLocked] = useState<boolean>(true);
  const [hasPasswordSetup, setHasPasswordSetup] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [salaryScales, setSalaryScales] = useState<SalaryScaleVersion[]>([]);
  const [serviceEvents, setServiceEvents] = useState<ServiceEvent[]>([]);
  const [allowanceTransactions, setAllowanceTransactions] = useState<AllowanceTransaction[]>([]);
  const [promotionTransactions, setPromotionTransactions] = useState<PromotionTransaction[]>([]);
  const [promotionReviews, setPromotionReviews] = useState<PromotionReviewState[]>([]);
  const [adminOrders, setAdminOrders] = useState<AdministrativeOrder[]>([]);
  const [excelTemplates, setExcelTemplates] = useState<ExcelTemplate[]>([]);
  const [auditReports, setAuditReports] = useState<AuditReport[]>([]);
  const [importBatches, setImportBatches] = useState<ImportBatchRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [backupRecords, setBackupRecords] = useState<BackupRecord[]>([]);
  const [rulesConfig, setRulesConfig] = useState<CalculationRulesConfig>(() => createDefaultRulesConfig());
  const [preferences, setPreferences] = useState<AppPreferences>(() => createDefaultPreferences());
  const [syncConfig, setSyncConfig] = useState<SyncConfig>(() => createDefaultSyncConfig());
  const [securitySettings, setSecuritySettings] = useState<SecuritySettings | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((text: string, type: ToastMessage['type'] = 'info') => {
    const id = generateId('tst');
    setToasts((prev) => [...prev.slice(-4), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshAll = useCallback(async () => {
    await ensureDefaultConfigs();
    const [
      inst,
      deps,
      emps,
      scales,
      events,
      allowTx,
      promoTx,
      promoRev,
      orders,
      tmpls,
      reports,
      batches,
      logs,
      backups,
      rules,
      prefs,
      sync,
      sec,
    ] = await Promise.all([
      db.institutions.toArray(),
      db.departments.toArray(),
      db.employees.toArray(),
      db.salaryScales.toArray(),
      db.serviceEvents.toArray(),
      db.allowanceTransactions.toArray(),
      db.promotionTransactions.toArray(),
      db.promotionReviews.toArray(),
      db.adminOrders.toArray(),
      db.excelTemplates.toArray(),
      db.auditReports.orderBy('executedAt').reverse().toArray(),
      db.importBatches.orderBy('importedAt').reverse().toArray(),
      db.auditLogs.orderBy('timestamp').reverse().limit(500).toArray(),
      db.backupRecords.orderBy('createdAt').reverse().toArray(),
      db.rulesConfig.get('default'),
      db.preferences.get('default'),
      db.syncConfig.get('default'),
      db.securitySettings.get('default'),
    ]);

    setInstitutions(inst);
    setDepartments(deps);
    setEmployees(emps);
    setSalaryScales(scales);
    setServiceEvents(events);
    setAllowanceTransactions(allowTx);
    setPromotionTransactions(promoTx);
    setPromotionReviews(promoRev);
    setAdminOrders(orders);
    setExcelTemplates(tmpls);
    setAuditReports(reports);
    setImportBatches(batches);
    setAuditLogs(logs);
    setBackupRecords(backups);
    if (rules) setRulesConfig(rules);
    if (prefs) setPreferences(prefs);
    if (sync) setSyncConfig(sync);
    setSecuritySettings(sec ?? null);
    setHasPasswordSetup(Boolean(sec?.passwordHashHex));
  }, []);

  useEffect(() => {
    refreshAll()
      .then(() => {
        setReady(true);
        // Run periodic local backup snapshot silently if enabled and due
        saveAutoSnapshotIfDue().catch(() => {});
      })
      .catch((err) => {
        console.error('Failed to initialize database:', err);
        setReady(true);
      });
  }, [refreshAll]);

  // Network online/offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      notify('تمت استعادة الاتصال بالإنترنت.', 'success');
    };
    const onOffline = () => {
      setIsOnline(false);
      notify('أنت تعمل الآن دون إنترنت — جميع البيانات محفوظة محلياً.', 'warning');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [notify]);

  // Inactivity Auto-Lock timer
  useEffect(() => {
    if (isLocked || !hasPasswordSetup) return;
    const mins = securitySettings?.autoLockMinutes ?? 15;
    if (mins <= 0) return;

    let timer: number;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setIsLocked(true);
        notify('تم قفل التطبيق تلقائياً بعد فترة عدم نشاط.', 'info');
      }, mins * 60_000);
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [isLocked, hasPasswordSetup, securitySettings?.autoLockMinutes, notify]);

  const openEmployeeProfile = useCallback((id: string) => {
    setFocusEmployeeId(id);
    setPage('employees');
  }, []);

  const clearFocusEmployee = useCallback(() => setFocusEmployeeId(null), []);
  const unlockApp = useCallback(() => setIsLocked(false), []);
  const lockApp = useCallback(() => setIsLocked(true), []);

  const fmtDate = useCallback(
    (iso?: string | null) => formatDateDisplay(iso, preferences.dateFormat),
    [preferences.dateFormat],
  );

  return (
    <AppContext.Provider
      value={{
        ready,
        page,
        setPage,
        focusEmployeeId,
        openEmployeeProfile,
        clearFocusEmployee,
        institutions,
        departments,
        employees,
        salaryScales,
        serviceEvents,
        allowanceTransactions,
        promotionTransactions,
        promotionReviews,
        adminOrders,
        excelTemplates,
        auditReports,
        importBatches,
        auditLogs,
        backupRecords,
        rulesConfig,
        preferences,
        syncConfig,
        securitySettings,
        refreshAll,
        notify,
        fmtDate,
        isOnline,
        isLocked,
        hasPasswordSetup,
        unlockApp,
        lockApp,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
