import React, { useMemo } from 'react';
import {
  Users,
  Building2,
  TrendingUp,
  Award,
  Clock,
  FileSearch,
  History,
  Bell,
  Table2,
  FileSpreadsheet,
  FlaskConical,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { calculateAllowance, calculatePromotion } from '../engine/calculationEngine';
import { todayISO } from '../engine/dateUtils';
import { loadDemoData } from '../engine/demoData';

const CHART_COLORS = ['#0f2b46', '#1d4e7a', '#0d7a5f', '#c8a24b', '#28659b', '#697b91', '#0a5f49', '#b45309'];

export const Dashboard: React.FC = () => {
  const {
    employees,
    institutions,
    salaryScales,
    serviceEvents,
    rulesConfig,
    promotionReviews,
    auditReports,
    auditLogs,
    setPage,
    openEmployeeProfile,
    fmtDate,
    refreshAll,
    notify,
  } = useApp();

  const stats = useMemo(() => {
    const today = todayISO();
    const currentMonth = today.slice(0, 7);
    const activeEmps = employees.filter((e) => e.status === 'active');

    let allowancesDueMonth = 0;
    let promotionsDueReview = 0;
    let approachingCount = 0;
    const byGradeMap = new Map<number, number>();
    const byStepMap = new Map<number, number>();
    const byInstMap = new Map<string, number>();
    const upcomingAlerts: Array<{
      id: string;
      employeeId: string;
      fullName: string;
      kind: 'allowance' | 'promotion';
      dueDate: string;
      remainingDays: number;
      statusLabel: string;
    }> = [];

    for (const emp of activeEmps) {
      if (emp.currentGrade !== null) {
        byGradeMap.set(emp.currentGrade, (byGradeMap.get(emp.currentGrade) ?? 0) + 1);
      }
      if (emp.currentStep !== null) {
        byStepMap.set(emp.currentStep, (byStepMap.get(emp.currentStep) ?? 0) + 1);
      }
      const instName =
        institutions.find((i) => i.id === emp.institutionId)?.name || emp.institutionName || 'غير محدد';
      byInstMap.set(instName, (byInstMap.get(instName) ?? 0) + 1);

      const allow = calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig, today);
      if (
        allow.adjustedDueDate &&
        (allow.adjustedDueDate.slice(0, 7) === currentMonth || allow.status === 'overdue' || allow.status === 'due_now')
      ) {
        allowancesDueMonth++;
      }
      if (allow.status === 'approaching') approachingCount++;
      if (
        allow.adjustedDueDate &&
        allow.remainingDays !== null &&
        allow.remainingDays <= 90 &&
        allow.status !== 'max_step'
      ) {
        upcomingAlerts.push({
          id: `al_${emp.id}`,
          employeeId: emp.id,
          fullName: emp.fullName,
          kind: 'allowance',
          dueDate: allow.adjustedDueDate,
          remainingDays: allow.remainingDays,
          statusLabel: allow.statusLabel,
        });
      }

      const rev = promotionReviews.find((r) => r.employeeId === emp.id);
      const promo = calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, today, rev);
      if (
        promo.statusCode === 'preliminary_due' ||
        promo.statusCode === 'under_review' ||
        promo.statusCode === 'conditions_met'
      ) {
        promotionsDueReview++;
      }
      if (promo.statusCode === 'approaching') approachingCount++;
      if (
        promo.expectedDueDate &&
        promo.remainingDays !== null &&
        promo.remainingDays <= 90 &&
        promo.statusCode !== 'completed'
      ) {
        upcomingAlerts.push({
          id: `pr_${emp.id}`,
          employeeId: emp.id,
          fullName: emp.fullName,
          kind: 'promotion',
          dueDate: promo.expectedDueDate,
          remainingDays: promo.remainingDays,
          statusLabel: promo.statusLabel,
        });
      }
    }

    const pendingAuditIssues = auditReports.reduce(
      (sum, r) => sum + r.issues.filter((x) => x.resolution === 'pending').length,
      0,
    );

    const gradeData = Array.from(byGradeMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([grade, count]) => ({ name: `درجة ${grade}`, count }));

    const stepData = Array.from(byStepMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([step, count]) => ({ name: `مرحلة ${step}`, count }));

    const instData = Array.from(byInstMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, value]) => ({ name, value }));

    upcomingAlerts.sort((a, b) => a.remainingDays - b.remainingDays);

    return {
      totalEmployees: activeEmps.length,
      archivedEmployees: employees.length - activeEmps.length,
      totalInstitutions: institutions.length,
      allowancesDueMonth,
      promotionsDueReview,
      approachingCount,
      pendingAuditIssues,
      gradeData,
      stepData,
      instData,
      upcomingAlerts: upcomingAlerts.slice(0, 8),
    };
  }, [employees, institutions, salaryScales, serviceEvents, rulesConfig, promotionReviews, auditReports]);

  const handleLoadDemo = async () => {
    await loadDemoData();
    await refreshAll();
    notify('تم تحميل بيانات تجريبية توضيحية مؤقتة. يمكنك حذفها في أي وقت بنقرة واحدة.', 'info');
  };

  const isEmptySetup = employees.length === 0 && salaryScales.length === 0;

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>لوحة التحكم الرئيسية</h1>
          <p>
            ملخص حي مرتبط مباشرة بقاعدة البيانات المحلية — التاريخ:{' '}
            <strong className="num">{fmtDate(todayISO())}</strong>
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-success" onClick={() => setPage('excel-auditor')}>
            <FileSpreadsheet size={16} />
            تدقيق ملف Excel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setPage('employees')}>
            <Users size={16} />
            إدارة الموظفين
          </button>
        </div>
      </div>

      {/* Onboarding Checklist when DB is brand new */}
      {isEmptySetup && (
        <div className="card" style={{ borderColor: '#bfd4ea', background: '#f7fafd' }}>
          <div className="card-header" style={{ background: 'transparent' }}>
            <div className="card-title">
              <CheckCircle2 size={18} color="#0d7a5f" />
              البدء السريع — إعداد نظام العلاوات والترفيعات لأول مرة
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleLoadDemo}>
              <FlaskConical size={14} />
              تجربة ببيانات توضيحية مؤقتة
            </button>
          </div>
          <div className="card-body">
            <p className="text-secondary text-sm mb-2" style={{ marginTop: 0 }}>
              حرصاً على الدقة القانونية والمالية، يبدأ النظام دون جداول رواتب أو مدد مفترضة. يرجى اتباع الخطوات التالية:
            </p>
            <div className="grid grid-3">
              <div className="card">
                <div className="card-body stack-sm">
                  <div className="row-gap">
                    <Table2 size={18} color="#0f2b46" />
                    <strong>1. إدخال جدول الرواتب الرسمي</strong>
                  </div>
                  <span className="text-sm text-muted">
                    أضف إصدار جدول الرواتب المعتمد واستورِده من Excel مع ضبط مدد الاستحقاق وقواعد الإجازات.
                  </span>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setPage('salary-scales')}>
                    الانتقال إلى الجداول <ArrowLeft size={14} />
                  </button>
                </div>
              </div>
              <div className="card">
                <div className="card-body stack-sm">
                  <div className="row-gap">
                    <Building2 size={18} color="#0f2b46" />
                    <strong>2. الهيكل الإداري والموظفون</strong>
                  </div>
                  <span className="text-sm text-muted">
                    أضف المؤسسات والمراكز الصحية ثم سجّل الموظفين يدوياً أو استورِدهم دفعة واحدة من ملف Excel.
                  </span>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setPage('employee-import')}>
                    استيراد من Excel <ArrowLeft size={14} />
                  </button>
                </div>
              </div>
              <div className="card">
                <div className="card-body stack-sm">
                  <div className="row-gap">
                    <FileSpreadsheet size={18} color="#0d7a5f" />
                    <strong>3. تدقيق ملفات العلاوات والترفيعات</strong>
                  </div>
                  <span className="text-sm text-muted">
                    ارفع كشف Excel الجاهز، احفظ قالبه مرة واحدة، واكتشف الأخطاء الحسابية والإدارية فوراً.
                  </span>
                  <button type="button" className="btn btn-success btn-sm" onClick={() => setPage('excel-auditor')}>
                    فتح مدقق Excel <ArrowLeft size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Warnings if scale or rules missing while employees exist */}
      {employees.length > 0 && (salaryScales.length === 0 || rulesConfig.allowanceCycleMonths === null) && (
        <div className="alert alert-warning">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="row-between" style={{ flex: 1 }}>
            <span>
              {salaryScales.length === 0 && 'لم يتم إدخال جدول رواتب رسمي معتمد بعد. '}
              {rulesConfig.allowanceCycleMonths === null && 'لم تُضبط دورة العلاوة السنوية أو مدد الترفيع في الإعدادات. '}
              ستبقى الحسابات المالية في وضع «بيانات/قواعد ناقصة» حتى إدخالها.
            </span>
            <button type="button" className="btn btn-warning btn-sm" onClick={() => setPage('salary-scales')}>
              إكمال الإعداد الآن
            </button>
          </div>
        </div>
      )}

      {/* Live KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">إجمالي الموظفين الفعالين</div>
            <div className="kpi-value num">{stats.totalEmployees}</div>
            <div className="kpi-meta">مؤرشف/موقوف: {stats.archivedEmployees}</div>
          </div>
          <div className="kpi-icon">
            <Users size={20} />
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">المؤسسات والمراكز التابعة</div>
            <div className="kpi-value num">{stats.totalInstitutions}</div>
            <div className="kpi-meta">ضمن الهيكل الإداري للقطاع</div>
          </div>
          <div className="kpi-icon info">
            <Building2 size={20} />
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">العلاوات المستحقة خلال الشهر</div>
            <div className="kpi-value num">{stats.allowancesDueMonth}</div>
            <div className="kpi-meta">بما فيها المتأخرة والمستحقة الآن</div>
          </div>
          <div className="kpi-icon success">
            <TrendingUp size={20} />
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">الترفيعات المستحقة للمراجعة</div>
            <div className="kpi-value num">{stats.promotionsDueReview}</div>
            <div className="kpi-meta">تتطلب تدقيق وموافقة صريحة</div>
          </div>
          <div className="kpi-icon info">
            <Award size={20} />
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">اقترب موعد استحقاقهم</div>
            <div className="kpi-value num">{stats.approachingCount}</div>
            <div className="kpi-meta">ضمن نافذة التنبيه (90/60/30 يوماً)</div>
          </div>
          <div className="kpi-icon warning">
            <Clock size={20} />
          </div>
        </div>

        <div className="kpi-card">
          <div>
            <div className="kpi-label">ملاحظات تدقيق قيد المراجعة</div>
            <div className="kpi-value num">{stats.pendingAuditIssues}</div>
            <div className="kpi-meta">من {auditReports.length} تقرير تدقيق Excel</div>
          </div>
          <div className="kpi-icon danger">
            <FileSearch size={20} />
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">توزيع الموظفين حسب الدرجة الوظيفية</div>
          </div>
          <div className="card-body" style={{ height: 270, direction: 'ltr' }}>
            {stats.gradeData.length === 0 ? (
              <div className="empty-state" style={{ padding: '60px 10px' }}>
                <p>لا توجد بيانات موظفين لعرض الرسم البياني.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.gradeData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="عدد الموظفين" fill="#0f2b46" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">توزيع الموظفين حسب المرحلة الوظيفية</div>
          </div>
          <div className="card-body" style={{ height: 270, direction: 'ltr' }}>
            {stats.stepData.length === 0 ? (
              <div className="empty-state" style={{ padding: '60px 10px' }}>
                <p>لا توجد بيانات مراحل لعرض الرسم البياني.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.stepData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="عدد الموظفين" fill="#0d7a5f" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Distribution by Institution + Notifications + Recent Logs */}
      <div className="grid grid-3">
        <div className="card">
          <div className="card-header">
            <div className="card-title">التوزيع حسب المؤسسات</div>
          </div>
          <div className="card-body" style={{ height: 250, direction: 'ltr' }}>
            {stats.instData.length === 0 ? (
              <div className="empty-state" style={{ padding: '55px 10px' }}>
                <p>لا توجد مؤسسات مرتبطة بموظفين بعد.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={stats.instData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={78} label>
                    {stats.instData.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Bell size={16} />
              إشعارات الاستحقاقات القادمة
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage('calendar')}>
              عرض التقويم
            </button>
          </div>
          <div className="card-body stack-sm" style={{ maxHeight: 270, overflowY: 'auto' }}>
            {stats.upcomingAlerts.length === 0 ? (
              <p className="text-muted text-sm">لا توجد استحقاقات قريبة ضمن الـ 90 يوماً القادمة.</p>
            ) : (
              stats.upcomingAlerts.map((al) => (
                <div
                  key={al.id}
                  className="basis-item"
                  style={{ cursor: 'pointer' }}
                  onClick={() => openEmployeeProfile(al.employeeId)}
                >
                  <div>
                    <div className="fw-600">{al.fullName}</div>
                    <div className="text-xs text-muted">
                      {al.kind === 'allowance' ? 'علاوة سنوية' : 'ترفيع وظيفي'} • {fmtDate(al.dueDate)}
                    </div>
                  </div>
                  <span className={`badge ${al.remainingDays <= 0 ? 'badge-danger' : 'badge-warning'}`}>
                    {al.remainingDays < 0
                      ? `متأخر ${Math.abs(al.remainingDays)} ي`
                      : al.remainingDays === 0
                        ? 'اليوم'
                        : `بعد ${al.remainingDays} ي`}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <History size={16} />
              آخر العمليات والتعديلات
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage('audit-log')}>
              السجل الكامل
            </button>
          </div>
          <div className="card-body stack-sm" style={{ maxHeight: 270, overflowY: 'auto' }}>
            {auditLogs.length === 0 ? (
              <p className="text-muted text-sm">لا توجد عمليات مسجلة بعد.</p>
            ) : (
              auditLogs.slice(0, 7).map((log) => (
                <div key={log.id} className="basis-item">
                  <div>
                    <div className="fw-600">{log.actionLabel}</div>
                    <div className="text-xs text-muted">
                      {log.entityLabel || log.entityType} • {fmtDate(log.timestamp.slice(0, 10))}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
