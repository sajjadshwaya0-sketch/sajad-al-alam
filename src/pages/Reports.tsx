import React, { useMemo, useState } from 'react';
import { FileBarChart2, Download, Printer, Columns3, ArrowUp, ArrowDown } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SERVICE_EVENT_LABELS } from '../db/database';
import { calculateAllowance, calculatePromotion } from '../engine/calculationEngine';
import { formatIQD, gradeLabel, todayISO } from '../engine/dateUtils';
import { exportToExcel } from '../engine/excelExport';

type ReportKey =
  | 'monthly_allowances'
  | 'monthly_promotions'
  | 'by_grade'
  | 'by_step'
  | 'nominal_salaries'
  | 'by_institution'
  | 'upcoming'
  | 'missing_data'
  | 'service_history'
  | 'allowance_promo_history'
  | 'excel_audit';

const REPORT_TITLES: Record<ReportKey, string> = {
  monthly_allowances: 'كشف العلاوات الشهرية',
  monthly_promotions: 'كشف الترفيعات الشهرية',
  by_grade: 'كشف الموظفين حسب الدرجة',
  by_step: 'كشف الموظفين حسب المرحلة',
  nominal_salaries: 'كشف الرواتب الاسمية',
  by_institution: 'كشف الموظفين حسب المؤسسة',
  upcoming: 'كشف الاستحقاقات القادمة',
  missing_data: 'كشف الموظفين ذوي نقص البيانات',
  service_history: 'كشف سجل الخدمة الوظيفية',
  allowance_promo_history: 'كشف تاريخ العلاوات والترفيعات',
  excel_audit: 'تقرير تدقيق Excel',
};

interface BuiltReport {
  headers: string[];
  rows: string[][];
}

