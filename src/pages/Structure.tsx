import React, { useState } from 'react';
import { Building2, Plus, Edit3, ArrowLeftRight, Download } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { Institution } from '../types';
import { generateId } from '../engine/cryptoService';
import { todayISO, formatIQD } from '../engine/dateUtils';
import { exportToExcel } from '../engine/excelExport';
import { Modal } from '../components/Modal';

const TYPE_LABELS: Record<Institution['type'], string> = {
  hospital: 'مستشفى',
  center: 'مركز صحي',
  directorate: 'إدارة قطاع / دائرة',
  clinic: 'وحدة رعاية أولية / عيادة',
  unit: 'وحدة متخصصة',
  other: 'أخرى',
};

export const Structure: React.FC = () => {
  const { institutions, departments, employees, preferences, refreshAll, notify, fmtDate } = useApp();

  const [instModalOpen, setInstModalOpen] = useState(false);
  const [editingInst, setEditingInst] = useState<Institution | null>(null);
  const [instName, setInstName] = useState('');
  const [instCode, setInstCode] = useState('');
  const [instType, setInstType] = useState<Institution['type']>('center');
  const [deptNameInput, setDeptNameInput] = useState('');
  const [deptParentId, setDeptParentId] = useState('');

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferEmpId, setTransferEmpId] = useState('');
  const [transferToInstId, setTransferToInstId] = useState('');
  const [transferToDept, setTransferToDept] = useState('');
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferOrderNo, setTransferOrderNo] = useState('');

  const openAddInst = () => {
    setEditingInst(null);
    setInstName('');
    setInstCode('');
    setInstType('center');
    setInstModalOpen(true);
  };

  const openEditInst = (inst: Institution) => {
    setEditingInst(inst);
    setInstName(inst.name);
    setInstCode(inst.code || '');
    setInstType(inst.type);
    setInstModalOpen(true);
  };

  const saveInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instName.trim()) return;
    const now = new Date().toISOString();
    if (editingInst) {
      await db.institutions.update(editingInst.id, {
        name: instName.trim(),
        code: instCode.trim() || undefined,
        type: instType,
        updatedAt: now,
        revision: (editingInst.revision ?? 1) + 1,
      });
      // Update denormalized name on employees
      const linked = employees.filter((x) => x.institutionId === editingInst.id);
      for (const emp of linked) {
        await db.employees.update(emp.id, { institutionName: instName.trim() });
      }
      await logAuditEvent({
        action: 'institution_change',
        actionLabel: 'تعديل اسم أو بيانات مؤسسة',
        entityType: 'institution',
        entityId: editingInst.id,
        oldValue: editingInst.name,
        newValue: instName.trim(),
      });
      notify('تم تحديث بيانات المؤسسة.', 'success');
    } else {
      const created: Institution = {
        id: generateId('inst'),
        name: instName.trim(),
        code: instCode.trim() || undefined,
        type: instType,
        sectorName: preferences.defaultHealthSector || 'قطاع الاعلام',
        createdAt: now,
        updatedAt: now,
        revision: 1,
      };
      await db.institutions.add(created);
      await logAuditEvent({
        action: 'institution_change',
        actionLabel: 'إضافة مؤسسة جديدة للقطاع',
        entityType: 'institution',
        entityId: created.id,
        newValue: created.name,
      });
      notify('تمت إضافة المؤسسة بنجاح.', 'success');
    }
    setInstModalOpen(false);
    await refreshAll();
  };

  const addDepartment = async () => {
    if (!deptParentId || !deptNameInput.trim()) {
      notify('اختر المؤسسة واكتب اسم القسم أو الوحدة.', 'warning');
      return;
    }
    const now = new Date().toISOString();
    await db.departments.add({
      id: generateId('dep'),
      institutionId: deptParentId,
      name: deptNameInput.trim(),
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });
    setDeptNameInput('');
    await refreshAll();
    notify('تمت إضافة القسم/الوحدة بنجاح.', 'success');
  };

  const executeTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === transferEmpId);
    const toInst = institutions.find((i) => i.id === transferToInstId);
    if (!emp || !toInst) {
      notify('اختر الموظف والمؤسسة المنقول إليها.', 'warning');
      return;
    }
    const fromInst = institutions.find((i) => i.id === emp.institutionId);
    const now = new Date().toISOString();

    await db.employees.update(emp.id, {
      institutionId: toInst.id,
      institutionName: toInst.name,
      departmentName: transferToDept.trim() || emp.departmentName,
      lastOrderNumber: transferOrderNo.trim() || emp.lastOrderNumber,
      lastOrderDate: transferDate,
      updatedAt: now,
      revision: (emp.revision ?? 1) + 1,
    });

    await db.serviceEvents.add({
      id: generateId('ev'),
      employeeId: emp.id,
      employeeNumber: emp.employeeNumber,
      type: 'transfer',
      title: `نقل من ${fromInst?.name || 'غير محدد'} إلى ${toInst.name}`,
      startDate: transferDate,
      orderNumber: transferOrderNo.trim() || undefined,
      orderDate: transferDate,
      fromInstitutionId: fromInst?.id,
      toInstitutionId: toInst.id,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });

    await logAuditEvent({
      action: 'employee_transfer',
      actionLabel: 'نقل موظف بين مؤسسات القطاع',
      entityType: 'employee',
      entityId: emp.id,
      entityLabel: emp.fullName,
      oldValue: fromInst?.name || 'غير محدد',
      newValue: toInst.name,
      reason: `أمر رقم: ${transferOrderNo || '—'} بتاريخ ${fmtDate(transferDate)}`,
    });

    setTransferOpen(false);
    setTransferEmpId('');
    setTransferOrderNo('');
    setTransferToDept('');
    await refreshAll();
    notify('تم نقل الموظف وتسجيل الحدث في سجل الخدمة بنجاح.', 'success');
  };

  const exportStatement = (inst?: Institution) => {
    const list = inst ? employees.filter((e) => e.institutionId === inst.id) : employees;
    const title = inst ? `كشف-${inst.name}` : 'كشف-شامل-موظفي-قطاع-الاعلام';
    exportToExcel(title, [
      {
        name: 'كشف الموظفين',
        headers: ['الرقم الوظيفي', 'الاسم الكامل', 'المؤسسة', 'القسم', 'العنوان الوظيفي', 'الدرجة', 'المرحلة', 'الراتب الاسمي', 'آخر علاوة', 'آخر ترفيع'],
        rows: list.map((e) => [
          e.employeeNumber,
          e.fullName,
          institutions.find((i) => i.id === e.institutionId)?.name || e.institutionName || '—',
          e.departmentName || '—',
          e.jobTitle || '—',
          e.currentGrade ?? '—',
          e.currentStep ?? '—',
          formatIQD(e.nominalSalary),
          fmtDate(e.lastAllowanceDate),
          fmtDate(e.lastPromotionDate),
        ]),
      },
    ]);
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>الهيكل الإداري للقطاع</h1>
          <p>القطاع الصحي ← المؤسسات والمستشفيات والمراكز ← الأقسام والوحدات ← الموظفون.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={() => exportStatement()}>
            <Download size={15} /> كشف شامل للقطاع (Excel)
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setTransferOpen(true)}>
            <ArrowLeftRight size={15} /> نقل موظف
          </button>
          <button type="button" className="btn btn-primary" onClick={openAddInst}>
            <Plus size={16} /> إضافة مؤسسة جديدة
          </button>
        </div>
      </div>

      {/* Add department bar */}
      <div className="card">
        <div className="card-body">
          <div className="filter-bar">
            <select className="form-select" style={{ maxWidth: 260 }} value={deptParentId} onChange={(e) => setDeptParentId(e.target.value)}>
              <option value="">— اختر مؤسسة لإضافة قسم/وحدة —</option>
              {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <input className="form-input" style={{ maxWidth: 280 }} placeholder="اسم القسم أو الوحدة..." value={deptNameInput} onChange={(e) => setDeptNameInput(e.target.value)} />
            <button type="button" className="btn btn-outline" onClick={addDepartment}>
              <Plus size={15} /> إضافة قسم / وحدة
            </button>
          </div>
        </div>
      </div>

      {/* Hierarchy cards */}
      {institutions.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <div className="empty-state-icon"><Building2 size={26} /></div>
            <h3>لا توجد مؤسسات مضافة بعد</h3>
            <p>أضف المستشفيات والمراكز الصحية التابعة لقطاع الاعلام لتنظيم الموظفين واستخراج الكشوفات لكل مؤسسة.</p>
            <button type="button" className="btn btn-primary" onClick={openAddInst}>
              <Plus size={15} /> إضافة أول مؤسسة
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-2">
          {institutions.map((inst) => {
            const instDeps = departments.filter((d) => d.institutionId === inst.id);
            const instEmps = employees.filter((e) => e.institutionId === inst.id && e.status === 'active');
            return (
              <div key={inst.id} className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">
                      <Building2 size={17} /> {inst.name}
                    </div>
                    <div className="text-xs text-muted">
                      {TYPE_LABELS[inst.type]} {inst.code ? `• رمز: ${inst.code}` : ''} • عدد الموظفين: <strong className="num">{instEmps.length}</strong>
                    </div>
                  </div>
                  <div className="row-actions">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => exportStatement(inst)}>
                      <Download size={13} /> كشف Excel
                    </button>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => openEditInst(inst)} title="تعديل">
                      <Edit3 size={15} />
                    </button>
                  </div>
                </div>
                <div className="card-body stack-sm">
                  <div className="text-xs fw-700 text-secondary">الأقسام والوحدات ({instDeps.length}):</div>
                  {instDeps.length === 0 ? (
                    <span className="text-xs text-muted">لا توجد أقسام مسجلة تحت هذه المؤسسة.</span>
                  ) : (
                    <div className="row-gap">
                      {instDeps.map((d) => (
                        <span key={d.id} className="badge badge-navy">{d.name}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={instModalOpen}
        onClose={() => setInstModalOpen(false)}
        title={editingInst ? 'تعديل مؤسسة' : 'إضافة مؤسسة / مركز صحي'}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setInstModalOpen(false)}>إلغاء</button>
            <button type="submit" form="inst-form" className="btn btn-primary">حفظ</button>
          </>
        }
      >
        <form id="inst-form" onSubmit={saveInstitution} className="stack-sm">
          <div className="form-group">
            <label className="form-label">اسم المؤسسة أو المركز <span className="req">*</span></label>
            <input className="form-input" value={instName} onChange={(e) => setInstName(e.target.value)} required autoFocus />
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">نوع المؤسسة</label>
              <select className="form-select" value={instType} onChange={(e) => setInstType(e.target.value as Institution['type'])}>
                {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">رمز المؤسسة (اختياري)</label>
              <input className="form-input" value={instCode} onChange={(e) => setInstCode(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="نقل موظف بين مؤسسات القطاع"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setTransferOpen(false)}>إلغاء</button>
            <button type="submit" form="transfer-form" className="btn btn-primary">تأكيد النقل وتوثيقه</button>
          </>
        }
      >
        <form id="transfer-form" onSubmit={executeTransfer} className="stack-sm">
          <div className="form-group">
            <label className="form-label">الموظف <span className="req">*</span></label>
            <select className="form-select" value={transferEmpId} onChange={(e) => setTransferEmpId(e.target.value)} required>
              <option value="">— اختر الموظف —</option>
              {employees.filter((e) => e.status === 'active').map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeNumber})</option>)}
            </select>
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">المؤسسة المنقول إليها <span className="req">*</span></label>
              <select className="form-select" value={transferToInstId} onChange={(e) => setTransferToInstId(e.target.value)} required>
                <option value="">— اختر المؤسسة —</option>
                {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">القسم الجديد (اختياري)</label>
              <input className="form-input" value={transferToDept} onChange={(e) => setTransferToDept(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ النقل <span className="req">*</span></label>
              <input type="date" className="form-input" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">رقم الأمر الإداري</label>
              <input className="form-input" value={transferOrderNo} onChange={(e) => setTransferOrderNo(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
