import React, { useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Building2,
  Table2,
  TrendingUp,
  Award,
  ClipboardList,
  FileSpreadsheet,
  Upload,
  Layers,
  FileBarChart2,
  FileCheck2,
  CalendarDays,
  History,
  Settings,
  Menu,
  X,
  Wifi,
  WifiOff,
  Lock,
  Bell,
  RefreshCw,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useApp } from '../context/AppContext';
import type { PageId } from '../types';
import { calculateAllowance, calculatePromotion } from '../engine/calculationEngine';
import { clearDemoData } from '../engine/demoData';

interface NavGroup {
  label: string;
  items: Array<{ id: PageId; label: string; icon: React.ReactNode; highlight?: boolean }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'الرئيسية والإدارة',
    items: [
      { id: 'dashboard', label: 'لوحة التحكم', icon: <LayoutDashboard size={18} /> },
      { id: 'employees', label: 'إدارة الموظفين', icon: <Users size={18} /> },
      { id: 'structure', label: 'الهيكل الإداري', icon: <Building2 size={18} /> },
      { id: 'salary-scales', label: 'جداول الرواتب والقواعد', icon: <Table2 size={18} /> },
    ],
  },
  {
    label: 'التدقيق والاستحقاقات',
    items: [
      { id: 'excel-auditor', label: 'مدقق ملفات Excel', icon: <FileSpreadsheet size={18} />, highlight: true },
      { id: 'allowances', label: 'العلاوات السنوية', icon: <TrendingUp size={18} /> },
      { id: 'promotions', label: 'الترفيعات الوظيفية', icon: <Award size={18} /> },
      { id: 'service-records', label: 'سجل الخدمة الوظيفية', icon: <ClipboardList size={18} /> },
      { id: 'batch-transactions', label: 'المعاملات الجماعية', icon: <Layers size={18} /> },
      { id: 'employee-import', label: 'استيراد الموظفين (Excel)', icon: <Upload size={18} /> },
    ],
  },
  {
    label: 'التوثيق والتقارير',
    items: [
      { id: 'reports', label: 'التقارير والكشوفات', icon: <FileBarChart2 size={18} /> },
      { id: 'admin-orders', label: 'الأوامر الإدارية', icon: <FileCheck2 size={18} /> },
      { id: 'calendar', label: 'التقويم والتنبيهات', icon: <CalendarDays size={18} /> },
      { id: 'audit-log', label: 'سجل الحركات والتغييرات', icon: <History size={18} /> },
    ],
  },
  {
    label: 'النظام والحماية',
    items: [{ id: 'settings', label: 'الإعدادات والنسخ والمزامنة', icon: <Settings size={18} /> }],
  },
];

