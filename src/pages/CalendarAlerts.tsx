import React, { useMemo, useState } from 'react';
import { CalendarDays, Bell, ChevronRight, ChevronLeft } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db } from '../db/database';
import { calculateAllowance, calculatePromotion } from '../engine/calculationEngine';
import { todayISO } from '../engine/dateUtils';

const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const CalendarAlerts: React.FC = () => {
  const { employees, salaryScales, serviceEvents, rulesConfig, promotionReviews, preferences, openEmployeeProfile, refreshAll, notify, fmtDate } = useApp();
  const today = todayISO();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)) - 1);
  const [windowDays, setWindowDays] = useState(90);

  const allEvents = useMemo(() => {
    const out: Array<{ employeeId: string; fullName: string; kind: 'allowance' | 'promotion'; dueDate: string; remainingDays: number }> = [];
    for (const emp of employees.filter((e) => e.status === 'active')) {
      const a = calculateAllowance(emp, salaryScales, serviceEvents, rulesConfig, today);
      if (a.adjustedDueDate && a.remainingDays !== null && a.status !== 'max_step') {
        out.push({ employeeId: emp.id, fullName: emp.fullName, kind: 'allowance', dueDate: a.adjustedDueDate, remainingDays: a.remainingDays });
      }
      const p = calculatePromotion(emp, salaryScales, serviceEvents, rulesConfig, today, promotionReviews.find((r) => r.employeeId === emp.id));
      if (p.expectedDueDate && p.remainingDays !== null && p.statusCode !== 'completed') {
        out.push({ employeeId: emp.id, fullName: emp.fullName, kind: 'promotion', dueDate: p.expectedDueDate, remainingDays: p.remainingDays });
      }
    }
    return out.sort((a, b) => a.remainingDays - b.remainingDays);
  }, [employees, salaryScales, serviceEvents, rulesConfig, promotionReviews, today]);

  const alertBuckets = useMemo(
    () => allEvents.filter((ev) => ev.remainingDays <= windowDays),
    [allEvents, windowDays],
  );

  const calendarCells = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateISO: string; day: number; inMonth: boolean }> = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push({ dateISO: '', day: 0, inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateISO: iso, day: d, inMonth: true });
    }
    return cells;
  }, [year, month]);

  const toggleBrowserNotif = async () => {
    if (!('Notification' in window)) {
      notify('متصفحك الحالي لا يدعم الإشعارات المحلية.', 'warning');
      return;
    }
    const next = !preferences.browserNotificationsEnabled;
    if (next) {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        notify('لم يتم منح إذن الإشعارات من المتصفح.', 'warning');
        return;
      }
      new Notification('علاوات وترفيعات قطاع الاعلام', { body: 'تم تفعيل الإشعارات المحلية للاستحقاقات القادمة.' });
    }
    await db.preferences.update('default', { browserNotificationsEnabled: next });
    await refreshAll();
    notify(next ? 'تم تفعيل الإشعارات المحلية.' : 'تم تعطيل الإشعارات المحلية.', 'success');
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>التقويم والتنبيهات والاستحقاقات</h1>
          <p>متابعة شهرية للاستحقاقات وتنبيهات مبكرة قبل 90 أو 60 أو 30 يوماً (قابلة للتعديل في القواعد).</p>
        </div>
        <div className="page-actions">
          <button type="button" className={`btn ${preferences.browserNotificationsEnabled ? 'btn-success' : 'btn-outline'}`} onClick={toggleBrowserNotif}>
            <Bell size={15} /> {preferences.browserNotificationsEnabled ? 'الإشعارات المحلية مفعلة' : 'تفعيل الإشعارات المحلية'}
          </button>
        </div>
      </div>

      {/* Alert window pills */}
      <div className="row-gap">
        {(rulesConfig.alertDays.length ? rulesConfig.alertDays : [90, 60, 30]).sort((a, b) => b - a).map((d) => (
          <button key={d} type="button" className={`btn btn-sm ${windowDays === d ? 'btn-primary' : 'btn-outline'}`} onClick={() => setWindowDays(d)}>
            خلال {d} يوماً ({allEvents.filter((e) => e.remainingDays <= d).length})
          </button>
        ))}
      </div>

      <div className="grid grid-3">
        <div className="card" style={{ gridColumn: 'span 2' }}>
          <div className="card-header">
            <div className="card-title"><CalendarDays size={17} /> {MONTH_NAMES[month]} {year}</div>
            <div className="row-gap">
              <button type="button" className="btn btn-outline btn-icon" onClick={() => { if (month === 0) { setMonth(11); setYear((y) => y - 1); } else setMonth((m) => m - 1); }}><ChevronRight size={16} /></button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setYear(Number(today.slice(0, 4))); setMonth(Number(today.slice(5, 7)) - 1); }}>اليوم</button>
              <button type="button" className="btn btn-outline btn-icon" onClick={() => { if (month === 11) { setMonth(0); setYear((y) => y + 1); } else setMonth((m) => m + 1); }}><ChevronLeft size={16} /></button>
            </div>
          </div>
          <div className="card-body">
            <div className="calendar-grid">
              {WEEKDAYS.map((w) => <div key={w} className="calendar-weekday">{w}</div>)}
              {calendarCells.map((cell, idx) => {
                const dayEvents = cell.inMonth ? allEvents.filter((e) => e.dueDate === cell.dateISO) : [];
                return (
                  <div key={idx} className={`calendar-day ${!cell.inMonth ? 'other-month' : ''} ${cell.dateISO === today ? 'today' : ''}`}>
                    {cell.inMonth && <div className="num fw-600">{cell.day}</div>}
                    {dayEvents.slice(0, 3).map((ev, ei) => (
                      <div
                        key={ei}
                        className={`calendar-dot ${ev.kind}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => openEmployeeProfile(ev.employeeId)}
                        title={`${ev.fullName} — ${ev.kind === 'allowance' ? 'علاوة' : 'ترفيع'}`}
                      >
                        {ev.kind === 'allowance' ? 'ع:' : 'ت:'} {ev.fullName.split(' ')[0]}
                      </div>
                    ))}
                    {dayEvents.length > 3 && <div className="text-xs text-muted">+{dayEvents.length - 3}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title"><Bell size={16} /> تنبيهات ({alertBuckets.length})</div>
          </div>
          <div className="card-body stack-sm" style={{ maxHeight: 520, overflowY: 'auto' }}>
            {alertBuckets.length === 0 ? (
              <p className="text-muted text-sm">لا توجد استحقاقات ضمن هذه الفترة.</p>
            ) : (
              alertBuckets.map((ev, idx) => (
                <div key={idx} className="basis-item" style={{ cursor: 'pointer' }} onClick={() => openEmployeeProfile(ev.employeeId)}>
                  <div>
                    <div className="fw-600 text-sm">{ev.fullName}</div>
                    <div className="text-xs text-muted">{ev.kind === 'allowance' ? 'علاوة سنوية' : 'ترفيع وظيفي'} • {fmtDate(ev.dueDate)}</div>
                  </div>
                  <span className={`badge ${ev.remainingDays <= 0 ? 'badge-danger' : 'badge-warning'}`}>
                    {ev.remainingDays < 0 ? `متأخر ${Math.abs(ev.remainingDays)}ي` : ev.remainingDays === 0 ? 'اليوم' : `${ev.remainingDays}ي`}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
