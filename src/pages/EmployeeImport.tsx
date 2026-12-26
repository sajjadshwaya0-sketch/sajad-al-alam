import React, { useMemo, useState } from 'react';
import { Upload, CheckCircle2, AlertTriangle, RotateCcw, ArrowRight, Play } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { Employee, ExcelFieldKey, ImportBatchRecord } from '../types';
import {
  EXCEL_FIELD_LABELS,
  autoMapColumns,
  columnIndexToLetter,
  extractHeaders,
  parseExcelFile,
  type ParsedWorkbookInfo,
} from '../engine/excelAuditor';
import { normalizeArabicText, parseFlexibleDate, parseFlexibleNumber, parseGradeNumber } from '../engine/dateUtils';
import { generateId } from '../engine/cryptoService';

const IMPORT_FIELDS: ExcelFieldKey[] = [
  'employeeNumber',
  'fullName',
  'institutionName',
  'departmentName',
  'jobTitle',
  'certificate',
  'specialization',
  'appointmentDate',
  'commencementDate',
  'currentGrade',
  'currentStep',
  'nominalSalary',
  'lastAllowanceDate',
  'lastPromotionDate',
  'allowanceDueDate',
  'promotionDueDate',
  'orderNumber',
  'orderDate',
  'notes',
];

