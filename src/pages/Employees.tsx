import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  UserPlus,
  Edit3,
  Archive,
  RotateCcw,
  Eye,
  TrendingUp,
  Award,
  ClipboardList,
  FileCheck2,
  History,
  AlertCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent, SERVICE_EVENT_LABELS } from '../db/database';
import type { Employee } from '../types';
import { calculateAllowance, calculatePromotion, findScaleRow, resolveSalaryScaleVersion } from '../engine/calculationEngine';
import { formatIQD, gradeLabel, normalizeArabicText, todayISO } from '../engine/dateUtils';
import { generateId } from '../engine/cryptoService';
import { Modal } from '../components/Modal';

const emptyEmployeeForm = (defaultDirectorate = '', defaultSector = 'قطاع الاعلام'): Partial<Employee> => ({
  employeeNumber: '',
  fullName: '',
  directorate: defaultDirectorate,
  healthSector: defaultSector,
  institutionId: '',
  departmentName: '',
  jobTitle: '',
  certificate: '',
  specialization: '',
  appointmentDate: '',
  commencementDate: '',
  currentGrade: null,
  currentStep: null,
  nominalSalary: null,
  lastAllowanceDate: '',
  lastPromotionDate: '',
  nextAllowanceDate: '',
  expectedPromotionDate: '',
  lastOrderNumber: '',
  lastOrderDate: '',
  status: 'active',
  notes: '',
});