export const Reports: React.FC = () => {
  const {
    employees,
    institutions,
    salaryScales,
    serviceEvents,
    rulesConfig,
    promotionReviews,
    allowanceTransactions,
    promotionTransactions,
    auditReports,
    fmtDate,
  } = useApp();

  const [reportKey, setReportKey] = useState<ReportKey>('monthly_allowances');
  const [filterInst, setFilterInst] = useState('all');
  const [filterMonth, setFilterMonth] = useState(todayISO().slice(0, 7));
  const [showColPicker, setShowColPicker] = useState(false);
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>({});
  const [colOrder, setColOrder] = useState<string[]>([]);

  const built = useMemo<BuiltReport>(() => {
    const today = todayISO();
    const active = employees
      .filter((e) => e.status === 'active')
      .filter((e) => filterInst === 'all' || e.institutionId === filterInst);
    const getInst = (id: string, fallback?: string) => institutions.find((i) => i.id === id)?.name || fallback || '—';

    if (reportKey === 'monthly_allowances') {
      const data = active
        .map((e) => ({ e, a: calculateAllowance(e, salaryScales, serviceEvents, rulesConfig, today) }))
        .filter(({ a }) => !filterMonth || a.adjustedDueDate?.slice(0, 7) === filterMonth);
      return {
        headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'الدرجة', 'المرحلة الحالية', 'المرحلة التالية', 'الراتب الحالي', 'الزيادة', 'الراتب بعد العلاوة', 'تاريخ الاستحقاق', 'الحالة'],
        rows: data.map(({ e, a }) => [e.employeeNumber, e.fullName, getInst(e.institutionId, e.institutionName), String(a.currentGrade ?? '—'), String(a.currentStep ?? '—'), String(a.nextStep ?? '—'), formatIQD(a.currentSalary), formatIQD(a.annualIncrement), formatIQD(a.nextSalary), fmtDate(a.adjustedDueDate), a.statusLabel]),
      };
    }
    if (reportKey === 'monthly_promotions') {
      const data = active
        .map((e) => ({ e, p: calculatePromotion(e, salaryScales, serviceEvents, rulesConfig, today, promotionReviews.find((r) => r.employeeId === e.id)) }))
        .filter(({ p }) => !filterMonth || p.expectedDueDate?.slice(0, 7) === filterMonth);
      return {
        headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'الدرجة الحالية', 'الدرجة التالية', 'الراتب الحالي', 'المتوقع بعد الترفيع', 'الفرق', 'الاستحقاق المتوقع', 'الحالة'],
        rows: data.map(({ e, p }) => [e.employeeNumber, e.fullName, getInst(e.institutionId, e.institutionName), String(p.currentGrade ?? '—'), String(p.targetGrade ?? '—'), formatIQD(p.currentSalary), formatIQD(p.expectedSalaryAfterPromotion), formatIQD(p.financialDifference), fmtDate(p.expectedDueDate), p.statusLabel]),
      };
    }
    if (reportKey === 'by_grade') {
      const map = new Map<number, number>();
      for (const e of active) if (e.currentGrade) map.set(e.currentGrade, (map.get(e.currentGrade) ?? 0) + 1);
      return {
        headers: ['الدرجة الوظيفية', 'عدد الموظفين'],
        rows: Array.from(map.entries()).sort((a, b) => b[0] - a[0]).map(([g, c]) => [gradeLabel(g), String(c)]),
      };
    }
    if (reportKey === 'by_step') {
      const map = new Map<number, number>();
      for (const e of active) if (e.currentStep) map.set(e.currentStep, (map.get(e.currentStep) ?? 0) + 1);
      return {
        headers: ['المرحلة الوظيفية', 'عدد الموظفين'],
        rows: Array.from(map.entries()).sort((a, b) => a[0] - b[0]).map(([s, c]) => [`المرحلة ${s}`, String(c)]),
      };
    }
    if (reportKey === 'nominal_salaries') {
      return {
        headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'الدرجة', 'المرحلة', 'الراتب الاسمي (IQD)'],
        rows: active.map((e) => [e.employeeNumber, e.fullName, getInst(e.institutionId, e.institutionName), String(e.currentGrade ?? '—'), String(e.currentStep ?? '—'), formatIQD(e.nominalSalary)]),
      };
    }
    if (reportKey === 'by_institution') {
      return {
        headers: ['اسم المؤسسة', 'نوعها', 'عدد الموظفين الفعالين', 'مجموع الرواتب الاسمية'],
        rows: institutions.map((i) => {
          const emps = active.filter((e) => e.institutionId === i.id);
          const sum = emps.reduce((s, e) => s + (e.nominalSalary ?? 0), 0);
          return [i.name, i.type, String(emps.length), formatIQD(sum)];
        }),
      };
    }
    if (reportKey === 'upcoming') {
      const rows: string[][] = [];
      for (const e of active) {
        const a = calculateAllowance(e, salaryScales, serviceEvents, rulesConfig, today);
        if (a.remainingDays !== null && a.remainingDays <= 90 && a.status !== 'max_step') {
          rows.push([e.employeeNumber, e.fullName, 'علاوة سنوية', fmtDate(a.adjustedDueDate), String(a.remainingDays), a.statusLabel]);
        }
        const p = calculatePromotion(e, salaryScales, serviceEvents, rulesConfig, today, promotionReviews.find((r) => r.employeeId === e.id));
        if (p.remainingDays !== null && p.remainingDays <= 90 && p.statusCode !== 'completed') {
          rows.push([e.employeeNumber, e.fullName, 'ترفيع وظيفي', fmtDate(p.expectedDueDate), String(p.remainingDays), p.statusLabel]);
        }
      }
      rows.sort((x, y) => Number(x[4]) - Number(y[4]));
      return { headers: ['الرقم الوظيفي', 'الاسم الكامل', 'نوع الاستحقاق', 'التاريخ', 'المتبقي (يوم)', 'الحالة'], rows };
    }
    if (reportKey === 'missing_data') {
      const rows: string[][] = [];
      for (const e of active) {
        const missing: string[] = [];
        if (e.currentGrade === null) missing.push('الدرجة');
        if (e.currentStep === null) missing.push('المرحلة');
        if (e.nominalSalary === null) missing.push('الراتب الاسمي');
        if (!e.lastAllowanceDate && !e.commencementDate && !e.appointmentDate) missing.push('تاريخ الأساس للعلاوة');
        if (!e.institutionId) missing.push('المؤسسة');
        if (missing.length) rows.push([e.employeeNumber, e.fullName, getInst(e.institutionId, e.institutionName), missing.join('، ')]);
      }
      return { headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'الحقول الناقصة'], rows };
    }
    if (reportKey === 'service_history') {
      return {
        headers: ['الرقم الوظيفي', 'الاسم', 'نوع الحدث', 'الوصف', 'البداية', 'النهاية', 'الأيام', 'رقم الأمر'],
        rows: serviceEvents.map((ev) => {
          const e = employees.find((x) => x.id === ev.employeeId);
          return [e?.employeeNumber || ev.employeeNumber || '—', e?.fullName || '—', SERVICE_EVENT_LABELS[ev.type], ev.title, fmtDate(ev.startDate), fmtDate(ev.endDate), String(ev.days ?? '—'), ev.orderNumber || '—'];
        }),
      };
    }
    if (reportKey === 'allowance_promo_history') {
      const combined = [
        ...allowanceTransactions.map((t) => [t.employeeNumber, t.fullName, 'علاوة', `${t.previousGrade}/${t.previousStep} ← ${t.previousGrade}/${t.newStep}`, formatIQD(t.previousSalary), formatIQD(t.newSalary), fmtDate(t.approvalDate), t.orderNumber || '—']),
        ...promotionTransactions.map((t) => [t.employeeNumber, t.fullName, 'ترفيع', `${t.previousGrade}/${t.previousStep} ← ${t.newGrade}/${t.newStep}`, formatIQD(t.previousSalary), formatIQD(t.newSalary), fmtDate(t.approvalDate), t.orderNumber || '—']),
      ];
      return { headers: ['الرقم الوظيفي', 'الاسم', 'العملية', 'التغيير', 'الراتب السابق', 'الراتب الجديد', 'تاريخ الاعتماد', 'رقم الأمر'], rows: combined };
    }
    // excel_audit
    const latest = auditReports[0];
    if (!latest) return { headers: ['ملاحظة'], rows: [['لا توجد تقارير تدقيق Excel منفذة بعد.']] };
    return {
      headers: ['الصف', 'الرقم الوظيفي', 'الاسم', 'نوع الخطأ', 'في Excel', 'المحسوب', 'الحالة'],
      rows: latest.issues.map((i) => [String(i.rowNumber), i.employeeNumber, i.fullName, i.issueType, i.excelValue, i.calculatedValue, i.resolution === 'accepted' ? 'معتمد' : i.resolution === 'ignored' ? 'متجاهل' : 'معلق']),
    };
  }, [reportKey, employees, institutions, salaryScales, serviceEvents, rulesConfig, promotionReviews, allowanceTransactions, promotionTransactions, auditReports, filterInst, filterMonth, fmtDate]);

  const effectiveOrder = useMemo(() => {
    const valid = colOrder.filter((h) => built.headers.includes(h));
    const missing = built.headers.filter((h) => !valid.includes(h));
    return [...valid, ...missing];
  }, [colOrder, built.headers]);

  const visibleHeaders = effectiveOrder.filter((h) => !hiddenCols[h]);
  const visibleRows = built.rows.map((r) => visibleHeaders.map((h) => r[built.headers.indexOf(h)] ?? '—'));

  const moveCol = (header: string, dir: -1 | 1) => {
    const idx = effectiveOrder.indexOf(header);
    const target = idx + dir;
    if (target < 0 || target >= effectiveOrder.length) return;
    const next = [...effectiveOrder];
    [next[idx], next[target]] = [next[target], next[idx]];
    setColOrder(next);
  };

  const selectReport = (key: ReportKey) => {
    setReportKey(key);
    setHiddenCols({});
    setColOrder([]);
  };

  return (
    <div className="stack-md">
      <div className="page-header no-print">
        <div>
          <h1>التقارير والكشوفات الرسمية</h1>
          <p>11 تقريراً متكاملاً قابلاً للتصفية وتخصيص وترتيب الأعمدة والطباعة (PDF عربي واضح) والتصدير إلى Excel.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={() => setShowColPicker((v) => !v)}>
            <Columns3 size={15} /> تخصيص الأعمدة
          </button>
          <button type="button" className="btn btn-outline" onClick={() => exportToExcel(REPORT_TITLES[reportKey], [{ name: REPORT_TITLES[reportKey], headers: visibleHeaders, rows: visibleRows }])}>
            <Download size={15} /> تصدير Excel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Printer size={15} /> طباعة / PDF
          </button>
        </div>
      </div>

      <div className="card no-print">
        <div className="card-body">
          <div className="filter-bar">
            <select className="form-select" style={{ maxWidth: 280 }} value={reportKey} onChange={(e) => selectReport(e.target.value as ReportKey)}>
              {(Object.entries(REPORT_TITLES) as Array<[ReportKey, string]>).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select className="form-select" style={{ maxWidth: 220 }} value={filterInst} onChange={(e) => setFilterInst(e.target.value)}>
              <option value="all">جميع المؤسسات</option>
              {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            {(reportKey === 'monthly_allowances' || reportKey === 'monthly_promotions') && (
              <input type="month" className="form-input" style={{ maxWidth: 180 }} value={filterMonth} onChange={(e) => setFilterMonth(e.target.value)} />
            )}
          </div>

          {showColPicker && (
            <div className="mt-2" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <div className="text-xs fw-700 mb-2">إظهار / إخفاء وإعادة ترتيب الأعمدة:</div>
              <div className="row-gap">
                {effectiveOrder.map((h, idx) => (
                  <div key={h} className="basis-item" style={{ padding: '5px 8px', gap: 6 }}>
                    <label className="checkbox-row text-xs">
                      <input type="checkbox" checked={!hiddenCols[h]} onChange={(e) => setHiddenCols((p) => ({ ...p, [h]: !e.target.checked }))} />
                      <span>{h}</span>
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 2 }} disabled={idx === 0} onClick={() => moveCol(h, -1)}><ArrowUp size={12} /></button>
                    <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 2 }} disabled={idx === effectiveOrder.length - 1} onClick={() => moveCol(h, 1)}><ArrowDown size={12} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="print-only">
        <div className="print-header">
          <div>
            <h2 style={{ margin: 0 }}>{REPORT_TITLES[reportKey]}</h2>
            <div>علاوات وترفيعات قطاع الاعلام — sajad al-alam</div>
          </div>
          <div>تاريخ الإصدار: {fmtDate(todayISO())}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><FileBarChart2 size={17} /> {REPORT_TITLES[reportKey]} ({visibleRows.length} سجل)</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {visibleHeaders.map((h) => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr><td colSpan={visibleHeaders.length} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا توجد بيانات مطابقة لهذا التقرير.</td></tr>
              ) : (
                visibleRows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => <td key={ci}>{cell}</td>)}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="print-only print-signatures">
        <div>تنظيم وحدة العلاوات والترفيعات<br /><br />________________</div>
        <div>التدقيق المالي<br /><br />________________</div>
        <div>مدير القطاع<br /><br />________________</div>
      </div>
    </div>
  );
};