export const EmployeeImport: React.FC = () => {
  const { employees, institutions, importBatches, preferences, refreshAll, notify, fmtDate } = useApp();
  const [step, setStep] = useState<1 | 2>(1);
  const [workbook, setWorkbook] = useState<ParsedWorkbookInfo | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headerRowIndex, setHeaderRowIndex] = useState(1);
  const [dataStartRowIndex, setDataStartRowIndex] = useState(2);
  const [mappings, setMappings] = useState<Partial<Record<ExcelFieldKey, string>>>({});
  const [updateExisting, setUpdateExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  const sheetRows = useMemo(
    () => (workbook && selectedSheet ? workbook.rawRowsBySheet[selectedSheet] ?? [] : []),
    [workbook, selectedSheet],
  );
  const headers = useMemo(() => extractHeaders(sheetRows, headerRowIndex), [sheetRows, headerRowIndex]);

  const colIdx = useMemo(() => {
    const map = {} as Record<ExcelFieldKey, number>;
    for (const f of IMPORT_FIELDS) {
      const ref = mappings[f];
      const idx = ref ? headers.findIndex((h) => h.letter === ref) : -1;
      map[f] = idx;
    }
    return map;
  }, [headers, mappings]);

  const previewRows = useMemo(() => {
    if (!workbook) return [];
    const existingByNum = new Map(employees.map((e) => [normalizeArabicText(e.employeeNumber), e]));
    const seenInFile = new Set<string>();

    const out: Array<{
      rowNumber: number;
      employeeNumber: string;
      fullName: string;
      institutionName: string;
      departmentName: string;
      jobTitle: string;
      certificate: string;
      specialization: string;
      appointmentDate?: string;
      commencementDate?: string;
      currentGrade: number | null;
      currentStep: number | null;
      nominalSalary: number | null;
      lastAllowanceDate?: string;
      lastPromotionDate?: string;
      nextAllowanceDate?: string;
      expectedPromotionDate?: string;
      lastOrderNumber?: string;
      lastOrderDate?: string;
      notes?: string;
      state: 'new' | 'existing' | 'duplicate_in_file' | 'invalid';
      reason?: string;
      existingId?: string;
    }> = [];

    for (let i = dataStartRowIndex - 1; i < sheetRows.length; i++) {
      const row = sheetRows[i];
      if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;

      const get = (f: ExcelFieldKey) => {
        const idx = colIdx[f];
        return idx >= 0 && idx < row.length ? row[idx] : undefined;
      };
      const getStr = (f: ExcelFieldKey) => {
        const v = get(f);
        return v === null || v === undefined ? '' : String(v).trim();
      };

      const empNum = getStr('employeeNumber');
      const empNumNorm = normalizeArabicText(empNum);
      const fullName = getStr('fullName');

      let state: (typeof out)[number]['state'] = 'new';
      let reason: string | undefined;
      let existingId: string | undefined;

      if (!empNum || !fullName) {
        state = 'invalid';
        reason = !empNum ? 'الرقم الوظيفي مفقود' : 'الاسم مفقود';
      } else if (seenInFile.has(empNumNorm)) {
        state = 'duplicate_in_file';
        reason = 'رقم وظيفي مكرر داخل الملف';
      } else {
        seenInFile.add(empNumNorm);
        const existing = existingByNum.get(empNumNorm);
        if (existing) {
          state = 'existing';
          existingId = existing.id;
          reason = updateExisting ? 'سيتم تحديث السجل' : 'سيُتجاهل (منع التكرار)';
        }
      }

      out.push({
        rowNumber: i + 1,
        employeeNumber: empNum,
        fullName,
        institutionName: getStr('institutionName'),
        departmentName: getStr('departmentName'),
        jobTitle: getStr('jobTitle'),
        certificate: getStr('certificate'),
        specialization: getStr('specialization'),
        appointmentDate: parseFlexibleDate(get('appointmentDate')) ?? undefined,
        commencementDate: parseFlexibleDate(get('commencementDate')) ?? undefined,
        currentGrade: parseGradeNumber(get('currentGrade')),
        currentStep: parseFlexibleNumber(get('currentStep')),
        nominalSalary: parseFlexibleNumber(get('nominalSalary')),
        lastAllowanceDate: parseFlexibleDate(get('lastAllowanceDate')) ?? undefined,
        lastPromotionDate: parseFlexibleDate(get('lastPromotionDate')) ?? undefined,
        nextAllowanceDate: parseFlexibleDate(get('allowanceDueDate')) ?? undefined,
        expectedPromotionDate: parseFlexibleDate(get('promotionDueDate')) ?? undefined,
        lastOrderNumber: getStr('orderNumber') || undefined,
        lastOrderDate: parseFlexibleDate(get('orderDate')) ?? undefined,
        notes: getStr('notes') || undefined,
        state,
        reason,
        existingId,
      });
    }
    return out;
  }, [workbook, sheetRows, dataStartRowIndex, colIdx, employees, updateExisting]);

  const handleFile = async (file: File) => {
    try {
      const parsed = await parseExcelFile(file, file.name);
      if (!parsed.sheetNames.length) {
        notify('الملف لا يحتوي على أوراق عمل صالحة.', 'error');
        return;
      }
      setWorkbook(parsed);
      const sh = parsed.sheetNames[0];
      setSelectedSheet(sh);
      setHeaderRowIndex(1);
      setDataStartRowIndex(2);
      setMappings(autoMapColumns(extractHeaders(parsed.rawRowsBySheet[sh] ?? [], 1)));
      setStep(2);
      notify(`تم تحميل الملف «${file.name}».`, 'success');
    } catch {
      notify('تعذرت قراءة ملف Excel.', 'error');
    }
  };

  const executeImport = async () => {
    if (!workbook) return;
    if (!mappings.employeeNumber || !mappings.fullName) {
      notify('يجب مطابقة عمودي الرقم الوظيفي والاسم على الأقل.', 'warning');
      return;
    }
    setImporting(true);
    try {
      const now = new Date().toISOString();
      const batchId = generateId('imp');
      const addedEmployeeIds: string[] = [];
      const updatedSnapshots: Array<{ employeeId: string; before: Employee }> = [];
      let skippedCount = 0;

      const instByName = new Map(institutions.map((i) => [normalizeArabicText(i.name), i]));

      for (const r of previewRows) {
        if (r.state === 'invalid' || r.state === 'duplicate_in_file') {
          skippedCount++;
          continue;
        }
        if (r.state === 'existing') {
          if (!updateExisting || !r.existingId) {
            skippedCount++;
            continue;
          }
          const existing = await db.employees.get(r.existingId);
          if (!existing) continue;
          updatedSnapshots.push({ employeeId: existing.id, before: { ...existing } });
          await db.employees.update(existing.id, {
            fullName: r.fullName || existing.fullName,
            departmentName: r.departmentName || existing.departmentName,
            jobTitle: r.jobTitle || existing.jobTitle,
            certificate: r.certificate || existing.certificate,
            specialization: r.specialization || existing.specialization,
            appointmentDate: r.appointmentDate || existing.appointmentDate,
            commencementDate: r.commencementDate || existing.commencementDate,
            currentGrade: r.currentGrade ?? existing.currentGrade,
            currentStep: r.currentStep !== null ? Math.round(r.currentStep) : existing.currentStep,
            nominalSalary: r.nominalSalary ?? existing.nominalSalary,
            lastAllowanceDate: r.lastAllowanceDate || existing.lastAllowanceDate,
            lastPromotionDate: r.lastPromotionDate || existing.lastPromotionDate,
            nextAllowanceDate: r.nextAllowanceDate || existing.nextAllowanceDate,
            expectedPromotionDate: r.expectedPromotionDate || existing.expectedPromotionDate,
            lastOrderNumber: r.lastOrderNumber || existing.lastOrderNumber,
            lastOrderDate: r.lastOrderDate || existing.lastOrderDate,
            notes: r.notes || existing.notes,
            updatedAt: now,
            revision: (existing.revision ?? 1) + 1,
          });
          continue;
        }

        // Resolve or auto-create institution if named in Excel
        let instId = '';
        if (r.institutionName) {
          const norm = normalizeArabicText(r.institutionName);
          let found = instByName.get(norm);
          if (!found) {
            found = {
              id: generateId('inst'),
              name: r.institutionName,
              type: 'center',
              sectorName: preferences.defaultHealthSector || 'قطاع الاعلام',
              createdAt: now,
              updatedAt: now,
              revision: 1,
            };
            await db.institutions.put(found);
            instByName.set(norm, found);
          }
          instId = found.id;
        }

        const empId = generateId('emp');
        const emp: Employee = {
          id: empId,
          employeeNumber: r.employeeNumber,
          fullName: r.fullName,
          directorate: preferences.defaultDirectorate,
          healthSector: preferences.defaultHealthSector || 'قطاع الاعلام',
          institutionId: instId,
          institutionName: r.institutionName || undefined,
          departmentName: r.departmentName || undefined,
          jobTitle: r.jobTitle || undefined,
          certificate: r.certificate || undefined,
          specialization: r.specialization || undefined,
          appointmentDate: r.appointmentDate,
          commencementDate: r.commencementDate,
          currentGrade: r.currentGrade,
          currentStep: r.currentStep !== null ? Math.round(r.currentStep) : null,
          nominalSalary: r.nominalSalary,
          lastAllowanceDate: r.lastAllowanceDate,
          lastPromotionDate: r.lastPromotionDate,
          nextAllowanceDate: r.nextAllowanceDate,
          expectedPromotionDate: r.expectedPromotionDate,
          lastOrderNumber: r.lastOrderNumber,
          lastOrderDate: r.lastOrderDate,
          status: 'active',
          notes: r.notes,
          importBatchId: batchId,
          createdAt: now,
          updatedAt: now,
          revision: 1,
        };
        await db.employees.add(emp);
        addedEmployeeIds.push(empId);
      }

      const batch: ImportBatchRecord = {
        id: batchId,
        fileName: workbook.fileName,
        importedAt: now,
        addedEmployeeIds,
        updatedSnapshots,
        skippedCount,
        undone: false,
      };
      await db.importBatches.add(batch);
      await logAuditEvent({
        action: 'excel_import',
        actionLabel: 'استيراد جماعي للموظفين من Excel',
        entityType: 'import_batch',
        entityId: batchId,
        entityLabel: workbook.fileName,
        newValue: { added: addedEmployeeIds.length, updated: updatedSnapshots.length, skipped: skippedCount },
      });
      await refreshAll();
      setStep(1);
      setWorkbook(null);
      notify(
        `اكتمل الاستيراد: أُضيف ${addedEmployeeIds.length}، حُدّث ${updatedSnapshots.length}، تم تجاهل ${skippedCount}.`,
        'success',
      );
    } finally {
      setImporting(false);
    }
  };

  const handleUndoBatch = async (batch: ImportBatchRecord) => {
    if (batch.undone) return;
    if (!window.confirm(`هل تريد التراجع الكامل عن عملية الاستيراد «${batch.fileName}»؟`)) return;
    await db.transaction('rw', [db.employees, db.importBatches], async () => {
      if (batch.addedEmployeeIds.length) {
        await db.employees.bulkDelete(batch.addedEmployeeIds);
      }
      for (const snap of batch.updatedSnapshots) {
        await db.employees.put(snap.before);
      }
      await db.importBatches.update(batch.id, { undone: true, undoneAt: new Date().toISOString() });
    });
    await logAuditEvent({
      action: 'excel_import_undo',
      actionLabel: 'التراجع الكامل عن عملية استيراد Excel',
      entityType: 'import_batch',
      entityId: batch.id,
      entityLabel: batch.fileName,
    });
    await refreshAll();
    notify('تم التراجع عن عملية الاستيراد وإعادة البيانات كما كانت.', 'success');
  };

  const summary = {
    new: previewRows.filter((r) => r.state === 'new').length,
    existing: previewRows.filter((r) => r.state === 'existing').length,
    dup: previewRows.filter((r) => r.state === 'duplicate_in_file').length,
    invalid: previewRows.filter((r) => r.state === 'invalid').length,
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>الاستيراد الجماعي للموظفين من Excel</h1>
          <p>استيراد ذكي مع كشف التكرار والبيانات الناقصة، معاينة قبل الحفظ، وإمكانية التراجع الكامل عن أي دفعة.</p>
        </div>
      </div>

      {step === 1 && (
        <div className="grid grid-2">
          <div className="card">
            <div className="card-header">
              <div className="card-title">رفع ملف الموظفين (XLSX / CSV)</div>
            </div>
            <div className="card-body">
              <div
                className="dropzone"
                onClick={() => document.getElementById('emp-import-input')?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFile(f);
                }}
              >
                <input
                  id="emp-import-input"
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                    e.target.value = '';
                  }}
                />
                <div className="empty-state-icon">
                  <Upload size={26} />
                </div>
                <h3>اضغط لاختيار ملف الموظفين أو اسحبه هنا</h3>
                <p className="text-muted text-sm" style={{ margin: 0 }}>
                  لن يتم إنشاء أي موظفين مكررين عند استيراد نفس الملف أكثر من مرة.
                </p>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">سجل دفعات الاستيراد (مع التراجع)</div>
            </div>
            <div className="card-body stack-sm" style={{ maxHeight: 320, overflowY: 'auto' }}>
              {importBatches.length === 0 ? (
                <p className="text-muted text-sm">لا توجد عمليات استيراد سابقة.</p>
              ) : (
                importBatches.map((b) => (
                  <div key={b.id} className="basis-item">
                    <div>
                      <div className="fw-600">{b.fileName}</div>
                      <div className="text-xs text-muted">
                        {fmtDate(b.importedAt.slice(0, 10))} • إضافة: {b.addedEmployeeIds.length} • تحديث:{' '}
                        {b.updatedSnapshots.length} • تخطي: {b.skippedCount}
                      </div>
                    </div>
                    {b.undone ? (
                      <span className="badge badge-muted">تم التراجع</span>
                    ) : (
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => handleUndoBatch(b)}>
                        <RotateCcw size={13} /> تراجع كامل
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {step === 2 && workbook && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div className="card-title">مطابقة الأعمدة ومعاينة: {workbook.fileName}</div>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setStep(1)}>
                <ArrowRight size={14} /> رجوع
              </button>
            </div>
            <div className="card-body stack-md">
              <div className="form-grid-3">
                <div className="form-group">
                  <label className="form-label">ورقة العمل</label>
                  <select className="form-select" value={selectedSheet} onChange={(e) => setSelectedSheet(e.target.value)}>
                    {workbook.sheetNames.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">صف العناوين</label>
                  <input
                    type="number"
                    min={1}
                    className="form-input"
                    value={headerRowIndex}
                    onChange={(e) => {
                      const v = Math.max(1, Number(e.target.value) || 1);
                      setHeaderRowIndex(v);
                      setMappings(autoMapColumns(extractHeaders(sheetRows, v)));
                    }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">صف بداية البيانات</label>
                  <input
                    type="number"
                    min={1}
                    className="form-input"
                    value={dataStartRowIndex}
                    onChange={(e) => setDataStartRowIndex(Math.max(1, Number(e.target.value) || 2))}
                  />
                </div>
              </div>

              <div className="form-grid-3">
                {IMPORT_FIELDS.map((fk) => (
                  <div key={fk} className="form-group">
                    <label className="form-label text-xs">
                      {EXCEL_FIELD_LABELS[fk]}
                      {(fk === 'employeeNumber' || fk === 'fullName') && <span className="req">*</span>}
                    </label>
                    <select
                      className="form-select"
                      value={mappings[fk] ?? ''}
                      onChange={(e) => setMappings((p) => ({ ...p, [fk]: e.target.value || undefined }))}
                    >
                      <option value="">— غير محدد —</option>
                      {headers.map((h) => (
                        <option key={h.letter} value={h.letter}>
                          [{columnIndexToLetter(h.index)}] {h.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={updateExisting}
                  onChange={(e) => setUpdateExisting(e.target.checked)}
                />
                <span>تحديث بيانات الموظفين الموجودين مسبقاً عند تطابق الرقم الوظيفي (بدلاً من تخطيهم)</span>
              </label>

              <div className="row-gap">
                <span className="badge badge-success"><CheckCircle2 size={13} /> جدد: {summary.new}</span>
                <span className="badge badge-info">موجودون: {summary.existing}</span>
                <span className="badge badge-danger"><AlertTriangle size={13} /> مكرر بالملف: {summary.dup}</span>
                <span className="badge badge-warning">بيانات ناقصة: {summary.invalid}</span>
              </div>

              <div className="table-wrap" style={{ maxHeight: 340, border: '1px solid var(--border)', borderRadius: 8 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>صف</th>
                      <th>الرقم الوظيفي</th>
                      <th>الاسم</th>
                      <th>المؤسسة</th>
                      <th>الدرجة/المرحلة</th>
                      <th>الراتب الاسمي</th>
                      <th>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.slice(0, 120).map((r) => (
                      <tr key={r.rowNumber} className={r.state === 'duplicate_in_file' || r.state === 'invalid' ? 'row-error' : ''}>
                        <td className="num">{r.rowNumber}</td>
                        <td className="num">{r.employeeNumber || '—'}</td>
                        <td>{r.fullName || '—'}</td>
                        <td>{r.institutionName || '—'}</td>
                        <td className="num">{r.currentGrade ?? '—'} / {r.currentStep ?? '—'}</td>
                        <td className="num">{r.nominalSalary ?? '—'}</td>
                        <td>
                          <span
                            className={`badge ${
                              r.state === 'new'
                                ? 'badge-success'
                                : r.state === 'existing'
                                  ? 'badge-info'
                                  : 'badge-danger'
                            }`}
                          >
                            {r.state === 'new' ? 'جديد' : r.state === 'existing' ? r.reason : r.reason}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card-footer">
              <span className="text-sm text-muted">المعاينة تعرض أول 120 صفاً؛ عند التنفيذ سيتم استيراد جميع الصفوف الصالحة ({summary.new + (updateExisting ? summary.existing : 0)}).</span>
              <button type="button" className="btn btn-success" disabled={importing} onClick={executeImport}>
                <Play size={16} />
                {importing ? 'جارٍ الاستيراد...' : 'اعتماد الاستيراد الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
