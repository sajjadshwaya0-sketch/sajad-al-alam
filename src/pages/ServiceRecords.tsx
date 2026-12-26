import React, { useMemo, useState } from 'react';
import { ClipboardList, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent, SERVICE_EVENT_LABELS } from '../db/database';
import type { ServiceEvent, ServiceEventType } from '../types';
import { generateId } from '../engine/cryptoService';
import { diffDays, todayISO } from '../engine/dateUtils';
import { Modal } from '../components/Modal';

export const ServiceRecords: React.FC = () => {
  const { employees, serviceEvents, refreshAll, notify, fmtDate } = useApp();
  const [filterEmp, setFilterEmp] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [open, setOpen] = useState(false);

  const [employeeId, setEmployeeId] = useState('');
  const [type, setType] = useState<ServiceEventType>('ordinary_leave');
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(todayISO());
  const [endDate, setEndDate] = useState('');
  const [days, setDays] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState('');
  const [notes, setNotes] = useState('');

  const filtered = useMemo(() => {
    return serviceEvents
      .filter((ev) => (filterEmp === 'all' || ev.employeeId === filterEmp) && (filterType === 'all' || ev.type === filterType))
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [serviceEvents, filterEmp, filterType]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === employeeId);
    if (!emp || !startDate) {
      notify('اختر الموظف وتاريخ بداية الحدث.', 'warning');
      return;
    }
    let computedDays: number | undefined = days ? Number(days) : undefined;
    if (!computedDays && endDate && endDate >= startDate) {
      computedDays = diffDays(startDate, endDate) + 1;
    }
    const now = new Date().toISOString();
    const ev: ServiceEvent = {
      id: generateId('ev'),
      employeeId: emp.id,
      employeeNumber: emp.employeeNumber,
      type,
      title: title.trim() || SERVICE_EVENT_LABELS[type],
      startDate,
      endDate: endDate || undefined,
      days: computedDays,
      orderNumber: orderNumber.trim() || undefined,
      orderDate: orderDate || undefined,
      notes: notes.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    await db.serviceEvents.add(ev);
    await logAuditEvent({
      action: 'service_event_add',
      actionLabel: `تسجيل حدث خدمة (${SERVICE_EVENT_LABELS[type]})`,
      entityType: 'service_event',
      entityId: ev.id,
      entityLabel: `${emp.fullName} — ${ev.title}`,
      newValue: { startDate, endDate, days: computedDays, orderNumber },
    });
    setOpen(false);
    setTitle('');
    setEndDate('');
    setDays('');
    setOrderNumber('');
    setNotes('');
    await refreshAll();
    notify('تم تسجيل حدث الخدمة الوظيفية بنجاح.', 'success');
  };

  const handleDelete = async (ev: ServiceEvent) => {
    if (!window.confirm('هل تريد حذف هذا الحدث من سجل الخدمة؟ سيتم توثيق الحذف في سجل الحركات.')) return;
    await db.serviceEvents.delete(ev.id);
    await logAuditEvent({
      action: 'service_event_delete',
      actionLabel: 'حذف حدث من سجل الخدمة الوظيفية',
      entityType: 'service_event',
      entityId: ev.id,
      entityLabel: ev.title,
      oldValue: ev,
    });
    await refreshAll();
    notify('تم حذف الحدث وتوثيق العملية.', 'info');
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>سجل الخدمة الوظيفية التفصيلي</h1>
          <p>توثيق التعيين والمباشرة والنقل والإجازات والانقطاعات والعقوبات وكتب الشكر والأوامر الإدارية المرتبطة.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
            <Plus size={16} /> إضافة حدث خدمة
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <div className="filter-bar">
            <select className="form-select" style={{ maxWidth: 260 }} value={filterEmp} onChange={(e) => setFilterEmp(e.target.value)}>
              <option value="all">جميع الموظفين</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeNumber})</option>)}
            </select>
            <select className="form-select" style={{ maxWidth: 210 }} value={filterType} onChange={(e) => setFilterType(e.target.value)}>
              <option value="all">جميع أنواع الأحداث</option>
              {Object.entries(SERVICE_EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><ClipboardList size={17} /> الأحداث المسجلة ({filtered.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الموظف</th>
                <th>نوع الحدث</th>
                <th>الوصف</th>
                <th>تاريخ البداية</th>
                <th>تاريخ النهاية</th>
                <th>الأيام</th>
                <th>الأمر الإداري</th>
                <th>إجراء</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={8} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا توجد أحداث خدمة مسجلة.</td></tr>
              ) : (
                filtered.map((ev) => {
                  const emp = employees.find((x) => x.id === ev.employeeId);
                  return (
                    <tr key={ev.id}>
                      <td>
                        <div className="fw-600">{emp?.fullName || ev.employeeNumber || '—'}</div>
                        <div className="text-xs text-muted num">{emp?.employeeNumber || ev.employeeNumber || ''}</div>
                      </td>
                      <td>
                        <span className={`badge ${ev.type === 'penalty' ? 'badge-danger' : ev.type === 'unpaid_leave' || ev.type === 'interruption' ? 'badge-warning' : ev.type === 'promotion_granted' || ev.type === 'allowance_granted' || ev.type === 'appreciation_letter' ? 'badge-success' : 'badge-navy'}`}>
                          {SERVICE_EVENT_LABELS[ev.type]}
                        </span>
                      </td>
                      <td>{ev.title}</td>
                      <td className="num">{fmtDate(ev.startDate)}</td>
                      <td className="num">{fmtDate(ev.endDate)}</td>
                      <td className="num">{ev.days ?? '—'}</td>
                      <td>
                        <div>{ev.orderNumber || '—'}</div>
                        <div className="text-xs text-muted">{fmtDate(ev.orderDate)}</div>
                      </td>
                      <td>
                        <button type="button" className="btn btn-ghost btn-icon" onClick={() => handleDelete(ev)} title="حذف">
                          <Trash2 size={15} color="#b91c1c" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="تسجيل حدث في سجل الخدمة الوظيفية"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setOpen(false)}>إلغاء</button>
            <button type="submit" form="svc-form" className="btn btn-primary">حفظ الحدث</button>
          </>
        }
      >
        <form id="svc-form" onSubmit={handleAdd} className="stack-sm">
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">الموظف <span className="req">*</span></label>
              <select className="form-select" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>
                <option value="">— اختر الموظف —</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeNumber})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">نوع الحدث <span className="req">*</span></label>
              <select className="form-select" value={type} onChange={(e) => setType(e.target.value as ServiceEventType)}>
                {Object.entries(SERVICE_EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="form-group span-2">
              <label className="form-label">عنوان / تفاصيل الحدث</label>
              <input className="form-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اختياري — مثال: إجازة مرضية مستوفية للتقرير" />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ البداية <span className="req">*</span></label>
              <input type="date" className="form-input" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ النهاية (إن وجد)</label>
              <input type="date" className="form-input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">عدد الأيام (يحسب تلقائياً إن تُرك فارغاً)</label>
              <input type="number" min={0} className="form-input" value={days} onChange={(e) => setDays(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">رقم الأمر الإداري</label>
              <input className="form-input" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ الأمر الإداري</label>
              <input type="date" className="form-input" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
            </div>
            <div className="form-group span-2">
              <label className="form-label">ملاحظات</label>
              <textarea className="form-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