export const Employees: React.FC = () => {
  const {
    employees,
    institutions,
    salaryScales,
    serviceEvents,
    promotionReviews,
    adminOrders,
    allowanceTransactions,
    promotionTransactions,
    auditLogs,
    rulesConfig,
    preferences,
    focusEmployeeId,
    clearFocusEmployee,
    refreshAll,
    notify,
    fmtDate,
  } = useApp();

  const [query, setQuery] = useState('');
  const [filterInst, setFilterInst] = useState('all');
  const [filterGrade, setFilterGrade] = useState('all');
  const [filterStep, setFilterStep] = useState('all');
  const [filterStatus, setFilterStatus] = useState<'active' | 'archived' | 'suspended' | 'all'>('active');
  const [sortBy, setSortBy] = useState<'name' | 'number' | 'allowance_due' | 'promotion_due'>('name');

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<Employee>>(() =>
    emptyEmployeeForm(preferences.defaultDirectorate, preferences.defaultHealthSector),
  );

  const [profileEmp, setProfileEmp] = useState<Employee | null>(null);
  const [profileTab, setProfileTab] = useState<'info' | 'allowance' | 'promotion' | 'service' | 'orders' | 'history'>('info');

  const [archiveTarget, setArchiveTarget] = useState<Employee | null>(null);
  const [archiveReason, setArchiveReason] = useState('');

  // Open focused employee if navigated from dashboard/auditor
  useEffect(() => {
    if (!focusEmployeeId) return;
    const found = employees.find((e) => e.id === focusEmployeeId);
    if (found) {
      setProfileEmp(found);
      setProfileTab('info');
    }
    clearFocusEmployee();
  }, [focusEmployeeId, employees, clearFocusEmployee]);

  // Keep open profile synced with DB updates
  useEffect(() => {
    if (!profileEmp) return;
    const latest = employees.find((e) => e.id === profileEmp.id);
    if (latest && latest !== profileEmp) setProfileEmp(latest);
  }, [employees, profileEmp]);

  const activeScale = useMemo(() => resolveSalaryScaleVersion(salaryScales, todayISO()), [salaryScales]);

  const enriched = useMemo(() => {
    const today = todayISO();
    return employees.map((emp) => {
      const allow = calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig, today);
      const rev = promotionReviews.find((r) => r.employeeId === emp.id);
      const promo = calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, today, rev);
      const instName = institutions.find((i) => i.id === emp.institutionId)?.name || emp.institutionName || '—';
      return { emp, allow, promo, instName };
    });
  }, [employees, institutions, salaryScales, serviceEvents, rulesConfig, promotionReviews]);

  const filtered = useMemo(() => {
    const q = normalizeArabicText(query);
    return enriched
      .filter(({ emp }) => {
        if (filterStatus !== 'all' && emp.status !== filterStatus) return false;
        if (filterInst !== 'all' && emp.institutionId !== filterInst) return false;
        if (filterGrade !== 'all' && String(emp.currentGrade) !== filterGrade) return false;
        if (filterStep !== 'all' && String(emp.currentStep) !== filterStep) return false;
        if (q) {
          const hit =
            normalizeArabicText(emp.fullName).includes(q) ||
            normalizeArabicText(emp.employeeNumber).includes(q) ||
            normalizeArabicText(emp.jobTitle).includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.emp.fullName.localeCompare(b.emp.fullName, 'ar');
        if (sortBy === 'number') return a.emp.employeeNumber.localeCompare(b.emp.employeeNumber);
        if (sortBy === 'allowance_due') {
          return (a.allow.adjustedDueDate ?? '9999-12-31').localeCompare(b.allow.adjustedDueDate ?? '9999-12-31');
        }
        return (a.promo.expectedDueDate ?? '9999-12-31').localeCompare(b.promo.expectedDueDate ?? '9999-12-31');
      });
  }, [enriched, query, filterStatus, filterInst, filterGrade, filterStep, sortBy]);

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyEmployeeForm(preferences.defaultDirectorate, preferences.defaultHealthSector));
    setFormOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditingId(emp.id);
    setForm({ ...emp });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const empNum = (form.employeeNumber ?? '').trim();
    const fullName = (form.fullName ?? '').trim();
    if (!empNum || !fullName) {
      notify('الرقم الوظيفي والاسم الرباعي حقول إلزامية.', 'warning');
      return;
    }

    const dup = employees.find(
      (x) => normalizeArabicText(x.employeeNumber) === normalizeArabicText(empNum) && x.id !== editingId,
    );
    if (dup) {
      notify(`الرقم الوظيفي «${empNum}» مسجل مسبقاً للموظف ${dup.fullName}.`, 'error');
      return;
    }

    const instName = institutions.find((i) => i.id === form.institutionId)?.name || form.institutionName || '';
    const now = new Date().toISOString();

    // Auto-fill nominal salary from active scale only if blank and scale matches
    let nominalSalary = form.nominalSalary ?? null;
    if (nominalSalary === null && activeScale && form.currentGrade && form.currentStep) {
      const row = findScaleRow(activeScale, Number(form.currentGrade), Number(form.currentStep));
      if (row) nominalSalary = row.nominalSalary;
    }

    if (editingId) {
      const old = await db.employees.get(editingId);
      if (!old) return;
      const updated: Employee = {
        ...old,
        ...form,
        employeeNumber: empNum,
        fullName,
        institutionName: instName,
        currentGrade: form.currentGrade ? Number(form.currentGrade) : null,
        currentStep: form.currentStep ? Number(form.currentStep) : null,
        nominalSalary: nominalSalary !== null ? Number(nominalSalary) : null,
        updatedAt: now,
        revision: (old.revision ?? 1) + 1,
      };
      await db.employees.put(updated);
      await logAuditEvent({
        action:
          old.currentGrade !== updated.currentGrade || old.currentStep !== updated.currentStep
            ? 'grade_step_change'
            : old.nominalSalary !== updated.nominalSalary
              ? 'salary_change'
              : 'employee_update',
        actionLabel: 'تعديل بيانات موظف',
        entityType: 'employee',
        entityId: updated.id,
        entityLabel: `${updated.fullName} (${updated.employeeNumber})`,
        oldValue: { grade: old.currentGrade, step: old.currentStep, salary: old.nominalSalary },
        newValue: { grade: updated.currentGrade, step: updated.currentStep, salary: updated.nominalSalary },
      });
      notify('تم تحديث ملف الموظف بنجاح.', 'success');
    } else {
      const newEmp: Employee = {
        id: generateId('emp'),
        employeeNumber: empNum,
        fullName,
        directorate: form.directorate || preferences.defaultDirectorate,
        healthSector: form.healthSector || preferences.defaultHealthSector || 'قطاع الاعلام',
        institutionId: form.institutionId || '',
        institutionName: instName,
        departmentName: form.departmentName || '',
        jobTitle: form.jobTitle || '',
        certificate: form.certificate || '',
        specialization: form.specialization || '',
        appointmentDate: form.appointmentDate || undefined,
        commencementDate: form.commencementDate || undefined,
        currentGrade: form.currentGrade ? Number(form.currentGrade) : null,
        currentStep: form.currentStep ? Number(form.currentStep) : null,
        nominalSalary: nominalSalary !== null ? Number(nominalSalary) : null,
        lastAllowanceDate: form.lastAllowanceDate || undefined,
        lastPromotionDate: form.lastPromotionDate || undefined,
        nextAllowanceDate: form.nextAllowanceDate || undefined,
        expectedPromotionDate: form.expectedPromotionDate || undefined,
        lastOrderNumber: form.lastOrderNumber || undefined,
        lastOrderDate: form.lastOrderDate || undefined,
        status: form.status || 'active',
        notes: form.notes || undefined,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      };
      await db.employees.add(newEmp);
      await logAuditEvent({
        action: 'employee_add',
        actionLabel: 'إضافة موظف جديد',
        entityType: 'employee',
        entityId: newEmp.id,
        entityLabel: `${newEmp.fullName} (${newEmp.employeeNumber})`,
        newValue: { grade: newEmp.currentGrade, step: newEmp.currentStep, salary: newEmp.nominalSalary },
      });
      notify('تمت إضافة الموظف بنجاح.', 'success');
    }
    setFormOpen(false);
    await refreshAll();
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    await db.employees.update(archiveTarget.id, {
      status: 'archived',
      archiveReason: archiveReason.trim() || 'أرشفة إدارية',
      archivedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revision: (archiveTarget.revision ?? 1) + 1,
    });
    await logAuditEvent({
      action: 'employee_archive',
      actionLabel: 'أرشفة ملف موظف (مع حفظ السجل التاريخي)',
      entityType: 'employee',
      entityId: archiveTarget.id,
      entityLabel: `${archiveTarget.fullName} (${archiveTarget.employeeNumber})`,
      reason: archiveReason.trim() || 'أرشفة إدارية',
    });
    setArchiveTarget(null);
    setArchiveReason('');
    await refreshAll();
    notify('تمت أرشفة ملف الموظف مع الاحتفاظ بسجله التاريخي بالكامل.', 'info');
  };

  const restoreEmployee = async (emp: Employee) => {
    await db.employees.update(emp.id, {
      status: 'active',
      archivedAt: undefined,
      updatedAt: new Date().toISOString(),
      revision: (emp.revision ?? 1) + 1,
    });
    await logAuditEvent({
      action: 'employee_restore',
      actionLabel: 'إعادة تفعيل ملف موظف مؤرشف',
      entityType: 'employee',
      entityId: emp.id,
      entityLabel: `${emp.fullName} (${emp.employeeNumber})`,
    });
    await refreshAll();
    notify('تمت إعادة تفعيل الموظف بنجاح.', 'success');
  };

  const profileData = useMemo(() => {
    if (!profileEmp) return null;
    const allow = calculateAllowance(profileEmp, salaryScales, serviceEvents, rulesConfig, todayISO());
    const rev = promotionReviews.find((r) => r.employeeId === profileEmp.id);
    const promo = calculatePromotion(profileEmp, salaryScales, serviceEvents, rulesConfig, todayISO(), rev);
    const events = serviceEvents
      .filter((e) => e.employeeId === profileEmp.id)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
    const orders = adminOrders.filter((o) => o.employeeIds.includes(profileEmp.id));
    const alTx = allowanceTransactions.filter((t) => t.employeeId === profileEmp.id);
    const prTx = promotionTransactions.filter((t) => t.employeeId === profileEmp.id);
    const logs = auditLogs.filter((l) => l.entityId === profileEmp.id);
    return { allow, promo, events, orders, alTx, prTx, logs };
  }, [profileEmp, salaryScales, serviceEvents, rulesConfig, promotionReviews, adminOrders, allowanceTransactions, promotionTransactions, auditLogs]);

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>إدارة ملفات الموظفين</h1>
          <p>قاعدة البيانات الشاملة مع البحث والتصفية والأرشفة الآمنة وملف مستقل وتاريخي لكل موظف.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <UserPlus size={16} /> إضافة موظف جديد
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="card">
        <div className="card-body">
          <div className="filter-bar">
            <div className="search-box">
              <Search size={16} />
              <input
                type="text"
                className="form-input"
                placeholder="بحث بالاسم أو الرقم الوظيفي أو العنوان الوظيفي..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <select className="form-select" style={{ width: 170 }} value={filterInst} onChange={(e) => setFilterInst(e.target.value)}>
              <option value="all">جميع المؤسسات</option>
              {institutions.map((i) => (
                <option key={i.id} value={i.id}>{i.name}</option>
              ))}
            </select>
            <select className="form-select" style={{ width: 130 }} value={filterGrade} onChange={(e) => setFilterGrade(e.target.value)}>
              <option value="all">كل الدرجات</option>
              {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => (
                <option key={g} value={String(g)}>الدرجة {g}</option>
              ))}
            </select>
            <select className="form-select" style={{ width: 130 }} value={filterStep} onChange={(e) => setFilterStep(e.target.value)}>
              <option value="all">كل المراحل</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((s) => (
                <option key={s} value={String(s)}>المرحلة {s}</option>
              ))}
            </select>
            <select className="form-select" style={{ width: 130 }} value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
              <option value="active">الفعالون</option>
              <option value="archived">المؤرشفون</option>
              <option value="suspended">الموقوفون</option>
              <option value="all">الكل</option>
            </select>
            <select className="form-select" style={{ width: 165 }} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
              <option value="name">ترتيب: أبجدياً</option>
              <option value="number">ترتيب: الرقم الوظيفي</option>
              <option value="allowance_due">ترتيب: استحقاق العلاوة</option>
              <option value="promotion_due">ترتيب: استحقاق الترفيع</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">قائمة الموظفين ({filtered.length})</div>
        </div>
        <div className="table-wrap">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <h3>لا يوجد موظفون مطابقون للبحث</h3>
              <p>أضف موظفاً جديداً يدوياً أو استورِد ملف Excel من صفحة «استيراد الموظفين».</p>
              <button type="button" className="btn btn-primary" onClick={openAdd}>
                <UserPlus size={15} /> إضافة أول موظف
              </button>
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>الرقم الوظيفي</th>
                  <th>الاسم الكامل</th>
                  <th>المؤسسة / القسم</th>
                  <th>الدرجة / المرحلة</th>
                  <th>الراتب الاسمي</th>
                  <th>استحقاق العلاوة</th>
                  <th>حالة الترفيع</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(({ emp, allow, promo, instName }) => (
                  <tr key={emp.id} className={emp.status === 'archived' ? 'row-archived' : ''}>
                    <td className="num fw-600">{emp.employeeNumber}</td>
                    <td>
                      <div className="fw-600">{emp.fullName}</div>
                      <div className="text-xs text-muted">{emp.jobTitle || emp.certificate || '—'}</div>
                    </td>
                    <td>
                      <div>{instName}</div>
                      <div className="text-xs text-muted">{emp.departmentName || '—'}</div>
                    </td>
                    <td className="num fw-600">
                      {emp.currentGrade ?? '—'} / {emp.currentStep ?? '—'}
                    </td>
                    <td className="num">{formatIQD(emp.nominalSalary)}</td>
                    <td>
                      <div className="text-xs">{fmtDate(allow.adjustedDueDate)}</div>
                      <span
                        className={`badge ${
                          allow.status === 'due_now' || allow.status === 'overdue'
                            ? 'badge-success'
                            : allow.status === 'approaching'
                              ? 'badge-warning'
                              : allow.status === 'incomplete_data' || allow.status === 'missing_scale' || allow.status === 'missing_rules'
                                ? 'badge-danger'
                                : 'badge-muted'
                        }`}
                      >
                        {allow.statusLabel}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          promo.statusCode === 'conditions_met' || promo.statusCode === 'completed'
                            ? 'badge-success'
                            : promo.statusCode === 'preliminary_due' || promo.statusCode === 'approaching'
                              ? 'badge-warning'
                              : promo.statusCode === 'under_review'
                                ? 'badge-info'
                                : 'badge-muted'
                        }`}
                      >
                        {promo.statusLabel}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${emp.status === 'active' ? 'badge-success' : emp.status === 'suspended' ? 'badge-warning' : 'badge-muted'}`}>
                        {emp.status === 'active' ? 'فعال' : emp.status === 'suspended' ? 'موقوف' : 'مؤرشف'}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="btn btn-ghost btn-icon" title="عرض الملف" onClick={() => { setProfileEmp(emp); setProfileTab('info'); }}>
                          <Eye size={16} />
                        </button>
                        <button type="button" className="btn btn-ghost btn-icon" title="تعديل" onClick={() => openEdit(emp)}>
                          <Edit3 size={16} />
                        </button>
                        {emp.status !== 'archived' ? (
                          <button type="button" className="btn btn-ghost btn-icon" title="أرشفة" onClick={() => { setArchiveTarget(emp); setArchiveReason(''); }}>
                            <Archive size={16} color="#b45309" />
                          </button>
                        ) : (
                          <button type="button" className="btn btn-ghost btn-icon" title="استعادة" onClick={() => restoreEmployee(emp)}>
                            <RotateCcw size={16} color="#0d7a5f" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add/Edit Employee Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setFormOpen(false)}>إلغاء</button>
            <button type="submit" form="emp-form" className="btn btn-primary">
              {editingId ? 'حفظ التعديلات' : 'إضافة الموظف'}
            </button>
          </>
        }
      >
        <form id="emp-form" onSubmit={handleSave} className="stack-md">
          <div className="fw-700 text-sm" style={{ color: 'var(--navy-900)', borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
            المعلومات الشخصية والوظيفية
          </div>
          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label">الرقم الوظيفي <span className="req">*</span></label>
              <input className="form-input" value={form.employeeNumber ?? ''} onChange={(e) => setForm({ ...form, employeeNumber: e.target.value })} required />
            </div>
            <div className="form-group span-2">
              <label className="form-label">الاسم الرباعي أو الخماسي <span className="req">*</span></label>
              <input className="form-input" value={form.fullName ?? ''} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">الدائرة</label>
              <input className="form-input" value={form.directorate ?? ''} onChange={(e) => setForm({ ...form, directorate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">القطاع الصحي</label>
              <input className="form-input" value={form.healthSector ?? ''} onChange={(e) => setForm({ ...form, healthSector: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">المؤسسة أو المركز</label>
              <select className="form-select" value={form.institutionId ?? ''} onChange={(e) => setForm({ ...form, institutionId: e.target.value })}>
                <option value="">— اختر المؤسسة —</option>
                {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">القسم والوحدة</label>
              <input className="form-input" value={form.departmentName ?? ''} onChange={(e) => setForm({ ...form, departmentName: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">العنوان الوظيفي</label>
              <input className="form-input" value={form.jobTitle ?? ''} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">الشهادة</label>
              <input className="form-input" value={form.certificate ?? ''} onChange={(e) => setForm({ ...form, certificate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">الاختصاص</label>
              <input className="form-input" value={form.specialization ?? ''} onChange={(e) => setForm({ ...form, specialization: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ التعيين</label>
              <input type="date" className="form-input" value={form.appointmentDate ?? ''} onChange={(e) => setForm({ ...form, appointmentDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ المباشرة</label>
              <input type="date" className="form-input" value={form.commencementDate ?? ''} onChange={(e) => setForm({ ...form, commencementDate: e.target.value })} />
            </div>
          </div>

          <div className="fw-700 text-sm" style={{ color: 'var(--navy-900)', borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
            المعلومات المالية والاستحقاقات
          </div>
          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label">الدرجة الوظيفية الحالية</label>
              <select
                className="form-select"
                value={form.currentGrade ?? ''}
                onChange={(e) => setForm({ ...form, currentGrade: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">— غير محدد —</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g} value={g}>{gradeLabel(g)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">المرحلة الحالية</label>
              <input
                type="number"
                min={1}
                max={20}
                className="form-input"
                value={form.currentStep ?? ''}
                onChange={(e) => setForm({ ...form, currentStep: e.target.value ? Number(e.target.value) : null })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">الراتب الاسمي الحالي (IQD)</label>
              <input
                type="number"
                min={0}
                className="form-input"
                value={form.nominalSalary ?? ''}
                onChange={(e) => setForm({ ...form, nominalSalary: e.target.value ? Number(e.target.value) : null })}
                placeholder="يُجلب من الجدول إذا ترك فارغاً"
              />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ آخر علاوة</label>
              <input type="date" className="form-input" value={form.lastAllowanceDate ?? ''} onChange={(e) => setForm({ ...form, lastAllowanceDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ آخر ترفيع</label>
              <input type="date" className="form-input" value={form.lastPromotionDate ?? ''} onChange={(e) => setForm({ ...form, lastPromotionDate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">الحالة الوظيفية</label>
              <select className="form-select" value={form.status ?? 'active'} onChange={(e) => setForm({ ...form, status: e.target.value as Employee['status'] })}>
                <option value="active">فعال</option>
                <option value="suspended">موقوف مؤقتاً</option>
                <option value="archived">مؤرشف</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">رقم آخر أمر إداري</label>
              <input className="form-input" value={form.lastOrderNumber ?? ''} onChange={(e) => setForm({ ...form, lastOrderNumber: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ آخر أمر إداري</label>
              <input type="date" className="form-input" value={form.lastOrderDate ?? ''} onChange={(e) => setForm({ ...form, lastOrderDate: e.target.value })} />
            </div>
            <div className="form-group span-3">
              <label className="form-label">ملاحظات</label>
              <textarea className="form-textarea" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
        </form>
      </Modal>

      {/* Independent Employee Profile Modal */}
      <Modal
        open={Boolean(profileEmp && profileData)}
        onClose={() => setProfileEmp(null)}
        title={profileEmp ? `ملف الموظف: ${profileEmp.fullName} (${profileEmp.employeeNumber})` : ''}
        size="xl"
        footer={
          profileEmp && (
            <>
              <button type="button" className="btn btn-outline" onClick={() => openEdit(profileEmp)}>
                <Edit3 size={15} /> تعديل البيانات
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setProfileEmp(null)}>إغلاق الملف</button>
            </>
          )
        }
      >
        {profileEmp && profileData && (
          <div>
            <div className="tabs">
              <button type="button" className={`tab-btn ${profileTab === 'info' ? 'active' : ''}`} onClick={() => setProfileTab('info')}>البيانات الأساسية</button>
              <button type="button" className={`tab-btn ${profileTab === 'allowance' ? 'active' : ''}`} onClick={() => setProfileTab('allowance')}><TrendingUp size={15} /> حاسبة العلاوة</button>
              <button type="button" className={`tab-btn ${profileTab === 'promotion' ? 'active' : ''}`} onClick={() => setProfileTab('promotion')}><Award size={15} /> حاسبة الترفيع</button>
              <button type="button" className={`tab-btn ${profileTab === 'service' ? 'active' : ''}`} onClick={() => setProfileTab('service')}><ClipboardList size={15} /> سجل الخدمة ({profileData.events.length})</button>
              <button type="button" className={`tab-btn ${profileTab === 'orders' ? 'active' : ''}`} onClick={() => setProfileTab('orders')}><FileCheck2 size={15} /> الأوامر ({profileData.orders.length})</button>
              <button type="button" className={`tab-btn ${profileTab === 'history' ? 'active' : ''}`} onClick={() => setProfileTab('history')}><History size={15} /> السجل التاريخي</button>
            </div>

            {profileTab === 'info' && (
              <div className="grid grid-3">
                {[
                  ['الرقم الوظيفي', profileEmp.employeeNumber],
                  ['الاسم الكامل', profileEmp.fullName],
                  ['الدائرة', profileEmp.directorate || '—'],
                  ['القطاع الصحي', profileEmp.healthSector || '—'],
                  ['المؤسسة', institutions.find((i) => i.id === profileEmp.institutionId)?.name || profileEmp.institutionName || '—'],
                  ['القسم / الوحدة', profileEmp.departmentName || '—'],
                  ['العنوان الوظيفي', profileEmp.jobTitle || '—'],
                  ['الشهادة', profileEmp.certificate || '—'],
                  ['الاختصاص', profileEmp.specialization || '—'],
                  ['تاريخ التعيين', fmtDate(profileEmp.appointmentDate)],
                  ['تاريخ المباشرة', fmtDate(profileEmp.commencementDate)],
                  ['الدرجة والمرحلة', `${gradeLabel(profileEmp.currentGrade)} / مرحلة ${profileEmp.currentStep ?? '—'}`],
                  ['الراتب الاسمي', formatIQD(profileEmp.nominalSalary)],
                  ['تاريخ آخر علاوة', fmtDate(profileEmp.lastAllowanceDate)],
                  ['تاريخ آخر ترفيع', fmtDate(profileEmp.lastPromotionDate)],
                  ['رقم آخر أمر', profileEmp.lastOrderNumber || '—'],
                  ['تاريخ آخر أمر', fmtDate(profileEmp.lastOrderDate)],
                  ['الحالة', profileEmp.status === 'active' ? 'فعال' : profileEmp.status === 'suspended' ? 'موقوف' : 'مؤرشف'],
                ].map(([label, val]) => (
                  <div key={String(label)} className="basis-item" style={{ flexDirection: 'column', gap: 2 }}>
                    <span className="text-xs text-muted">{label}</span>
                    <span className="fw-600">{val}</span>
                  </div>
                ))}
              </div>
            )}

            {profileTab === 'allowance' && (
              <div className="stack-md">
                <div className="kpi-grid">
                  <div className="kpi-card"><div><div className="kpi-label">المرحلة الحالية ← التالية</div><div className="kpi-value num">{profileData.allow.currentStep ?? '—'} ← {profileData.allow.nextStep ?? '—'}</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">مقدار الزيادة السنوية</div><div className="kpi-value num text-success">{formatIQD(profileData.allow.annualIncrement)}</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">الراتب بعد العلاوة</div><div className="kpi-value num">{formatIQD(profileData.allow.nextSalary)}</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">الاستحقاق المعدل</div><div className="kpi-value num" style={{ fontSize: 18 }}>{fmtDate(profileData.allow.adjustedDueDate)}</div><div className="kpi-meta">{profileData.allow.statusLabel}</div></div></div>
                </div>
                {profileData.allow.warnings.map((w, i) => (
                  <div key={i} className="alert alert-warning"><AlertCircle size={16} /><span>{w}</span></div>
                ))}
                <div>
                  <div className="fw-700 text-sm mb-2">أساس الاحتساب الشفاف:</div>
                  <ul className="basis-list">
                    {profileData.allow.basis.map((b, i) => (
                      <li key={i} className="basis-item"><span>{b.label}</span><strong className={b.kind === 'delay' ? 'text-danger' : b.kind === 'positive' ? 'text-success' : b.kind === 'missing' ? 'text-warning' : ''}>{b.value}</strong></li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {profileTab === 'promotion' && (
              <div className="stack-md">
                <div className="alert alert-info">
                  <span>الحالة الحالية: <strong>{profileData.promo.statusLabel}</strong> — {profileData.promo.reason}</span>
                </div>
                <div className="kpi-grid">
                  <div className="kpi-card"><div><div className="kpi-label">الدرجة الحالية ← المستهدفة</div><div className="kpi-value num">{profileData.promo.currentGrade ?? '—'} ← {profileData.promo.targetGrade ?? '—'}</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">المدة المحتسبة</div><div className="kpi-value num" style={{ fontSize: 18 }}>{profileData.promo.serviceYearsCounted ?? '—'} س / {profileData.promo.serviceMonthsCounted ?? '—'} ش / {profileData.promo.serviceDaysCounted ?? '—'} ي</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">الراتب المتوقع</div><div className="kpi-value num">{formatIQD(profileData.promo.expectedSalaryAfterPromotion)}</div><div className="kpi-meta">الفرق: {formatIQD(profileData.promo.financialDifference)}</div></div></div>
                  <div className="kpi-card"><div><div className="kpi-label">الاستحقاق المتوقع</div><div className="kpi-value num" style={{ fontSize: 18 }}>{fmtDate(profileData.promo.expectedDueDate)}</div></div></div>
                </div>
                <ul className="basis-list">
                  {profileData.promo.basis.map((b, i) => (
                    <li key={i} className="basis-item"><span>{b.label}</span><strong>{b.value}</strong></li>
                  ))}
                </ul>
              </div>
            )}

            {profileTab === 'service' && (
              <div className="timeline">
                {profileData.events.length === 0 ? <p className="text-muted text-sm">لا توجد أحداث مسجلة في سجل الخدمة لهذا الموظف.</p> : profileData.events.map((ev) => (
                  <div key={ev.id} className={`timeline-item ${ev.type === 'penalty' ? 'penalty' : ev.type === 'unpaid_leave' || ev.type === 'interruption' ? 'impact' : ev.type === 'promotion_granted' ? 'promotion' : ''}`}>
                    <div className="row-between">
                      <strong>{SERVICE_EVENT_LABELS[ev.type]} — {ev.title}</strong>
                      <span className="text-xs text-muted num">{fmtDate(ev.startDate)} {ev.endDate ? `إلى ${fmtDate(ev.endDate)}` : ''}</span>
                    </div>
                    <div className="text-xs text-secondary mt-1">
                      {ev.days ? `المدة: ${ev.days} يوم • ` : ''}أمر إداري: {ev.orderNumber || 'غير موثق'} {ev.notes ? `• ${ev.notes}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {profileTab === 'orders' && (
              <div className="stack-sm">
                {profileData.orders.length === 0 ? <p className="text-muted text-sm">لا توجد أوامر إدارية مرتبطة بهذا الموظف.</p> : profileData.orders.map((o) => (
                  <div key={o.id} className="basis-item">
                    <div><strong>أمر رقم {o.orderNumber}</strong> ({fmtDate(o.orderDate)})<div className="text-xs text-muted">{o.movementType || o.orderType} — {o.notes || ''}</div></div>
                  </div>
                ))}
              </div>
            )}

            {profileTab === 'history' && (
              <div className="stack-md">
                <div className="text-sm fw-700">العلاوات المعتمدة ({profileData.alTx.length})</div>
                {profileData.alTx.map((t) => (
                  <div key={t.id} className="basis-item"><span>مرحلة {t.previousStep} ← {t.newStep} ({formatIQD(t.previousSalary)} ← {formatIQD(t.newSalary)})</span><span className="text-xs text-muted">{fmtDate(t.approvalDate)}</span></div>
                ))}
                <div className="text-sm fw-700 mt-2">الترفيعات المعتمدة ({profileData.prTx.length})</div>
                {profileData.prTx.map((t) => (
                  <div key={t.id} className="basis-item"><span>درجة {t.previousGrade} ← {t.newGrade} ({formatIQD(t.previousSalary)} ← {formatIQD(t.newSalary)})</span><span className="text-xs text-muted">{fmtDate(t.approvalDate)}</span></div>
                ))}
                <div className="text-sm fw-700 mt-2">سجل التعديلات ({profileData.logs.length})</div>
                {profileData.logs.slice(0, 20).map((l) => (
                  <div key={l.id} className="basis-item"><span>{l.actionLabel}</span><span className="text-xs text-muted">{fmtDate(l.timestamp.slice(0, 10))}</span></div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Archive Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title="أرشفة ملف موظف (دون حذف السجل التاريخي)"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setArchiveTarget(null)}>إلغاء</button>
            <button type="button" className="btn btn-warning" onClick={confirmArchive}>تأكيد الأرشفة</button>
          </>
        }
      >
        {archiveTarget && (
          <div className="stack-sm">
            <p className="text-sm">سيتم نقل <strong>{archiveTarget.fullName}</strong> إلى الأرشيف مع الاحتفاظ الكامل بسجله التاريخي.</p>
            <div className="form-group">
              <label className="form-label">سبب الأرشفة (تقاعد / نقل خارج القطاع / استقالة...)</label>
              <input className="form-input" value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} placeholder="اكتب السبب..." />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
