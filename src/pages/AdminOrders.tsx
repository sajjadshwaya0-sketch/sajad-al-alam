import React, { useState } from 'react';
import { FileCheck2, Plus, Paperclip, Download } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { AdministrativeOrder } from '../types';
import { generateId } from '../engine/cryptoService';
import { todayISO } from '../engine/dateUtils';
import { Modal } from '../components/Modal';

const ORDER_TYPE_LABELS: Record<AdministrativeOrder['orderType'], string> = {
  allowance: 'علاوة سنوية',
  promotion: 'ترفيع وظيفي',
  transfer: 'نقل',
  leave: 'إجازة',
  penalty: 'عقوبة',
  appointment: 'تعيين',
  other: 'أمر إداري آخر',
};

export const AdminOrders: React.FC = () => {
  const { adminOrders, employees, institutions, refreshAll, notify, fmtDate } = useApp();
  const [open, setOpen] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState(todayISO());
  const [orderType, setOrderType] = useState<AdministrativeOrder['orderType']>('allowance');
  const [institutionId, setInstitutionId] = useState('');
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; type: string; size: number; dataUrl: string } | null>(null);

  const handleAttachment = (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      notify('حجم المرفق كبير جداً (الحد الأقصى 5 ميجابايت للتخزين المحلي).', 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAttachment({ name: file.name, type: file.type, size: file.size, dataUrl: String(reader.result) });
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderNumber.trim() || !orderDate) return;
    const now = new Date().toISOString();
    const inst = institutions.find((i) => i.id === institutionId);
    const chosenEmps = employees.filter((x) => selectedEmpIds.includes(x.id));
    const ord: AdministrativeOrder = {
      id: generateId('ord'),
      orderNumber: orderNumber.trim(),
      orderDate,
      orderType,
      movementType: ORDER_TYPE_LABELS[orderType],
      institutionId: inst?.id,
      institutionName: inst?.name,
      employeeIds: chosenEmps.map((x) => x.id),
      employeeNames: chosenEmps.map((x) => x.fullName),
      notes: notes.trim() || undefined,
      attachmentName: attachment?.name,
      attachmentType: attachment?.type,
      attachmentSize: attachment?.size,
      attachmentDataUrl: attachment?.dataUrl,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    await db.adminOrders.add(ord);
    await logAuditEvent({
      action: 'order_add',
      actionLabel: `إضافة أمر إداري (${ORDER_TYPE_LABELS[orderType]})`,
      entityType: 'admin_order',
      entityId: ord.id,
      entityLabel: `أمر ${ord.orderNumber}`,
      newValue: { orderDate, employeesCount: chosenEmps.length },
    });
    setOpen(false);
    setOrderNumber('');
    setNotes('');
    setSelectedEmpIds([]);
    setAttachment(null);
    await refreshAll();
    notify('تم حفظ الأمر الإداري ومرفقاته محلياً بنجاح.', 'success');
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>سجل الأوامر الإدارية</h1>
          <p>توثيق الأوامر الإدارية وربطها بالموظفين مع إرفاق نسخة PDF أو صورة محفوظة محلياً داخل الجهاز.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
            <Plus size={16} /> تسجيل أمر إداري
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><FileCheck2 size={17} /> الأوامر المسجلة ({adminOrders.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>رقم الأمر</th>
                <th>تاريخ الأمر</th>
                <th>نوع الأمر</th>
                <th>المؤسسة</th>
                <th>الموظفون المرتبطون</th>
                <th>الملاحظات</th>
                <th>المرفق</th>
              </tr>
            </thead>
            <tbody>
              {adminOrders.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا توجد أوامر إدارية مسجلة بعد.</td></tr>
              ) : (
                adminOrders.map((o) => (
                  <tr key={o.id}>
                    <td className="num fw-700">{o.orderNumber}</td>
                    <td className="num">{fmtDate(o.orderDate)}</td>
                    <td><span className="badge badge-navy">{ORDER_TYPE_LABELS[o.orderType]}</span></td>
                    <td>{o.institutionName || '—'}</td>
                    <td className="text-xs">{o.employeeNames?.length ? o.employeeNames.slice(0, 3).join('، ') + (o.employeeNames.length > 3 ? ` (+${o.employeeNames.length - 3})` : '') : `${o.employeeIds.length} موظف`}</td>
                    <td className="text-xs">{o.notes || '—'}</td>
                    <td>
                      {o.attachmentDataUrl ? (
                        <a href={o.attachmentDataUrl} download={o.attachmentName || 'order'} className="btn btn-outline btn-sm">
                          <Download size={13} /> {o.attachmentName || 'تحميل'}
                        </a>
                      ) : (
                        <span className="text-xs text-muted">بدون مرفق</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="تسجيل أمر إداري جديد"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>إلغاء</button>
            <button type="submit" form="ord-form" className="btn btn-primary">حفظ الأمر الإداري</button>
          </>
        }
      >
        <form id="ord-form" onSubmit={handleSave} className="stack-sm">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">رقم الأمر الإداري <span className="req">*</span></label>
              <input className="form-input" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ الأمر <span className="req">*</span></label>
              <input type="date" className="form-input" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">نوع الأمر</label>
              <select className="form-select" value={orderType} onChange={(e) => setOrderType(e.target.value as AdministrativeOrder['orderType'])}>
                {Object.entries(ORDER_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">المؤسسة (اختياري)</label>
              <select className="form-select" value={institutionId} onChange={(e) => setInstitutionId(e.target.value)}>
                <option value="">— قطاع عام / غير محدد —</option>
                {institutions.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">ربط بالموظفين ({selectedEmpIds.length} محدد)</label>
            <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, padding: 8 }} className="stack-sm">
              {employees.map((emp) => (
                <label key={emp.id} className="checkbox-row text-xs">
                  <input
                    type="checkbox"
                    checked={selectedEmpIds.includes(emp.id)}
                    onChange={(e) =>
                      setSelectedEmpIds((p) => (e.target.checked ? [...p, emp.id] : p.filter((x) => x !== emp.id)))
                    }
                  />
                  <span>{emp.fullName} ({emp.employeeNumber})</span>
                </label>
              ))}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label"><Paperclip size={14} /> إرفاق نسخة من الأمر (PDF أو صورة حتى 5MB)</label>
            <input type="file" accept=".pdf,image/*" className="form-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAttachment(f); }} />
            {attachment && <span className="text-xs text-success">تم إرفاق: {attachment.name}</span>}
          </div>

          <div className="form-group">
            <label className="form-label">الملاحظات</label>
            <textarea className="form-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </form>
      </Modal>
    </div>
  );
};
