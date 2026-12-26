import React, { useMemo, useState } from 'react';
import { History, Download, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatDateTimeDisplay, normalizeArabicText } from '../engine/dateUtils';
import { exportToExcel } from '../engine/excelExport';

export const AuditLogPage: React.FC = () => {
  const { auditLogs, preferences } = useApp();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = normalizeArabicText(query);
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        normalizeArabicText(l.actionLabel).includes(q) ||
        normalizeArabicText(l.entityLabel).includes(q) ||
        normalizeArabicText(l.reason).includes(q),
    );
  }, [auditLogs, query]);

  const exportLogs = () => {
    exportToExcel('سجل-الحركات-والتغييرات-Audit-Log', [
      {
        name: 'Audit Log',
        headers: ['التاريخ والوقت', 'العملية', 'الكيان', 'القيمة القديمة', 'القيمة الجديدة', 'السبب'],
        rows: filtered.map((l) => [
          formatDateTimeDisplay(l.timestamp, preferences.dateFormat),
          l.actionLabel,
          l.entityLabel || l.entityType,
          l.oldValue || '—',
          l.newValue || '—',
          l.reason || '—',
        ]),
      },
    ]);
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>سجل الحركات والتغييرات (Audit Log)</h1>
          <p>سجل غير قابل للحذف يحتفظ بكل تعديل مالي أو إداري مع القيمة القديمة والجديدة والتاريخ والوقت والسبب.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={exportLogs}>
            <Download size={15} /> تصدير Excel
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <div className="search-box" style={{ maxWidth: 420 }}>
            <Search size={16} />
            <input className="form-input" placeholder="بحث في السجل..." value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><History size={17} /> العمليات المسجلة ({filtered.length})</div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>التاريخ والوقت</th>
                <th>العملية</th>
                <th>السجل المعني</th>
                <th>القيمة القديمة</th>
                <th>القيمة الجديدة</th>
                <th>السبب</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 28 }} className="text-muted">لا توجد حركات مسجلة.</td></tr>
              ) : (
                filtered.map((l) => (
                  <tr key={l.id}>
                    <td className="num text-xs">{formatDateTimeDisplay(l.timestamp, preferences.dateFormat)}</td>
                    <td className="fw-600">{l.actionLabel}</td>
                    <td>{l.entityLabel || l.entityType}</td>
                    <td className="text-xs mono" style={{ maxWidth: 200, overflowWrap: 'anywhere' }}>{l.oldValue || '—'}</td>
                    <td className="text-xs mono" style={{ maxWidth: 200, overflowWrap: 'anywhere' }}>{l.newValue || '—'}</td>
                    <td className="text-xs">{l.reason || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
