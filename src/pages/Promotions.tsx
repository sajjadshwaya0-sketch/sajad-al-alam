import React, { useMemo, useState } from 'react';
import { Award, CheckCircle2, ClipboardCheck, Download } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { PromotionCalculationResult, PromotionReviewState, PromotionStatusCode } from '../types';
import { calculatePromotion, PROMOTION_STATUS_LABELS } from '../engine/calculationEngine';
import { formatIQD, gradeLabel, todayISO } from '../engine/dateUtils';
import { generateId } from '../engine/cryptoService';
import { exportToExcel } from '../engine/excelExport';
import { Modal } from '../components/Modal';

export const Promotions: React.FC = () => {
  const { employees, salaryScales, serviceEvents, rulesConfig, promotionReviews, refreshAll, notify, fmtDate } = useApp();
  const [filterStatus, setFilterStatus] = useState<'all' | PromotionStatusCode>('all');
  const [reviewTarget, setReviewTarget] = useState<PromotionCalculationResult | null>(null);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [overrideStatus, setOverrideStatus] = useState<'' | 'under_review' | 'conditions_met' | 'not_eligible'>('');
  const [overrideReason, setOverrideReason] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState(todayISO());

  const rows = useMemo(() => {
    const today = todayISO();
    return employees
      .filter((e) => e.status === 'active')
      .map((emp) => {
        const rev = promotionReviews.find((r) => r.employeeId === emp.id);
        return { emp, rev, calc: calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, today, rev) };
      })
      .filter(({ calc }) => filterStatus === 'all' || calc.statusCode === filterStatus)
      .sort((a, b) => (a.calc.expectedDueDate ?? '9999-12-31').localeCompare(b.calc.expectedDueDate ?? '9999-12-31'));
  }, [employees, salaryScales, serviceEvents, rulesConfig, promotionReviews, filterStatus]);

  const openReview = (calc: PromotionCalculationResult, rev?: PromotionReviewState) => {
    setReviewTarget(calc);
    setCheckedMap(rev?.checkedConditions ? { ...rev.checkedConditions } : {});
    setOverrideStatus(rev?.statusOverride && rev.statusOverride !== 'completed' ? rev.statusOverride : '');
    setOverrideReason(rev?.overrideReason || '');
    setOrderNumber(rev?.orderNumber || '');
    setOrderDate(rev?.orderDate || todayISO());
  };

  const saveReviewState = async () => {
    if (!reviewTarget) return;
    await db.promotionReviews.put({
      id: reviewTarget.employeeId,
      employeeId: reviewTarget.employeeId,
      checkedConditions: checkedMap,
      statusOverride: overrideStatus || undefined,
      overrideReason: overrideReason.trim() || undefined,
      orderNumber: orderNumber.trim() || undefined,
      orderDate: orderDate || undefined,
      updatedAt: new Date().toISOString(),
    });
    await refreshAll();
    setReviewTarget(null);
    notify('تم حفظ حالة مراجعة الترفيع والشروط.', 'success');
  };

  const approveFinalPromotion = async () => {
    if (!reviewTarget) return;
    const emp = employees.find((e) => e.id === reviewTarget.employeeId);
    if (!emp || !reviewTarget.targetGrade || !reviewTarget.targetStep || !reviewTarget.expectedSalaryAfterPromotion || !reviewTarget.scaleVersionId) {
      notify('بيانات الترفيع غير مكتملة للاعتماد النهائي.', 'error');
      return;
    }
    const allChecked = reviewTarget.requiredConditions.every((c) => checkedMap[c] === true);
    if (!allChecked) {
      notify('يجب التأشير على جميع شروط الترفيع قبل الاعتماد النهائي.', 'warning');
      return;
    }
    if (!window.confirm(`تأكيد الترفيع النهائي للموظف ${emp.fullName} من الدرجة ${reviewTarget.currentGrade} إلى ${reviewTarget.targetGrade}؟`)) {
      return;
    }

    const now = new Date().toISOString();
    const approveDate = todayISO();

    await db.promotionTransactions.add({
      id: generateId('prtx'),
      employeeId: emp.id,
      employeeNumber: emp.employeeNumber,
      fullName: emp.fullName,
      scaleVersionId: reviewTarget.scaleVersionId,
      scaleVersionName: reviewTarget.scaleVersionName || '',
      previousGrade: reviewTarget.currentGrade!,
      newGrade: reviewTarget.targetGrade,
      previousStep: reviewTarget.currentStep!,
      newStep: reviewTarget.targetStep,
      previousSalary: reviewTarget.currentSalary ?? 0,
      newSalary: reviewTarget.expectedSalaryAfterPromotion,
      difference: reviewTarget.financialDifference ?? 0,
      dueDate: reviewTarget.expectedDueDate || approveDate,
      approvalDate: approveDate,
      orderNumber: orderNumber.trim() || undefined,
      orderDate: orderDate || undefined,
      basisSnapshot: reviewTarget.basis,
      createdAt: now,
      isDemo: emp.isDemo,
    });

    await db.employees.update(emp.id, {
      currentGrade: reviewTarget.targetGrade,
      currentStep: reviewTarget.targetStep,
      nominalSalary: reviewTarget.expectedSalaryAfterPromotion,
      lastPromotionDate: reviewTarget.expectedDueDate || approveDate,
      lastOrderNumber: orderNumber.trim() || emp.lastOrderNumber,
      lastOrderDate: orderDate || emp.lastOrderDate,
      updatedAt: now,
      revision: (emp.revision ?? 1) + 1,
    });

    await db.promotionReviews.put({
      id: emp.id,
      employeeId: emp.id,
      checkedConditions: checkedMap,
      statusOverride: 'completed',
      overrideReason: 'تم اعتماد الترفيع النهائي بموافقة المدير.',
      orderNumber: orderNumber.trim() || undefined,
      orderDate: orderDate || undefined,
      updatedAt: now,
    });

    await db.serviceEvents.add({
      id: generateId('ev'),
      employeeId: emp.id,
      employeeNumber: emp.employeeNumber,
      type: 'promotion_granted',
      title: `ترفيع وظيفي (درجة ${reviewTarget.currentGrade} ← ${reviewTarget.targetGrade})`,
      startDate: reviewTarget.expectedDueDate || approveDate,
      orderNumber: orderNumber.trim() || undefined,
      orderDate: orderDate || undefined,
      previousGrade: reviewTarget.currentGrade!,
      newGrade: reviewTarget.targetGrade,
      previousStep: reviewTarget.currentStep!,
      newStep: reviewTarget.targetStep,
      previousSalary: reviewTarget.currentSalary ?? 0,
      newSalary: reviewTarget.expectedSalaryAfterPromotion,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });

    await logAuditEvent({
      action: 'promotion_approve',
      actionLabel: 'اعتماد ترفيع وظيفي نهائي',
      entityType: 'employee',
      entityId: emp.id,
      entityLabel: `${emp.fullName} (${emp.employeeNumber})`,
      oldValue: { grade: reviewTarget.currentGrade, step: reviewTarget.currentStep, salary: reviewTarget.currentSalary },
      newValue: { grade: reviewTarget.targetGrade, step: reviewTarget.targetStep, salary: reviewTarget.expectedSalaryAfterPromotion, orderNumber },
    });

    await refreshAll();
    setReviewTarget(null);
    notify('تم اعتماد الترفيع وتحديث ملف الموظف وسجل الخدمة بنجاح.', 'success');
  };

  const exportList = () => {
    exportToExcel('كشف-الترفيعات-الوظيفية', [
      {
        name: 'الترفيعات',
        headers: ['الرقم الوظيفي', 'الاسم', 'الدرجة الحالية', 'التالية', 'المرحلة الحالية', 'المدة المحتسبة', 'الاستحقاق المتوقع', 'الراتب الحالي', 'المتوقع بعد الترفيع', 'الفرق', 'الحالة', 'السبب'],
        rows: rows.map(({ emp, calc }) => [
          emp.employeeNumber,
          emp.fullName,
          calc.currentGrade ?? '—',
          calc.targetGrade ?? '—',
          calc.currentStep ?? '—',
          calc.serviceYearsCounted !== null ? `${calc.serviceYearsCounted}س ${calc.serviceMonthsCounted}ش ${calc.serviceDaysCounted}ي` : '—',
          fmtDate(calc.expectedDueDate),
          formatIQD(calc.currentSalary),
          formatIQD(calc.expectedSalaryAfterPromotion),
          formatIQD(calc.financialDifference),
          calc.statusLabel,
          calc.reason || '',
        ]),
      },
    ]);
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>نظام الترفيعات الوظيفية</h1>
          <p>لا يُعتبر مرور 4 سنوات موافقة تلقائية؛ جميع الترفيعات تخضع لقواعد وشروط قابلة للتعديل وموافقة المدير الصريحة.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={exportList}>
            <Download size={15} /> تصدير Excel
          </button>
        </div>
      </div>

      {/* Status filter pills */}
      <div className="row-gap">
        <button type="button" className={`btn btn-sm ${filterStatus === 'all' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setFilterStatus('all')}>
          الكل ({employees.filter((e) => e.status === 'active').length})
        </button>
        {(Object.keys(PROMOTION_STATUS_LABELS) as PromotionStatusCode[]).map((code) => (
          <button
            key={code}
            type="button"
            className={`btn btn-sm ${filterStatus === code ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setFilterStatus(code)}
          >
            {PROMOTION_STATUS_LABELS[code]}
          </button>
        ))}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><Award size={17} /> قائمة مراجعة الترفيعات ({rows.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الموظف</th>
                <th>الدرجة الحالية ← التالية</th>
                <th>تاريخ آخر ترفيع</th>
                <th>المدة المحتسبة</th>
                <th>الاستحقاق المتوقع</th>
                <th>الفرق المالي</th>
                <th>الحالة والسبب</th>
                <th>المراجعة</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا يوجد موظفون ضمن هذه الحالة.</td></tr>
              ) : (
                rows.map(({ emp, rev, calc }) => (
                  <tr key={emp.id}>
                    <td>
                      <div className="fw-600">{emp.fullName}</div>
                      <div className="text-xs text-muted num">{emp.employeeNumber}</div>
                    </td>
                    <td className="num fw-600">{calc.currentGrade ?? '—'} ← {calc.targetGrade ?? '—'}</td>
                    <td className="num">{fmtDate(calc.lastPromotionDate)}</td>
                    <td className="text-xs">{calc.serviceYearsCounted !== null ? `${calc.serviceYearsCounted} سنة، ${calc.serviceMonthsCounted} شهر، ${calc.serviceDaysCounted} يوم` : '—'}</td>
                    <td className="num">{fmtDate(calc.expectedDueDate)}</td>
                    <td className="num text-success fw-600">{formatIQD(calc.financialDifference)}</td>
                    <td style={{ maxWidth: 260 }}>
                      <span className={`badge ${calc.statusCode === 'conditions_met' || calc.statusCode === 'completed' ? 'badge-success' : calc.statusCode === 'preliminary_due' || calc.statusCode === 'approaching' ? 'badge-warning' : calc.statusCode === 'under_review' ? 'badge-info' : 'badge-muted'}`}>
                        {calc.statusLabel}
                      </span>
                      {calc.reason && <div className="text-xs text-muted mt-1">{calc.reason}</div>}
                    </td>
                    <td>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => openReview(calc, rev)}>
                        <ClipboardCheck size={14} /> تدقيق / شروط
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title={reviewTarget ? `مراجعة وتدقيق ترفيع: ${reviewTarget.fullName}` : ''}
        size="lg"
        footer={
          reviewTarget && (
            <>
              <button type="button" className="btn btn-outline" onClick={() => setReviewTarget(null)}>إغلاق</button>
              <button type="button" className="btn btn-primary" onClick={saveReviewState}>حفظ حالة المراجعة</button>
              <button
                type="button"
                className="btn btn-success"
                disabled={!reviewTarget.targetGrade || !reviewTarget.expectedSalaryAfterPromotion || !reviewTarget.scaleVersionId}
                onClick={approveFinalPromotion}
              >
                <CheckCircle2 size={15} /> اعتماد الترفيع النهائي
              </button>
            </>
          )
        }
      >
        {reviewTarget && (
          <div className="stack-md">
            <div className="grid grid-3">
              <div className="basis-item" style={{ flexDirection: 'column' }}>
                <span className="text-xs text-muted">الانتقال</span>
                <strong>{gradeLabel(reviewTarget.currentGrade)} ← {gradeLabel(reviewTarget.targetGrade)}</strong>
              </div>
              <div className="basis-item" style={{ flexDirection: 'column' }}>
                <span className="text-xs text-muted">الراتب الحالي ← المتوقع</span>
                <strong>{formatIQD(reviewTarget.currentSalary)} ← {formatIQD(reviewTarget.expectedSalaryAfterPromotion)}</strong>
              </div>
              <div className="basis-item" style={{ flexDirection: 'column' }}>
                <span className="text-xs text-muted">الفرق المالي</span>
                <strong className="text-success">{formatIQD(reviewTarget.financialDifference)}</strong>
              </div>
            </div>

            <div>
              <div className="fw-700 text-sm mb-2">قائمة شروط الترفيع الواجب التحقق منها يدوياً:</div>
              <div className="stack-sm">
                {reviewTarget.requiredConditions.map((cond) => (
                  <label key={cond} className="basis-item" style={{ cursor: 'pointer', justifyContent: 'flex-start' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(checkedMap[cond])}
                      onChange={(e) => setCheckedMap((p) => ({ ...p, [cond]: e.target.checked }))}
                    />
                    <span>{cond}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">تحديث حالة المعاملة يدوياً</label>
                <select className="form-select" value={overrideStatus} onChange={(e) => setOverrideStatus(e.target.value as typeof overrideStatus)}>
                  <option value="">تلقائي حسب الشروط والمدة</option>
                  <option value="under_review">قيد المراجعة</option>
                  <option value="conditions_met">مستوفٍ للشروط</option>
                  <option value="not_eligible">غير مستوفٍ للشروط</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">سبب الحالة (اختياري / مطلوب عند الرفض)</label>
                <input className="form-input" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">رقم الأمر الإداري للترفيع</label>
                <input className="form-input" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">تاريخ الأمر الإداري</label>
                <input type="date" className="form-input" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