export const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'لوحة التحكم الرئيسية',
  employees: 'إدارة ملفات الموظفين',
  structure: 'الهيكل الإداري للقطاع',
  'salary-scales': 'جداول الدرجات والرواتب وقواعد الحساب',
  allowances: 'نظام العلاوات السنوية',
  promotions: 'نظام الترفيعات الوظيفية',
  'service-records': 'سجل الخدمة الوظيفية التفصيلي',
  'excel-auditor': 'مدقق ملفات Excel الذكي',
  'employee-import': 'الاستيراد الجماعي للموظفين',
  'batch-transactions': 'نظام المعاملات الجماعية',
  reports: 'التقارير والكشوفات الرسمية',
  'admin-orders': 'سجل الأوامر الإدارية',
  calendar: 'التقويم والتنبيهات والاستحقاقات',
  'audit-log': 'سجل الحركات والتغييرات (Audit Log)',
  settings: 'الإعدادات والأمان والنسخ الاحتياطي والمزامنة',
};

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    page,
    setPage,
    isOnline,
    syncConfig,
    lockApp,
    employees,
    salaryScales,
    serviceEvents,
    rulesConfig,
    promotionReviews,
    preferences,
    refreshAll,
    notify,
    toasts,
    dismissToast,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);

  // Count active alerts for badge
  const alertCount = useMemo(() => {
    const active = employees.filter((e) => e.status === 'active');
    let count = 0;
    for (const emp of active) {
      const a = calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig);
      if (a.status === 'due_now' || a.status === 'overdue' || a.status === 'approaching') count++;
      const rev = promotionReviews.find((r) => r.employeeId === emp.id);
      const p = calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, undefined, rev);
      if (p.statusCode === 'preliminary_due' || p.statusCode === 'conditions_met' || p.statusCode === 'approaching') count++;
    }
    return count;
  }, [employees, salaryScales, serviceEvents, rulesConfig, promotionReviews]);

  const navigate = (id: PageId) => {
    setPage(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleClearDemo = async () => {
    if (!window.confirm('هل أنت متأكد من حذف جميع البيانات التجريبية بالكامل؟ لن تتأثر بياناتك الحقيقية.')) return;
    await clearDemoData();
    await refreshAll();
    notify('تم حذف جميع البيانات التجريبية بنجاح.', 'success');
  };

  const syncLabel = !syncConfig.enabled
    ? 'مزامنة معطلة (محلي)'
    : syncConfig.lastSyncStatus === 'syncing'
      ? 'جارٍ المزامنة...'
      : syncConfig.lastSyncStatus === 'success'
        ? 'تمت المزامنة'
        : syncConfig.lastSyncStatus === 'error'
          ? 'تنبيه مزامنة'
          : syncConfig.lastSyncStatus === 'offline'
            ? 'بانتظار الإنترنت'
            : 'جاهز للمزامنة';

  return (
    <div className="app-shell">
      <div className={`sidebar-backdrop ${mobileOpen ? 'open' : ''}`} onClick={() => setMobileOpen(false)} />

      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} aria-label="القائمة الرئيسية">
        <div className="sidebar-brand">
          <BrandLogo size={38} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="sidebar-brand-title">علاوات وترفيعات قطاع الاعلام</div>
            <div className="sidebar-brand-sub">sajad al-alam</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon no-print"
            style={{ color: '#fff', display: mobileOpen ? 'inline-flex' : 'none' }}
            onClick={() => setMobileOpen(false)}
            aria-label="إغلاق القائمة"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${page === item.id ? 'active' : ''} ${item.highlight ? 'highlight' : ''}`}
                  onClick={() => navigate(item.id)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.id === 'calendar' && alertCount > 0 && <span className="nav-badge num">{alertCount}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="row-between">
            <span className="row-gap" style={{ gap: 6 }}>
              {isOnline ? <Wifi size={14} color="#34d399" /> : <WifiOff size={14} color="#fbbf24" />}
              <span>{isOnline ? 'متصل بالشبكة' : 'دون إنترنت'}</span>
            </span>
            <span className="row-gap" style={{ gap: 5 }}>
              <RefreshCw size={12} />
              <span>{syncLabel}</span>
            </span>
          </div>
          <div className="text-xs" style={{ opacity: 0.7 }}>
            تخزين محلي آمن • <span className="ltr-num">IQD</span> • تقويم ميلادي
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-right">
            <button
              type="button"
              className="menu-toggle"
              onClick={() => setMobileOpen(true)}
              aria-label="فتح القائمة"
            >
              <Menu size={20} />
            </button>
            <div className="topbar-title-wrap">
              <div className="topbar-title">{PAGE_TITLES[page]}</div>
              <div className="topbar-subtitle">علاوات وترفيعات قطاع الاعلام • المدير العام للنظام</div>
            </div>
          </div>

          <div className="topbar-left">
            <span className={`badge ${isOnline ? 'badge-success' : 'badge-warning'}`} title="حالة الاتصال">
              {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
              <span>{isOnline ? 'محلي + متصل' : 'دون إنترنت'}</span>
            </span>

            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => navigate('calendar')}
              title="التنبيهات والاستحقاقات"
            >
              <Bell size={15} />
              {alertCount > 0 && <span className="badge badge-danger num">{alertCount}</span>}
            </button>

            <button type="button" className="btn btn-outline btn-sm" onClick={lockApp} title="قفل النظام">
              <Lock size={15} />
              <span>قفل</span>
            </button>
          </div>
        </header>

        {preferences.demoModeActive && (
          <div className="demo-banner no-print">
            <div className="row-gap">
              <AlertTriangle size={17} />
              <span>
                <strong>الوضع التجريبي مفعل:</strong> بعض السجلات وجداول الرواتب المعروضة هي بيانات توضيحية اصطناعية
                للتجربة فقط وليست جداول أو بيانات رسمية.
              </span>
            </div>
            <button type="button" className="btn btn-warning btn-sm" onClick={handleClearDemo}>
              <Trash2 size={14} />
              حذف جميع البيانات التجريبية
            </button>
          </div>
        )}

        <main className="content-container">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="bottom-nav no-print" aria-label="تنقل سريع للهاتف">
        <div className="bottom-nav-inner">
          <button type="button" className={`bottom-nav-btn ${page === 'dashboard' ? 'active' : ''}`} onClick={() => navigate('dashboard')}>
            <LayoutDashboard size={19} />
            <span>الرئيسية</span>
          </button>
          <button type="button" className={`bottom-nav-btn ${page === 'employees' ? 'active' : ''}`} onClick={() => navigate('employees')}>
            <Users size={19} />
            <span>الموظفون</span>
          </button>
          <button type="button" className={`bottom-nav-btn ${page === 'excel-auditor' ? 'active' : ''}`} onClick={() => navigate('excel-auditor')}>
            <FileSpreadsheet size={19} />
            <span>المدقق</span>
          </button>
          <button type="button" className={`bottom-nav-btn ${page === 'reports' ? 'active' : ''}`} onClick={() => navigate('reports')}>
            <FileBarChart2 size={19} />
            <span>التقارير</span>
          </button>
          <button type="button" className={`bottom-nav-btn`} onClick={() => setMobileOpen(true)}>
            <Menu size={19} />
            <span>المزيد</span>
          </button>
        </div>
      </nav>

      {/* Toasts */}
      <div className="toast-container no-print" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            <span style={{ flex: 1 }}>{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', padding: 2 }}
              aria-label="إغلاق التنبيه"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
