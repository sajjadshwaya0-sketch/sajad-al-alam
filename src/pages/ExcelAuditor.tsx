import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  Save,
  Download,
  Printer,
  Play,
  Trash2,
  BookmarkCheck,
  ShieldAlert,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { AuditIssue, AuditReport, ExcelFieldKey, ExcelTemplate } from '../types';
import {
  EXCEL_FIELD_LABELS,
  autoMapColumns,
  extractHeaders,
  parseExcelFile,
  runExcelAudit,
  type ParsedWorkbookInfo,
} from '../engine/excelAuditor';
import { exportToExcel } from '../engine/excelExport';
import { generateId } from '../engine/cryptoService';
import { Modal } from '../components/Modal';

const IMPORTANT_FIELDS: ExcelFieldKey[] = [
  'employeeNumber',
  'fullName',
  'operationType',
  'currentGrade',
  'currentStep',
  'nextStep',
  'nominalSalary',
  'incrementAmount',
  'newSalary',
  'lastAllowanceDate',
  'allowanceDueDate',
  'lastPromotionDate',
  'promotionDueDate',
  'targetGrade',
  'targetStep',
  'salaryAfterPromotion',
  'institutionName',
  'orderNumber',
  'orderDate',
  'notes',
];

export const ExcelAuditor: React.FC = () => {
  const {
    employees,
    salaryScales,
    serviceEvents,
    rulesConfig,
    excelTemplates,
    auditReports,
    openEmployeeProfile,
    refreshAll,
    notify,
    fmtDate,
  } = useApp();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [mode, setMode] = useState<'audit_only' | 'import_and_update'>('audit_only');
  const [dragging, setDragging] = useState(false);
  const [workbook, setWorkbook] = useState<ParsedWorkbookInfo | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headerRowIndex, setHeaderRowIndex] = useState(1);
  const [dataStartRowIndex, setDataStartRowIndex] = useState(2);
  const [mappings, setMappings] = useState<Partial<Record<ExcelFieldKey, string>>>({});
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [activeReport, setActiveReport] = useState<AuditReport | null>(null);
  const [filterClass, setFilterClass] = useState<'all' | 'confirmed_error' | 'needs_review' | 'missing_data'>('all');
  const [filterCat, setFilterCat] = useState<'all' | 'allowance' | 'promotion' | 'data'>('all');
  const [ignoreModalIssue, setIgnoreModalIssue] = useState<AuditIssue | null>(null);
  const [ignoreReason, setIgnoreReason] = useState('');
  const [running, setRunning] = useState(false);

  const sheetRows = useMemo(
    () => (workbook && selectedSheet ? workbook.rawRowsBySheet[selectedSheet] ?? [] : []),
    [workbook, selectedSheet],
  );

  const headers = useMemo(() => extractHeaders(sheetRows, headerRowIndex), [sheetRows, headerRowIndex]);

  const handleFileSelected = async (file: File) => {
    try {
      const parsed = await parseExcelFile(file, file.name);
      if (!parsed.sheetNames.length) {
        notify('الملف لا يحتوي على أي ورقة عمل صالحة.', 'error');
        return;
      }
      setWorkbook(parsed);
      const firstSheet = parsed.sheetNames[0];
      setSelectedSheet(firstSheet);
      const firstRows = parsed.rawRowsBySheet[firstSheet] ?? [];
      setHeaderRowIndex(1);
      setDataStartRowIndex(2);
      setMappings(autoMapColumns(extractHeaders(firstRows, 1)));
      setSelectedTemplateId('');
      setStep(2);
      notify(`تمت قراءة الملف «${file.name}» بنجاح (${firstRows.length} صف).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذّرت قراءة ملف Excel.', 'error');
    }
  };

  const applyTemplate = (tmplId: string) => {
    setSelectedTemplateId(tmplId);
    const tmpl = excelTemplates.find((t) => t.id === tmplId);
    if (!tmpl) return;
    setHeaderRowIndex(tmpl.headerRowIndex);
    setDataStartRowIndex(tmpl.dataStartRowIndex);
    setMappings({ ...tmpl.columnMappings });
    if (tmpl.sheetName && workbook?.sheetNames.includes(tmpl.sheetName)) {
      setSelectedSheet(tmpl.sheetName);
    }
    notify(`تم تطبيق قالب التدقيق «${tmpl.name}».`, 'info');
  };

  const saveCurrentTemplate = async () => {
    const name = templateName.trim();
    if (!name) {
      notify('أدخل اسماً للقالب قبل الحفظ.', 'warning');
      return;
    }
    const now = new Date().toISOString();
    const tmpl: ExcelTemplate = {
      id: selectedTemplateId || generateId('tmpl'),
      name,
      purpose: 'audit',
      sheetName: selectedSheet,
      headerRowIndex,
      dataStartRowIndex,
      columnMappings: mappings,
      createdAt: now,
      updatedAt: now,
    };
    await db.excelTemplates.put(tmpl);
    setSelectedTemplateId(tmpl.id);
    setTemplateName('');
    await refreshAll();
    notify(`تم حفظ قالب التدقيق «${name}» لاستخدامه تلقائياً مستقبلاً.`, 'success');
  };

  const deleteTemplate = async (id: string) => {
    if (!window.confirm('حذف قالب التدقيق هذا؟')) return;
    await db.excelTemplates.delete(id);
    if (selectedTemplateId === id) setSelectedTemplateId('');
    await refreshAll();
    notify('تم حذف القالب.', 'info');
  };

  const executeAudit = async () => {
    if (!workbook) return;
    if (!mappings.employeeNumber && !mappings.fullName) {
      notify('يرجى تحديد عمود الرقم الوظيفي أو اسم الموظف على الأقل قبل التدقيق.', 'warning');
      return;
    }
    setRunning(true);
    try {
      const tmpl = excelTemplates.find((t) => t.id === selectedTemplateId);
      const report = runExcelAudit({
        fileName: workbook.fileName,
        mode,
        rows: sheetRows,
        headerRowIndex,
        dataStartRowIndex,
        columnMappings: mappings,
        templateName: tmpl?.name,
        employees,
        scales: salaryScales,
        serviceEvents,
        rules: rulesConfig,
      });

      await db.auditReports.put(report);
      await logAuditEvent({
        action: 'excel_import',
        actionLabel: mode === 'audit_only' ? 'تدقيق ملف Excel (دون استيراد)' : 'تدقيق ملف Excel (وضع الاستيراد والتحديث)',
        entityType: 'audit_report',
        entityId: report.id,
        entityLabel: report.fileName,
        newValue: {
          total: report.totalRows,
          errors: report.confirmedErrorCount,
          review: report.needsReviewCount,
          missing: report.missingDataCount,
        },
      });
      setActiveReport(report);
      setStep(3);
      await refreshAll();
      notify(`اكتمل التدقيق: ${report.totalRows} سجل، ${report.confirmedErrorCount} سجل يحتوي أخطاء مؤكدة.`, 'success');
    } finally {
      setRunning(false);
    }
  };

  const persistReportUpdate = async (updated: AuditReport) => {
    setActiveReport(updated);
    await db.auditReports.put(updated);
    await refreshAll();
  };

  const handleAcceptCorrection = async (issue: AuditIssue) => {
    if (!activeReport) return;
    if (issue.employeeId && issue.proposedPatch) {
      const existing = await db.employees.get(issue.employeeId);
      if (existing) {
        const before: Record<string, unknown> = {};
        for (const k of Object.keys(issue.proposedPatch)) {
          before[k] = (existing as unknown as Record<string, unknown>)[k];
        }
        await db.employees.update(existing.id, {
          ...issue.proposedPatch,
          updatedAt: new Date().toISOString(),
          revision: (existing.revision ?? 1) + 1,
        });
        await logAuditEvent({
          action: 'audit_correction_accept',
          actionLabel: `اعتماد تصحيح من مدقق Excel (${issue.issueType})`,
          entityType: 'employee',
          entityId: existing.id,
          entityLabel: `${existing.fullName} (${existing.employeeNumber})`,
          oldValue: before,
          newValue: issue.proposedPatch,
          reason: `من تقرير التدقيق: ${activeReport.fileName} (صف ${issue.rowNumber})`,
        });
      }
    } else {
      await logAuditEvent({
        action: 'audit_correction_accept',
        actionLabel: `تأكيد قبول التصحيح المقترح (${issue.issueType})`,
        entityType: 'audit_issue',
        entityId: issue.id,
        entityLabel: `${issue.fullName} (${issue.employeeNumber})`,
        oldValue: issue.excelValue,
        newValue: issue.calculatedValue,
      });
    }

    const updated: AuditReport = {
      ...activeReport,
      issues: activeReport.issues.map((x) =>
        x.id === issue.id
          ? { ...x, resolution: 'accepted', resolvedAt: new Date().toISOString(), resolutionNote: 'تم اعتماد التصحيح يدوياً من المدير' }
          : x,
      ),
    };
    await persistReportUpdate(updated);
    notify(
      issue.employeeId && issue.proposedPatch
        ? 'تم اعتماد التصحيح وتحديث ملف الموظف مع توثيق التعديل في السجل.'
        : 'تم تأشير التصحيح كمعتمد (راجع ملف Excel الأصلي لتحديث الخلية يدوياً).',
      'success',
    );
  };

  const confirmIgnoreIssue = async () => {
    if (!activeReport || !ignoreModalIssue) return;
    if (!ignoreReason.trim()) {
      notify('يرجى كتابة سبب التجاهل للتوثيق الإداري.', 'warning');
      return;
    }
    const updated: AuditReport = {
      ...activeReport,
      issues: activeReport.issues.map((x) =>
        x.id === ignoreModalIssue.id
          ? {
              ...x,
              resolution: 'ignored',
              resolutionNote: ignoreReason.trim(),
              resolvedAt: new Date().toISOString(),
            }
          : x,
      ),
    };
    await logAuditEvent({
      action: 'audit_issue_ignore',
      actionLabel: `تجاهل ملاحظة تدقيق (${ignoreModalIssue.issueType})`,
      entityType: 'audit_issue',
      entityId: ignoreModalIssue.id,
      entityLabel: `${ignoreModalIssue.fullName} (${ignoreModalIssue.employeeNumber})`,
      reason: ignoreReason.trim(),
    });
    await persistReportUpdate(updated);
    setIgnoreModalIssue(null);
    setIgnoreReason('');
    notify('تم تجاهل الملاحظة وحفظ السبب في السجل.', 'info');
  };

  const handleExportReportExcel = () => {
    if (!activeReport) return;
    exportToExcel(`تقرير-تدقيق-${activeReport.fileName.replace(/\.[^.]+$/, '')}`, [
      {
        name: 'ملخص التدقيق',
        headers: ['البند', 'القيمة'],
        rows: [
          ['اسم الملف', activeReport.fileName],
          ['الوضع', activeReport.mode === 'audit_only' ? 'تدقيق دون استيراد' : 'استيراد وتحديث'],
          ['جدول الرواتب المستخدم', activeReport.scaleVersionName || 'غير متوفر'],
          ['تاريخ التدقيق', fmtDate(activeReport.executedAt.slice(0, 10))],
          ['إجمالي السجلات المفحوصة', activeReport.totalRows],
          ['أخطاء مؤكدة', activeReport.confirmedErrorCount],
          ['ملاحظات تحتاج إلى تدقيق', activeReport.needsReviewCount],
          ['بيانات ناقصة', activeReport.missingDataCount],
          ['سجلات صحيحة وفق الفحوص المنفذة', activeReport.validCheckedCount],
          ['ملاحظة مهمة', activeReport.notes || ''],
        ],
      },
      {
        name: 'تفاصيل الأخطاء والملاحظات',
        headers: [
          'الصف',
          'الرقم الوظيفي',
          'اسم الموظف',
          'التصنيف',
          'الفئة',
          'نوع الخطأ',
          'القيمة في Excel',
          'القيمة المحسوبة',
          'السبب',
          'التصحيح المقترح',
          'حالة القرار',
          'ملاحظة القرار',
        ],
        rows: activeReport.issues.map((iss) => [
          iss.rowNumber,
          iss.employeeNumber,
          iss.fullName,
          iss.classification === 'confirmed_error'
            ? 'أخطاء مؤكدة'
            : iss.classification === 'missing_data'
              ? 'بيانات ناقصة'
              : 'ملاحظات تحتاج إلى تدقيق',
          iss.category === 'allowance' ? 'علاوات' : iss.category === 'promotion' ? 'ترفيعات' : 'بيانات',
          iss.issueType,
          iss.excelValue,
          iss.calculatedValue,
          iss.reason,
          iss.suggestedCorrection,
          iss.resolution === 'accepted' ? 'معتمد' : iss.resolution === 'ignored' ? 'متجاهل' : 'قيد الانتظار',
          iss.resolutionNote || '',
        ]),
      },
      {
        name: 'جميع الصفوف المفحوصة',
        headers: ['الصف', 'الرقم الوظيفي', 'اسم الموظف', 'طريقة المطابقة', 'النتيجة', 'عدد الملاحظات'],
        rows: activeReport.rows.map((r) => [
          r.rowNumber,
          r.employeeNumber,
          r.fullName,
          r.matchMethod === 'employee_number'
            ? 'الرقم الوظيفي'
            : r.matchMethod === 'name_only'
              ? 'الاسم فقط'
              : 'غير مطابق',
          r.classification === 'valid_checked'
            ? 'صحيحة وفق الفحوص المنفذة'
            : r.classification === 'confirmed_error'
              ? 'أخطاء مؤكدة'
              : r.classification === 'missing_data'
                ? 'بيانات ناقصة'
                : 'ملاحظات تحتاج إلى تدقيق',
          r.issueCount,
        ]),
      },
    ]);
  };

  const filteredIssues = useMemo(() => {
    if (!activeReport) return [];
    return activeReport.issues.filter((iss) => {
      if (filterClass !== 'all' && iss.classification !== filterClass) return false;
      if (filterCat !== 'all' && iss.category !== filterCat) return false;
      return true;
    });
  }, [activeReport, filterClass, filterCat]);

  return (
    <div className="stack-md">
      <div className="page-header no-print">
        <div>
          <h1>مدقق ملفات Excel الذكي للعلاوات والترفيعات</h1>
          <p>
            فحص شامل للبيانات وإعادة احتساب العلاوات والترفيعات مقارنة بالنتائج الموجودة في الملف دون تعديل الملف الأصلي.
          </p>
        </div>
        <div className="page-actions">
          <div className="row-gap" style={{ background: '#fff', padding: 4, borderRadius: 8, border: '1px solid var(--border)' }}>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'audit_only' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('audit_only')}
            >
              تدقيق دون استيراد
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'import_and_update' ? 'btn-success' : 'btn-ghost'}`}
              onClick={() => setMode('import_and_update')}
            >
              استيراد وتحديث بعد المراجعة
            </button>
          </div>
        </div>
      </div>

      {/* Stepper */}
      <div className="stepper no-print">
        <span className={`step-pill ${step === 1 ? 'active' : step > 1 ? 'done' : ''}`}>1. رفع الملف (XLSX / CSV)</span>
        <span className={`step-pill ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}>2. معاينة الأعمدة والقالب</span>
        <span className={`step-pill ${step === 3 ? 'active' : ''}`}>3. تقرير التدقيق والقرارات</span>
      </div>

      {/* STEP 1: Upload + Templates + History */}
      {step === 1 && (
        <div className="stack-md">
          {salaryScales.length === 0 && (
            <div className="alert alert-warning">
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                لا يوجد جدول رواتب معتمد في النظام حالياً. سيتم فحص سلامة البيانات والتواريخ والتكرارات، لكن الفحص المالي
                للمبالغ يتطلب إدخال أو استيراد جدول الرواتب الرسمي أولاً.
              </span>
            </div>
          )}

          <div className="card">
            <div className="card-body">
              <div
                className={`dropzone ${dragging ? 'dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleFileSelected(file);
                }}
                onClick={() => document.getElementById('auditor-file-input')?.click()}
              >
                <input
                  id="auditor-file-input"
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileSelected(f);
                    e.target.value = '';
                  }}
                />
                <div className="empty-state-icon" style={{ width: 64, height: 64 }}>
                  <Upload size={28} />
                </div>
                <h3 style={{ marginBottom: 6 }}>اسحب ملف Excel هنا أو اضغط لاختياره</h3>
                <p className="text-muted text-sm" style={{ margin: 0 }}>
                  يدعم صيغ <strong>XLSX / XLS / CSV</strong> والأسماء العربية الكاملة — الوضع الحالي:{' '}
                  <strong>{mode === 'audit_only' ? 'تدقيق دون استيراد (لا تعديل على القاعدة)' : 'استيراد وتحديث بعد المراجعة'}</strong>
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-2">
            {/* Saved Templates */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <BookmarkCheck size={17} />
                  قوالب التدقيق المحفوظة ({excelTemplates.length})
                </div>
              </div>
              <div className="card-body stack-sm">
                {excelTemplates.length === 0 ? (
                  <p className="text-muted text-sm">
                    لا توجد قوالب محفوظة بعد. بعد رفع أول ملف وضبط مواقع الأعمدة، يمكنك حفظه كقالب للتعرف التلقائي في كل مرة.
                  </p>
                ) : (
                  excelTemplates.map((t) => (
                    <div key={t.id} className="basis-item">
                      <div>
                        <div className="fw-600">{t.name}</div>
                        <div className="text-xs text-muted">
                          صف العناوين: {t.headerRowIndex} • بداية البيانات: {t.dataStartRowIndex} • الأعمدة المطابقة:{' '}
                          {Object.keys(t.columnMappings).length}
                        </div>
                      </div>
                      <button type="button" className="btn btn-ghost btn-icon" onClick={() => deleteTemplate(t.id)} title="حذف القالب">
                        <Trash2 size={15} color="#b91c1c" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Previous Reports */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <FileSpreadsheet size={17} />
                  تقارير التدقيق السابقة ({auditReports.length})
                </div>
              </div>
              <div className="card-body stack-sm" style={{ maxHeight: 280, overflowY: 'auto' }}>
                {auditReports.length === 0 ? (
                  <p className="text-muted text-sm">لم يتم تنفيذ أي عملية تدقيق بعد.</p>
                ) : (
                  auditReports.map((rep) => (
                    <div key={rep.id} className="basis-item">
                      <div>
                        <div className="fw-600">{rep.fileName}</div>
                        <div className="text-xs text-muted">
                          {fmtDate(rep.executedAt.slice(0, 10))} • {rep.totalRows} سجل •{' '}
                          <span className="text-danger">{rep.confirmedErrorCount} أخطاء</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setActiveReport(rep);
                          setStep(3);
                        }}
                      >
                        <Eye size={14} /> عرض
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: Sheet, Header Row & Column Mapping */}
      {step === 2 && workbook && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div className="card-title">إعدادات قراءة الملف: {workbook.fileName}</div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep(1)}>
                <ArrowRight size={14} /> اختيار ملف آخر
              </button>
            </div>
            <div className="card-body stack-md">
              <div className="form-grid-3">
                <div className="form-group">
                  <label className="form-label">ورقة العمل (Sheet)</label>
                  <select
                    className="form-select"
                    value={selectedSheet}
                    onChange={(e) => {
                      const sh = e.target.value;
                      setSelectedSheet(sh);
                      setMappings(autoMapColumns(extractHeaders(workbook.rawRowsBySheet[sh] ?? [], headerRowIndex)));
                    }}
                  >
                    {workbook.sheetNames.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">رقم صف العناوين (Header Row)</label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, sheetRows.length)}
                    className="form-input"
                    value={headerRowIndex}
                    onChange={(e) => {
                      const v = Math.max(1, Number(e.target.value) || 1);
                      setHeaderRowIndex(v);
                      if (dataStartRowIndex <= v) setDataStartRowIndex(v + 1);
                      setMappings(autoMapColumns(extractHeaders(sheetRows, v)));
                    }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">رقم صف بداية البيانات</label>
                  <input
                    type="number"
                    min={headerRowIndex + 1}
                    max={Math.max(2, sheetRows.length)}
                    className="form-input"
                    value={dataStartRowIndex}
                    onChange={(e) => setDataStartRowIndex(Math.max(1, Number(e.target.value) || 2))}
                  />
                </div>
              </div>

              {/* Load / Save Template */}
              <div className="row-between" style={{ background: 'var(--bg-subtle)', padding: 12, borderRadius: 8, border: '1px solid var(--border)' }}>
                <div className="row-gap" style={{ flex: 1, minWidth: 240 }}>
                  <select
                    className="form-select"
                    style={{ maxWidth: 260 }}
                    value={selectedTemplateId}
                    onChange={(e) => applyTemplate(e.target.value)}
                  >
                    <option value="">— تطبيق قالب محفوظ —</option>
                    {excelTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row-gap">
                  <input
                    type="text"
                    className="form-input"
                    style={{ width: 220 }}
                    placeholder="اسم لحفظ هذا القالب..."
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                  />
                  <button type="button" className="btn btn-outline btn-sm" onClick={saveCurrentTemplate}>
                    <Save size={14} /> حفظ القالب
                  </button>
                </div>
              </div>

              {/* Preview top rows */}
              <div>
                <div className="fw-600 text-sm mb-2">معاينة أول 6 صفوف من الملف (للتحقق من مواقع العناوين والبيانات):</div>
                <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 8, maxHeight: 220 }}>
                  <table className="data-table">
                    <tbody>
                      {sheetRows.slice(0, 6).map((row, idx) => (
                        <tr
                          key={idx}
                          style={{
                            background: idx + 1 === headerRowIndex ? 'var(--navy-50)' : idx + 1 === dataStartRowIndex ? 'var(--success-50)' : undefined,
                          }}
                        >
                          <td className="fw-700 text-xs" style={{ width: 70 }}>
                            صف {idx + 1}
                            {idx + 1 === headerRowIndex && ' (عنوان)'}
                            {idx + 1 === dataStartRowIndex && ' (بداية)'}
                          </td>
                          {row.slice(0, 12).map((cell, ci) => (
                            <td key={ci} className="text-xs">
                              {cell instanceof Date ? fmtDate(cell.toISOString().slice(0, 10)) : String(cell ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Column mapping grid */}
              <div>
                <div className="fw-600 text-sm mb-2">مطابقة أعمدة الملف مع حقول التدقيق:</div>
                <div className="form-grid-3">
                  {IMPORTANT_FIELDS.map((fieldKey) => (
                    <div key={fieldKey} className="form-group">
                      <label className="form-label text-xs">{EXCEL_FIELD_LABELS[fieldKey]}</label>
                      <select
                        className="form-select"
                        value={mappings[fieldKey] ?? ''}
                        onChange={(e) =>
                          setMappings((prev) => ({
                            ...prev,
                            [fieldKey]: e.target.value || undefined,
                          }))
                        }
                      >
                        <option value="">— غير محدد —</option>
                        {headers.map((h) => (
                          <option key={h.letter} value={h.letter}>
                            [{h.letter}] {h.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="card-footer">
              <span className="text-sm text-muted">
                الوضع المختار:{' '}
                <strong>{mode === 'audit_only' ? 'تدقيق دون استيراد (لن تُعدّل قاعدة البيانات)' : 'استيراد وتحديث بعد المراجعة'}</strong>
              </span>
              <button type="button" className="btn btn-success" disabled={running} onClick={executeAudit}>
                <Play size={16} />
                {running ? 'جارٍ التدقيق وإعادة الحساب...' : 'بدء التدقيق الشامل الآن'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Audit Report */}
      {step === 3 && activeReport && (
        <div className="stack-md">
          {/* Official Print Header */}
          <div className="print-only">
            <div className="print-header">
              <div>
                <h2 style={{ margin: 0 }}>تقرير تدقيق ملف Excel — علاوات وترفيعات قطاع الاعلام</h2>
                <div>اسم الملف: {activeReport.fileName}</div>
              </div>
              <div style={{ textAlign: 'left' }}>
                <div>التاريخ: {fmtDate(activeReport.executedAt.slice(0, 10))}</div>
                <div>الجدول المعتمد: {activeReport.scaleVersionName || 'غير متوفر'}</div>
              </div>
            </div>
          </div>

          <div className="row-between no-print">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep(1)}>
              <ArrowRight size={14} /> تدقيق ملف جديد
            </button>
            <div className="row-gap">
              <button type="button" className="btn btn-outline btn-sm" onClick={handleExportReportExcel}>
                <Download size={15} /> تصدير التقرير (Excel)
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
                <Printer size={15} /> طباعة / تصدير PDF
              </button>
            </div>
          </div>

          {/* 4-Bucket Summary KPIs */}
          <div className="kpi-grid">
            <div className="kpi-card">
              <div>
                <div className="kpi-label">إجمالي الموظفين المفحوصين</div>
                <div className="kpi-value num">{activeReport.totalRows}</div>
                <div className="kpi-meta">{activeReport.mode === 'audit_only' ? 'وضع التدقيق فقط' : 'وضع المراجعة والتحديث'}</div>
              </div>
              <div className="kpi-icon"><FileSpreadsheet size={20} /></div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">سجلات بأخطاء مؤكدة</div>
                <div className="kpi-value num text-danger">{activeReport.confirmedErrorCount}</div>
                <div className="kpi-meta">تتطلب تصحيحاً قبل الاعتماد</div>
              </div>
              <div className="kpi-icon danger"><XCircle size={20} /></div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">تحتاج مراجعة بشرية</div>
                <div className="kpi-value num text-warning">{activeReport.needsReviewCount}</div>
                <div className="kpi-meta">اختلافات أو تطابق بالاسم فقط</div>
              </div>
              <div className="kpi-icon warning"><AlertTriangle size={20} /></div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">بيانات ناقصة</div>
                <div className="kpi-value num">{activeReport.missingDataCount}</div>
                <div className="kpi-meta">حقوق أو جداول/قواعد غير مكتملة</div>
              </div>
              <div className="kpi-icon info"><ShieldAlert size={20} /></div>
            </div>
            <div className="kpi-card">
              <div>
                <div className="kpi-label">صحيحة وفق الفحوص المنفذة</div>
                <div className="kpi-value num text-success">{activeReport.validCheckedCount}</div>
                <div className="kpi-meta">دون أخطاء ضمن نطاق الفحص</div>
              </div>
              <div className="kpi-icon success"><CheckCircle2 size={20} /></div>
            </div>
          </div>

          {activeReport.notes && (
            <div className="alert alert-info">
              <ShieldAlert size={17} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{activeReport.notes}</span>
            </div>
          )}

          {/* Filter & Issues Table */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                تفاصيل الأخطاء والملاحظات ({filteredIssues.length} من {activeReport.issues.length})
              </div>
              <div className="filter-bar no-print">
                <select className="form-select" style={{ width: 190 }} value={filterClass} onChange={(e) => setFilterClass(e.target.value as typeof filterClass)}>
                  <option value="all">جميع التصنيفات</option>
                  <option value="confirmed_error">أخطاء مؤكدة</option>
                  <option value="needs_review">ملاحظات تحتاج تدقيق</option>
                  <option value="missing_data">بيانات ناقصة</option>
                </select>
                <select className="form-select" style={{ width: 150 }} value={filterCat} onChange={(e) => setFilterCat(e.target.value as typeof filterCat)}>
                  <option value="all">جميع الفئات</option>
                  <option value="allowance">أخطاء علاوات</option>
                  <option value="promotion">أخطاء ترفيعات</option>
                  <option value="data">أخطاء بيانات</option>
                </select>
              </div>
            </div>

            <div className="table-wrap">
              {filteredIssues.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-state-icon" style={{ background: 'var(--success-100)', color: 'var(--success-700)' }}>
                    <CheckCircle2 size={26} />
                  </div>
                  <h3>لا توجد ملاحظات ضمن الفلتر الحالي</h3>
                  <p>جميع السجلات المطابقة لهذا الفلتر اجتازت الفحوص المنفذة دون أخطاء مسجلة.</p>
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>صف</th>
                      <th>الموظف</th>
                      <th>التصنيف</th>
                      <th>نوع الخطأ / الملاحظة</th>
                      <th>في Excel</th>
                      <th>المحسوب</th>
                      <th>السبب والتصحيح المقترح</th>
                      <th className="no-print">الإجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredIssues.map((iss) => (
                      <tr
                        key={iss.id}
                        className={iss.classification === 'confirmed_error' ? 'row-error' : 'row-warning'}
                      >
                        <td className="num fw-700">{iss.rowNumber}</td>
                        <td>
                          <div className="fw-600">{iss.fullName}</div>
                          <div className="text-xs text-muted num">{iss.employeeNumber}</div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              iss.classification === 'confirmed_error'
                                ? 'badge-danger'
                                : iss.classification === 'missing_data'
                                  ? 'badge-info'
                                  : 'badge-warning'
                            }`}
                          >
                            {iss.classification === 'confirmed_error'
                              ? 'خطأ مؤكد'
                              : iss.classification === 'missing_data'
                                ? 'بيانات ناقصة'
                                : 'تحتاج تدقيق'}
                          </span>
                        </td>
                        <td className="fw-600">{iss.issueType}</td>
                        <td className="text-danger">{iss.excelValue}</td>
                        <td className="text-success fw-600">{iss.calculatedValue}</td>
                        <td style={{ maxWidth: 280 }}>
                          <div className="text-xs">{iss.reason}</div>
                          <div className="text-xs text-secondary mt-1">
                            <strong>مقترح:</strong> {iss.suggestedCorrection}
                          </div>
                          {iss.resolution !== 'pending' && (
                            <div className="mt-1">
                              <span className={`badge ${iss.resolution === 'accepted' ? 'badge-success' : 'badge-muted'}`}>
                                {iss.resolution === 'accepted' ? '✓ تم اعتماد التصحيح' : 'تم التجاهل'}
                              </span>
                              {iss.resolutionNote && (
                                <span className="text-xs text-muted" style={{ marginRight: 6 }}>
                                  ({iss.resolutionNote})
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="no-print">
                          <div className="stack-sm" style={{ minWidth: 145 }}>
                            {iss.resolution === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-success btn-sm"
                                  onClick={() => handleAcceptCorrection(iss)}
                                >
                                  اعتماد التصحيح
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => {
                                    setIgnoreModalIssue(iss);
                                    setIgnoreReason('');
                                  }}
                                >
                                  تجاهل مع سبب
                                </button>
                              </>
                            )}
                            {iss.employeeId && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => openEmployeeProfile(iss.employeeId!)}
                              >
                                <ExternalLink size={13} /> فتح ملف الموظف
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

          <div className="print-only print-signatures">
            <div>تنظيم وإعداد وحدة العلاوات والترفيعات<br /><br />________________</div>
            <div>التدقيق المالي والإداري<br /><br />________________</div>
            <div>مصادقة مدير القطاع<br /><br />________________</div>
          </div>
        </div>
      )}

      {/* Ignore Issue Reason Modal */}
      <Modal
        open={Boolean(ignoreModalIssue)}
        onClose={() => setIgnoreModalIssue(null)}
        title="تجاهل الملاحظة مع تسجيل السبب"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setIgnoreModalIssue(null)}>
              إلغاء
            </button>
            <button type="button" className="btn btn-warning" onClick={confirmIgnoreIssue}>
              تأكيد التجاهل وتوثيق السبب
            </button>
          </>
        }
      >
        {ignoreModalIssue && (
          <div className="stack-sm">
            <div className="text-sm">
              الموظف: <strong>{ignoreModalIssue.fullName}</strong> — {ignoreModalIssue.issueType}
            </div>
            <div className="form-group">
              <label className="form-label">
                سبب التجاهل (إلزامي للتوثيق) <span className="req">*</span>
              </label>
              <textarea
                className="form-textarea"
                value={ignoreReason}
                onChange={(e) => setIgnoreReason(e.target.value)}
                placeholder="مثال: تم تصحيحه بكتاب إداري لاحق رقم ... / استثناء رسمي..."
                autoFocus
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
