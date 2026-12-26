import React, { useMemo, useState } from 'react';
import { Layers, Download, FileCheck2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import { calculateAllowance, calculatePromotion } from '../engine/calculationEngine';
import { formatIQD, todayISO } from '../engine/dateUtils';
import { generateId } from '../engine/cryptoService';
import { exportToExcel } from '../engine/excelExport';

export const BatchTransactions: React.FC = () => {
  const { employees, institutions, salaryScales, serviceEvents, rulesConfig, promotionReviews, refreshAll, notify, fmtDate } = useApp();
  const [txType, setTxType] = useState<'allowance' | 'promotion'>('allowance');
  const [filterInst, setFilterInst] = useState('all');
  const [filterGrade, setFilterGrade] = useState('all');
  const [filterMonth, setFilterMonth] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState(todayISO());

  const list = useMemo(() => {
    const today = todayISO();
    return employees
      .filter((e) => e.status === 'active')
      .filter((e) => filterInst === 'all' || e.institutionId === filterInst)
      .filter((e) => filterGrade === 'all' || String(e.currentGrade) === filterGrade)
      .map((emp) => {
        if (txType === 'allowance') {
          const calc = calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig, today);
          return {
            emp,
            dueDate: calc.adjustedDueDate,
            summary: `مرحلة ${calc.currentStep ?? '—'} ← ${calc.nextStep ?? '—'}`,
            currentSalary: calc.currentSalary,
            newSalary: calc.nextSalary,
            statusLabel: calc.statusLabel,
            ready: calc.canApprove,
          };
        }
        const rev = promotionReviews.find((r) => r.employeeId === emp.id);
        const calc = calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, today, rev);
        return {
          emp,
          dueDate: calc.expectedDueDate,
          summary: `درجة ${calc.currentGrade ?? '—'} ← ${calc.targetGrade ?? '—'}`,
          currentSalary: calc.currentSalary,
          newSalary: calc.expectedSalaryAfterPromotion,
          statusLabel: calc.statusLabel,
          ready: calc.canApprove,
        };
      })
      .filter((item) => !filterMonth || item.dueDate?.slice(0, 7) === filterMonth);
  }, [employees, txType, filterInst, filterGrade, filterMonth, salaryScales, serviceEvents, rulesConfig, promotionReviews]);

  const exportGroup = () => {
    const targets = selectedIds.length ? list.filter((x) => selectedIds.includes(x.emp.id)) : list;
    exportToExcel(`كشف-جماعي-${txType === 'allowance' ? 'علاوات' : 'ترفيعات'}`, [
      {
        name: 'المعاملة الجماعية',
        headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'الحركة المقترحة', 'الراتب الحالي', 'الراتب الجديد', 'تاريخ الاستحقاق', 'الحالة'],
        rows: targets.map((t) => [
          t.emp.employeeNumber,
          t.emp.fullName,
          institutions.find((i) => i.id === t.emp.institutionId)?.name || t.emp.institutionName || '—',
          t.summary,
          formatIQD(t.currentSalary),
          formatIQD(t.newSalary),
          fmtDate(t.dueDate),
          t.statusLabel,
        ]),
      },
    ]);
  };

  const createBatchOrder = async () => {
    const targets = list.filter((x) => selectedIds.includes(x.emp.id));
    if (!targets.length || !orderNumber.trim()) {
      notify('حدد موظفين وأدخل رقم الأمر الإداري لإنشاء الكشف الجماعي.', 'warning');
      return;
    }
    const now = new Date().toISOString();
    await db.adminOrders.add({
      id: generateId('ord'),
      orderNumber: orderNumber.trim(),
      orderDate,
      orderType: txType,
      movementType: txType === 'allowance' ? 'معاملة علاوات جماعية' : 'معاملة ترفيعات جماعية',
      institutionId: filterInst !== 'all' ? filterInst : undefined,
      employeeIds: targets.map((t) => t.emp.id),
      employeeNames: targets.map((t) => t.emp.fullName),
      notes: `أمر جماعي لـ ${targets.length} موظف.`,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });
    await logAuditEvent({
      action: 'order_add',
      actionLabel: 'تسجيل أمر إداري جماعي',
      entityType: 'admin_order',
      entityLabel: orderNumber.trim(),
      newValue: { count: targets.length, type: txType },
    });
    setOrderNumber('');
    await refreshAll();
    notify(`تم تسجيل الأمر الإداري الجماعي وربطه بـ ${targets.length} موظف.`, 'success');
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>نظام المعاملات الجماعية</h1>
          <p>تصفية وتحديد مجموعة موظفين حسب المؤسسة أو الدرجة أو الشهر لإنشاء كشوفات وأوامر إدارية جماعية.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={exportGroup}>
            <Download size={15} /> تصدير المجموعة (Excel)
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-body stack-sm">
          <div className="filter-bar">
            <select className="form-select" style={{ width: 170 }} value={txType} onChange={(e) => { setTxType(e.target.value as 'allowance' | 'promotion'); setSelectedIds([]); }}>
              <option value="allowance">العلاوات الجماعية</option>
              <option value="promotion">الترفيعات الجماعية</option>
            </select>
            <select className="form-select" style={{ width: 200 }} value={filterInst} onChange={(e) => setFilterInst(e.target.value)}>
              <option value="all">جميع المؤسسات</option>
              {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <select className="form-select" style={{ width: 140 }} value={filterGrade} onChange={(e) => setFilterGrade(e.target.value)}>
              <option value="all">كل الدرجات</option>
              {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g} value={String(g)}>درجة {g}</option>)}
            </select>
            <input type="month" className="form-input" style={{ width: 170 }} value={filterMonth} onChange={(e) => setFilterMonth(e.target.value)} />
          </div>

          <div className="filter-bar" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <input className="form-input" style={{ maxWidth: 220 }} placeholder="رقم الأمر الإداري الجماعي..." value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
            <input type="date" className="form-input" style={{ maxWidth: 170 }} value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" onClick={createBatchOrder}>
              <FileCheck2 size={15} /> تسجيل أمر إداري للمحددين ({selectedIds.length})
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><Layers size={17} /> الموظفون ضمن المعاملة ({list.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    checked={list.length > 0 && selectedIds.length === list.length}
                    onChange={(e) => setSelectedIds(e.target.checked ? list.map((x) => x.emp.id) : [])}
                  />
                </th>
                <th>الموظف</th>
                <th>المؤسسة</th>
                <th>الحركة</th>
                <th>الراتب الحالي ← الجديد</th>
                <th>تاريخ الاستحقاق</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {list.map((item) => (
                <tr key={item.emp.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(item.emp.id)}
                      onChange={() => setSelectedIds((p) => (p.includes(item.emp.id) ? p.filter((x) => x !== item.emp.id) : [...p, item.emp.id]))}
                    />
                  </td>
                  <td><div className="fw-600">{item.emp.fullName}</div><div className="text-xs text-muted num">{item.emp.employeeNumber}</div></td>
                  <td>{institutions.find((i) => i.id === item.emp.institutionId)?.name || item.emp.institutionName || '—'}</td>
                  <td>{item.summary}</td>
                  <td className="num">{formatIQD(item.currentSalary)} ← <strong>{formatIQD(item.newSalary)}</strong></td>
                  <td className="num">{fmtDate(item.dueDate)}</td>
                  <td><span className={`badge ${item.ready ? 'badge-success' : 'badge-muted'}`}>{item.statusLabel}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
