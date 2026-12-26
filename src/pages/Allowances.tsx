import React, { useMemo, useState } from 'react';
import { TrendingUp, CheckCircle2, Eye, Download } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { AllowanceCalculationResult } from '../types';
import { calculateAllowance } from '../engine/calculationEngine';
import { formatIQD, gradeLabel, todayISO } from '../engine/dateUtils';
import { generateId } from '../engine/cryptoService';
import { exportToExcel } from '../engine/excelExport';
import { Modal } from '../components/Modal';

export const Allowances: React.FC = () => {
  const { employees, institutions, salaryScales, serviceEvents, rulesConfig, refreshAll, notify, fmtDate } = useApp();
  const [filterStatus, setFilterStatus] = useState<'all' | 'due' | 'approaching' | 'incomplete'>('all');
  const [filterInst, setFilterInst] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [basisItem, setBasisItem] = useState<AllowanceCalculationResult | null>(null);
  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState(todayISO());

  const rows = useMemo(() => {
    const today = todayISO();
    return employees
      .filter((e) => e.status === 'active')
      .filter((e) => filterInst === 'all' || e.institutionId === filterInst)
      .map((emp) => ({ emp, calc: calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig, today) }))
      .filter(({ calc }) => {
        if (filterStatus === 'due') return calc.status === 'due_now' || calc.status === 'overdue';
        if (filterStatus === 'approaching') return calc.status === 'approaching';
        if (filterStatus === 'incomplete')
          return calc.status === 'incomplete_data' || calc.status === 'missing_scale' || calc.status === 'missing_rules';
        return true;
      })
      .sort((a, b) => (a.calc.adjustedDueDate ?? '9999-12-31').localeCompare(b.calc.adjustedDueDate ?? '9999-12-31'));
  }, [employees, salaryScales, serviceEvents, rulesConfig, filterInst, filterStatus]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const approveSelected = async () => {
    const targets = rows.filter((r) => selectedIds.includes(r.emp.id) && r.calc.canApprove);
    if (!targets.length) {
      notify('لا توجد علاوات مستحقة وجاهزة للاعتماد ضمن الموظفين المحددين.', 'warning');
      return;
    }
    const batchId = generateId('albatch');
    const now = new Date().toISOString();
    const approveDate = todayISO();

    for (const { emp, calc } of targets) {
      if (
        calc.nextStep === null ||
        calc.nextSalary === null ||
        calc.currentSalary === null ||
        calc.currentGrade === null ||
        calc.currentStep === null ||
        !calc.scaleVersionId
      ) {
        continue;
      }
      await db.allowanceTransactions.add({
        id: generateId('altx'),
        employeeId: emp.id,
        employeeNumber: emp.employeeNumber,
        fullName: emp.fullName,
        scaleVersionId: calc.scaleVersionId,
        scaleVersionName: calc.scaleVersionName || '',
        previousGrade: calc.currentGrade,
        previousStep: calc.currentStep,
        newStep: calc.nextStep,
        previousSalary: calc.currentSalary,
        incrementAmount: calc.annualIncrement ?? 0,
        newSalary: calc.nextSalary,
        dueDate: calc.adjustedDueDate || approveDate,
        approvalDate: approveDate,
        orderNumber: orderNumber.trim() || undefined,
        orderDate: orderDate || undefined,
        batchId,
        basisSnapshot: calc.basis,
        createdAt: now,
        isDemo: emp.isDemo,
      });

      await db.employees.update(emp.id, {
        currentStep: calc.nextStep,
        nominalSalary: calc.nextSalary,
        lastAllowanceDate: calc.adjustedDueDate || approveDate,
        lastOrderNumber: orderNumber.trim() || emp.lastOrderNumber,
        lastOrderDate: orderDate || emp.lastOrderDate,
        updatedAt: now,
        revision: (emp.revision ?? 1) + 1,
      });

      await db.serviceEvents.add({
        id: generateId('ev'),
        employeeId: emp.id,
        employeeNumber: emp.employeeNumber,
        type: 'allowance_granted',
        title: `منح علاوة سنوية (مرحلة ${calc.currentStep} ← ${calc.nextStep})`,
        startDate: calc.adjustedDueDate || approveDate,
        orderNumber: orderNumber.trim() || undefined,
        orderDate: orderDate || undefined,
        previousGrade: calc.currentGrade,
        newGrade: calc.currentGrade,
        previousStep: calc.currentStep,
        newStep: calc.nextStep,
        previousSalary: calc.currentSalary,
        newSalary: calc.nextSalary,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      });

      await logAuditEvent({
        action: 'allowance_approve',
        actionLabel: 'اعتماد علاوة سنوية',
        entityType: 'employee',
        entityId: emp.id,
        entityLabel: `${emp.fullName} (${emp.employeeNumber})`,
        oldValue: { step: calc.currentStep, salary: calc.currentSalary },
        newValue: { step: calc.nextStep, salary: calc.nextSalary, orderNumber },
      });
    }

    setApproveModalOpen(false);
    setSelectedIds([]);
    setOrderNumber('');
    await refreshAll();
    notify(`تم اعتماد العلاوة السنوية لـ ${targets.length} موظف بعد موافقتك.`, 'success');
  };

  const exportList = () => {
    exportToExcel('كشف-العلاوات-السنوية', [
      {
        name: 'العلاوات',
        headers: ['الرقم الوظيفي', 'الاسم', 'الدرجة', 'المرحلة الحالية', 'التالية', 'الراتب الحالي', 'الزيادة', 'الراتب الجديد', 'تاريخ الاستحقاق', 'المتبقي (يوم)', 'الحالة'],
        rows: rows.map(({ emp, calc }) => [
          emp.employeeNumber,
          emp.fullName,
          calc.currentGrade ?? '—',
          calc.currentStep ?? '—',
          calc.nextStep ?? '—',
          formatIQD(calc.currentSalary),
          formatIQD(calc.annualIncrement),
          formatIQD(calc.nextSalary),
          fmtDate(calc.adjustedDueDate),
          calc.remainingDays ?? '—',
          calc.statusLabel,
        ]),
      },
    ]);
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>نظام العلاوات السنوية</h1>
          <p>حساب مستقل وشفاف مع إظهار أساس كل عملية، ولا تُعتمد أي علاوة إلا بموافقة صريحة من المدير.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={exportList}>
            <Download size={15} /> تصدير Excel
          </button>
          <button type="button" className="btn btn-success" disabled={selectedIds.length === 0} onClick={() => setApproveModalOpen(true)}>
            <CheckCircle2 size={15} /> اعتماد المحدد ({selectedIds.length})
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <div className="filter-bar">
            <select className="form-select" style={{ width: 190 }} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
              <option value="all">جميع الحالات</option>
              <option value="due">مستحق / متأخر</option>
              <option value="approaching">اقترب موعده</option>
              <option value="incomplete">بيانات / قواعد ناقصة</option>
            </select>
            <select className="form-select" style={{ width: 220 }} value={filterInst} onChange={(e) => setFilterInst(e.target.value)}>
              <option value="all">جميع المؤسسات</option>
              {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><TrendingUp size={17} /> جدول استحقاقات العلاوات ({rows.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && selectedIds.length === rows.filter((r) => r.calc.canApprove).length}
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? rows.filter((r) => r.calc.canApprove).map((r) => r.emp.id) : [])
                    }
                  />
                </th>
                <th>الموظف</th>
                <th>الدرجة / المرحلة</th>
                <th>الراتب الحالي ← بعد العلاوة</th>
                <th>الزيادة السنوية</th>
                <th>الاستحقاق المعدل</th>
                <th>المتبقي</th>
                <th>الحالة</th>
                <th>أساس الحساب</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={9} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا توجد سجلات مطابقة.</td></tr>
              ) : (
                rows.map(({ emp, calc }) => (
                  <tr key={emp.id}>
                    <td>
                      <input type="checkbox" disabled={!calc.canApprove} checked={selectedIds.includes(emp.id)} onChange={() => toggleSelect(emp.id)} />
                    </td>
                    <td>
                      <div className="fw-600">{emp.fullName}</div>
                      <div className="text-xs text-muted num">{emp.employeeNumber}</div>
                    </td>
                    <td className="num">{calc.currentGrade ?? '—'} / {calc.currentStep ?? '—'} ← {calc.nextStep ?? '—'}</td>
                    <td className="num">{formatIQD(calc.currentSalary)} ← <strong>{formatIQD(calc.nextSalary)}</strong></td>
                    <td className="num text-success fw-600">{formatIQD(calc.annualIncrement)}</td>
                    <td className="num">{fmtDate(calc.adjustedDueDate)}</td>
                    <td className="num">{calc.remainingDays === null ? '—' : `${calc.remainingDays} يوم`}</td>
                    <td>
                      <span className={`badge ${calc.canApprove ? 'badge-success' : calc.status === 'approaching' ? 'badge-warning' : calc.status === 'incomplete_data' || calc.status === 'missing_rules' || calc.status === 'missing_scale' ? 'badge-danger' : 'badge-muted'}`}>
                        {calc.statusLabel}
                      </span>
                    </td>
                    <td>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setBasisItem(calc)}>
                        <Eye size={13} /> عرض الأساس
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={Boolean(basisItem)} onClose={() => setBasisItem(null)} title={basisItem ? `أساس احتساب العلاوة: ${basisItem.fullName}` : ''}>
        {basisItem && (
          <div className="stack-md">
            {basisItem.warnings.map((w, i) => <div key={i} className="alert alert-warning">{w}</div>)}
            <ul className="basis-list">
              {basisItem.basis.map((b, i) => (
                <li key={i} className="basis-item">
                  <span>{b.label}</span>
                  <strong>{b.value}</strong>
                </li>
              ))}
            </ul>
            <div className="text-xs text-muted">
              {basisItem.currentGrade ? gradeLabel(basisItem.currentGrade) : ''} • نسخة الجدول: {basisItem.scaleVersionName || 'غير متوفرة'}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={approveModalOpen}
        onClose={() => setApproveModalOpen(false)}
        title="تأكيد اعتماد العلاوات السنوية المحددة"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setApproveModalOpen(false)}>إلغاء</button>
            <button type="button" className="btn btn-success" onClick={approveSelected}>تأكيد الاعتماد النهائي</button>
          </>
        }
      >
        <div className="stack-sm">
          <div className="alert alert-info">سيتم تحديث المرحلة والراتب الاسمي وتاريخ آخر علاوة وتوثيق الأمر الإداري لـ <strong>{selectedIds.length}</strong> موظف.</div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">رقم الأمر الإداري</label>
              <input className="form-input" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="اختياري..." />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ الأمر الإداري</label>
              <input type="date" className="form-input" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
};
