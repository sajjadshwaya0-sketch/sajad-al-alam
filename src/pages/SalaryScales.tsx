import React, { useState } from 'react';
import { Table2, Plus, Upload, Lock, Unlock, Save, ShieldAlert, Download } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import type { CalculationRulesConfig, SalaryScaleRow, SalaryScaleVersion } from '../types';
import { generateId } from '../engine/cryptoService';
import { formatIQD, gradeLabel, parseFlexibleNumber, parseGradeNumber, todayISO } from '../engine/dateUtils';
import { parseExcelFile } from '../engine/excelAuditor';
import { exportToExcel } from '../engine/excelExport';
import { Modal } from '../components/Modal';

export const SalaryScales: React.FC = () => {
  const { salaryScales, rulesConfig, refreshAll, notify, fmtDate } = useApp();
  const [activeTab, setActiveTab] = useState<'scales' | 'rules'>('scales');
  const [selectedScaleId, setSelectedScaleId] = useState<string>(salaryScales[0]?.id ?? '');
  const [newScaleOpen, setNewScaleOpen] = useState(false);
  const [newScaleName, setNewScaleName] = useState('');
  const [newScaleRef, setNewScaleRef] = useState('');
  const [newScaleFrom, setNewScaleFrom] = useState(todayISO());
  const [newScaleTo, setNewScaleTo] = useState('');
  const [filterGrade, setFilterGrade] = useState<number>(10);

  // Add/Edit single row
  const [rowGrade, setRowGrade] = useState(10);
  const [rowStep, setRowStep] = useState(1);
  const [rowNominal, setRowNominal] = useState('');
  const [rowInc, setRowInc] = useState('');

  // Local editable copy of rules
  const [rulesDraft, setRulesDraft] = useState<CalculationRulesConfig>(rulesConfig);

  const activeScale = salaryScales.find((s) => s.id === selectedScaleId) ?? salaryScales[0] ?? null;

  const createVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newScaleName.trim() || !newScaleFrom) return;
    const now = new Date().toISOString();
    const version: SalaryScaleVersion = {
      id: generateId('scale'),
      name: newScaleName.trim(),
      referenceDoc: newScaleRef.trim() || undefined,
      effectiveFrom: newScaleFrom,
      effectiveTo: newScaleTo || undefined,
      isLocked: false,
      isActive: true,
      rows: [],
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    await db.salaryScales.add(version);
    await logAuditEvent({
      action: 'scale_change',
      actionLabel: 'إنشاء إصدار جديد لجدول الرواتب',
      entityType: 'salary_scale',
      entityId: version.id,
      entityLabel: version.name,
      newValue: { effectiveFrom: version.effectiveFrom, effectiveTo: version.effectiveTo },
    });
    setSelectedScaleId(version.id);
    setNewScaleOpen(false);
    setNewScaleName('');
    setNewScaleRef('');
    setNewScaleTo('');
    await refreshAll();
    notify('تم إنشاء إصدار جدول الرواتب بنجاح. يمكنك الآن إضافة الصفوف أو استيرادها من Excel.', 'success');
  };

  const addOrUpdateRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeScale) return;
    if (activeScale.isLocked) {
      notify('هذا الإصدار مقفل لحماية السجلات التاريخية. أنشئ إصداراً جديداً لتعديل المبالغ.', 'warning');
      return;
    }
    const nominal = Number(rowNominal);
    const inc = Number(rowInc);
    if (!Number.isFinite(nominal) || nominal <= 0 || !Number.isFinite(inc) || inc < 0) {
      notify('أدخل قيماً مالية صحيحة للراتب الاسمي والعلاوة.', 'warning');
      return;
    }
    const newRow: SalaryScaleRow = {
      grade: rowGrade,
      step: rowStep,
      nominalSalary: nominal,
      annualIncrement: inc,
      salaryAfterAllowance: nominal + inc,
    };
    const nextRows = [
      ...activeScale.rows.filter((r) => !(r.grade === rowGrade && r.step === rowStep)),
      newRow,
    ].sort((a, b) => b.grade - a.grade || a.step - b.step);

    await db.salaryScales.update(activeScale.id, {
      rows: nextRows,
      updatedAt: new Date().toISOString(),
      revision: (activeScale.revision ?? 1) + 1,
    });
    setRowNominal('');
    await refreshAll();
    notify(`تم حفظ الدرجة ${rowGrade} المرحلة ${rowStep}.`, 'success');
  };

  const importScaleFromExcel = async (file: File) => {
    if (!activeScale) {
      notify('أنشئ إصدار جدول رواتب أولاً ثم استورد الملف إليه.', 'warning');
      return;
    }
    if (activeScale.isLocked) {
      notify('لا يمكن تعديل إصدار مقفل. أنشئ إصداراً جديداً أولاً.', 'warning');
      return;
    }
    try {
      const parsed = await parseExcelFile(file, file.name);
      const rows = parsed.rawRowsBySheet[parsed.sheetNames[0]] ?? [];
      const imported: SalaryScaleRow[] = [];
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length < 4) continue;
        const g = parseGradeNumber(r[0]);
        const s = parseFlexibleNumber(r[1]);
        const nom = parseFlexibleNumber(r[2]);
        const inc = parseFlexibleNumber(r[3]);
        const after = r[4] !== undefined ? parseFlexibleNumber(r[4]) : null;
        if (g && s && nom !== null && inc !== null) {
          imported.push({
            grade: g,
            step: Math.round(s),
            nominalSalary: nom,
            annualIncrement: inc,
            salaryAfterAllowance: after ?? nom + inc,
          });
        }
      }
      if (!imported.length) {
        notify('لم يتم العثور على صفوف صالحة. الترتيب المطلوب للأعمدة: الدرجة | المرحلة | الراتب الاسمي | العلاوة السنوية | بعد العلاوة (اختياري).', 'warning');
        return;
      }
      await db.salaryScales.update(activeScale.id, {
        rows: imported.sort((a, b) => b.grade - a.grade || a.step - b.step),
        updatedAt: new Date().toISOString(),
        revision: (activeScale.revision ?? 1) + 1,
      });
      await logAuditEvent({
        action: 'scale_change',
        actionLabel: 'استيراد جدول رواتب من Excel',
        entityType: 'salary_scale',
        entityId: activeScale.id,
        entityLabel: activeScale.name,
        newValue: { rowsCount: imported.length, file: file.name },
      });
      await refreshAll();
      notify(`تم استيراد ${imported.length} صف مالي إلى «${activeScale.name}».`, 'success');
    } catch {
      notify('تعذرت قراءة ملف جدول الرواتب.', 'error');
    }
  };

  const toggleLock = async (scale: SalaryScaleVersion) => {
    await db.salaryScales.update(scale.id, { isLocked: !scale.isLocked, updatedAt: new Date().toISOString() });
    await refreshAll();
    notify(scale.isLocked ? 'تم فتح قفل الإصدار.' : 'تم قفل الإصدار لحماية الحسابات التاريخية.', 'info');
  };

  const downloadScaleTemplate = () => {
    exportToExcel('قالب-جدول-الرواتب-الرسمي', [
      {
        name: 'جدول الرواتب',
        headers: ['الدرجة', 'المرحلة', 'الراتب الاسمي', 'العلاوة السنوية', 'الراتب بعد العلاوة'],
        rows: [
          [10, 1, '', '', ''],
          [10, 2, '', '', ''],
          [9, 1, '', '', ''],
        ],
      },
    ]);
  };

  const saveRules = async () => {
    const updated: CalculationRulesConfig = {
      ...rulesDraft,
      rulesConfirmed: true,
      updatedAt: new Date().toISOString(),
    };
    await db.rulesConfig.put(updated);
    await logAuditEvent({
      action: 'rules_change',
      actionLabel: 'تحديث قواعد احتساب العلاوات والترفيعات والإجازات',
      entityType: 'rules_config',
      oldValue: { allowanceCycleMonths: rulesConfig.allowanceCycleMonths },
      newValue: { allowanceCycleMonths: updated.allowanceCycleMonths },
    });
    await refreshAll();
    notify('تم حفظ قواعد الحساب الرسمية بنجاح.', 'success');
  };

  const gradeRows = activeScale ? activeScale.rows.filter((r) => r.grade === filterGrade).sort((a, b) => a.step - b.step) : [];

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>جداول الدرجات والرواتب وقواعد الحساب</h1>
          <p>لا يخترع النظام أي مبالغ أو مدد قانونية؛ أدخل أو استورد الجداول الرسمية وإصداراتها مع حفظ التاريخ بالكامل.</p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-outline" onClick={downloadScaleTemplate}>
            <Download size={15} /> قالب Excel فارغ
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setNewScaleOpen(true)}>
            <Plus size={16} /> إصدار جدول جديد
          </button>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${activeTab === 'scales' ? 'active' : ''}`} onClick={() => setActiveTab('scales')}>
          <Table2 size={16} /> جداول الرواتب والإصدارات ({salaryScales.length})
        </button>
        <button type="button" className={`tab-btn ${activeTab === 'rules' ? 'active' : ''}`} onClick={() => { setRulesDraft(rulesConfig); setActiveTab('rules'); }}>
          <ShieldAlert size={16} /> قواعد الاستحقاق وتأثير الإجازات والعقوبات
        </button>
      </div>

      {activeTab === 'scales' && (
        <div className="stack-md">
          {salaryScales.length === 0 ? (
            <div className="card">
              <div className="empty-state">
                <div className="empty-state-icon"><Table2 size={26} /></div>
                <h3>لا يوجد جدول رواتب معتمد حالياً</h3>
                <p>أنشئ أول إصدار لجدول الرواتب الرسمي ثم أدخل القيم يدوياً أو استوردها من ملف Excel.</p>
                <button type="button" className="btn btn-primary" onClick={() => setNewScaleOpen(true)}>
                  <Plus size={15} /> إنشاء أول إصدار رسمي
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-3">
                {salaryScales.map((s) => (
                  <div
                    key={s.id}
                    className="card"
                    style={{
                      cursor: 'pointer',
                      borderColor: activeScale?.id === s.id ? 'var(--navy-700)' : undefined,
                      boxShadow: activeScale?.id === s.id ? 'var(--shadow-sm)' : undefined,
                    }}
                    onClick={() => setSelectedScaleId(s.id)}
                  >
                    <div className="card-body stack-sm">
                      <div className="row-between">
                        <strong className="text-sm">{s.name}</strong>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={(e) => { e.stopPropagation(); toggleLock(s); }}
                          title={s.isLocked ? 'مقفل لحماية التاريخ' : 'مفتوح للتعديل'}
                        >
                          {s.isLocked ? <Lock size={15} color="#b45309" /> : <Unlock size={15} color="#0d7a5f" />}
                        </button>
                      </div>
                      <div className="text-xs text-muted">
                        نفاذ: {fmtDate(s.effectiveFrom)} {s.effectiveTo ? `← ${fmtDate(s.effectiveTo)}` : '(مفتوح)'}
                      </div>
                      <div className="row-between">
                        <span className="badge badge-navy">{s.rows.length} صف مالي</span>
                        {s.isDemo && <span className="badge badge-warning">تجريبي</span>}
                        {s.isLocked && <span className="badge badge-muted">مقفل تاريخياً</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {activeScale && (
                <div className="card">
                  <div className="card-header">
                    <div className="card-title">{activeScale.name}</div>
                    <div className="row-gap">
                      <input
                        id="scale-excel-input"
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) importScaleFromExcel(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={activeScale.isLocked}
                        onClick={() => document.getElementById('scale-excel-input')?.click()}
                      >
                        <Upload size={14} /> استيراد من Excel
                      </button>
                    </div>
                  </div>

                  {!activeScale.isLocked && (
                    <div className="card-body" style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
                      <form onSubmit={addOrUpdateRow} className="filter-bar">
                        <select className="form-select" style={{ width: 140 }} value={rowGrade} onChange={(e) => setRowGrade(Number(e.target.value))}>
                          {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => <option key={g} value={g}>{gradeLabel(g)}</option>)}
                        </select>
                        <input type="number" min={1} max={20} className="form-input" style={{ width: 110 }} placeholder="المرحلة" value={rowStep} onChange={(e) => setRowStep(Number(e.target.value))} />
                        <input type="number" min={0} className="form-input" style={{ width: 170 }} placeholder="الراتب الاسمي (IQD)" value={rowNominal} onChange={(e) => setRowNominal(e.target.value)} required />
                        <input type="number" min={0} className="form-input" style={{ width: 160 }} placeholder="العلاوة السنوية (IQD)" value={rowInc} onChange={(e) => setRowInc(e.target.value)} required />
                        <button type="submit" className="btn btn-primary btn-sm">حفظ الصف</button>
                      </form>
                    </div>
                  )}

                  <div className="card-body">
                    <div className="row-gap mb-2">
                      {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => (
                        <button
                          key={g}
                          type="button"
                          className={`btn btn-sm ${filterGrade === g ? 'btn-primary' : 'btn-outline'}`}
                          onClick={() => setFilterGrade(g)}
                        >
                          الدرجة {g}
                        </button>
                      ))}
                    </div>
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>الدرجة</th>
                            <th>المرحلة</th>
                            <th>الراتب الاسمي (IQD)</th>
                            <th>مقدار العلاوة السنوية</th>
                            <th>الراتب بعد العلاوة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gradeRows.length === 0 ? (
                            <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24 }} className="text-muted">لا توجد مراحل مدخلة لهذه الدرجة بعد.</td></tr>
                          ) : (
                            gradeRows.map((r) => (
                              <tr key={`${r.grade}-${r.step}`}>
                                <td className="fw-600">{gradeLabel(r.grade)}</td>
                                <td className="num fw-600">{r.step}</td>
                                <td className="num">{formatIQD(r.nominalSalary)}</td>
                                <td className="num text-success">{formatIQD(r.annualIncrement)}</td>
                                <td className="num fw-700">{formatIQD(r.salaryAfterAllowance)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'rules' && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div className="card-title">القواعد العامة للعلاوات والترفيعات</div>
              <button type="button" className="btn btn-success btn-sm" onClick={saveRules}>
                <Save size={15} /> حفظ وتأكيد القواعد
              </button>
            </div>
            <div className="card-body stack-md">
              <div className="form-grid-3">
                <div className="form-group">
                  <label className="form-label">دورة العلاوة السنوية (بالأشهر)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    className="form-input"
                    value={rulesDraft.allowanceCycleMonths ?? ''}
                    placeholder="مثال: 12"
                    onChange={(e) => setRulesDraft({ ...rulesDraft, allowanceCycleMonths: e.target.value ? Number(e.target.value) : null })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">الحد الأقصى الافتراضي للمراحل</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    className="form-input"
                    value={rulesDraft.defaultMaxStep ?? ''}
                    placeholder="مثال: 11"
                    onChange={(e) => setRulesDraft({ ...rulesDraft, defaultMaxStep: e.target.value ? Number(e.target.value) : null })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">فترات التنبيه (أيام مفصولة بفاصلة)</label>
                  <input
                    className="form-input"
                    value={rulesDraft.alertDays.join(',')}
                    onChange={(e) =>
                      setRulesDraft({
                        ...rulesDraft,
                        alertDays: e.target.value
                          .split(',')
                          .map((x) => Number(x.trim()))
                          .filter((n) => Number.isFinite(n) && n > 0),
                      })
                    }
                  />
                </div>
              </div>

              <div className="fw-700 text-sm">مدد الترفيع المطلوبة بين الدرجات (قابلة للتعديل وفق التعليمات الرسمية):</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>من الدرجة ← إلى الدرجة</th>
                      <th>المدة المطلوبة (سنوات)</th>
                      <th>قاعدة تحديد المرحلة الجديدة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rulesDraft.promotionGradeRules.map((gr, idx) => (
                      <tr key={gr.fromGrade}>
                        <td className="fw-600">{gradeLabel(gr.fromGrade)} ← {gradeLabel(gr.toGrade)}</td>
                        <td style={{ width: 170 }}>
                          <input
                            type="number"
                            min={1}
                            max={15}
                            className="form-input"
                            placeholder="غير محدد"
                            value={gr.requiredYears ?? ''}
                            onChange={(e) => {
                              const next = [...rulesDraft.promotionGradeRules];
                              next[idx] = { ...gr, requiredYears: e.target.value ? Number(e.target.value) : null };
                              setRulesDraft({ ...rulesDraft, promotionGradeRules: next });
                            }}
                          />
                        </td>
                        <td style={{ width: 240 }}>
                          <select
                            className="form-select"
                            value={gr.stepRule}
                            onChange={(e) => {
                              const next = [...rulesDraft.promotionGradeRules];
                              next[idx] = { ...gr, stepRule: e.target.value as typeof gr.stepRule };
                              setRulesDraft({ ...rulesDraft, promotionGradeRules: next });
                            }}
                          >
                            <option value="nearest_higher_salary">أقرب راتب أعلى في الدرجة التالية</option>
                            <option value="first_step">المرحلة الأولى</option>
                            <option value="same_step">نفس المرحلة</option>
                            <option value="manual">تحديد يدوي</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="fw-700 text-sm">قواعد تأثير الإجازات والعقوبات والشكر (لا يُخصم شيء تلقائياً إلا بعد التفعيل):</div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>نوع الحدث</th>
                      <th>مضبوط ومفعّل؟</th>
                      <th>الأثر على العلاوة</th>
                      <th>الأثر على الترفيع</th>
                      <th>السند / الملاحظة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rulesDraft.eventImpactRules.map((er, idx) => (
                      <tr key={er.eventType}>
                        <td className="fw-600">{er.label}</td>
                        <td>
                          <input
                            type="checkbox"
                            checked={er.isConfigured}
                            onChange={(e) => {
                              const next = [...rulesDraft.eventImpactRules];
                              next[idx] = { ...er, isConfigured: e.target.checked };
                              setRulesDraft({ ...rulesDraft, eventImpactRules: next });
                            }}
                          />
                        </td>
                        <td>
                          <select
                            className="form-select"
                            value={er.allowanceEffect}
                            onChange={(e) => {
                              const next = [...rulesDraft.eventImpactRules];
                              next[idx] = { ...er, allowanceEffect: e.target.value as typeof er.allowanceEffect, allowanceValue: 1 };
                              setRulesDraft({ ...rulesDraft, eventImpactRules: next });
                            }}
                          >
                            <option value="none">لا يوجد أثر</option>
                            <option value="delay_days">تأجيل بعدد الأيام</option>
                            <option value="advance_days">تقديم (قدم) بعدد الأيام</option>
                            <option value="fixed_months_delay">تأجيل ثابت (أشهر)</option>
                          </select>
                        </td>
                        <td>
                          <select
                            className="form-select"
                            value={er.promotionEffect}
                            onChange={(e) => {
                              const next = [...rulesDraft.eventImpactRules];
                              next[idx] = { ...er, promotionEffect: e.target.value as typeof er.promotionEffect, promotionValue: 1 };
                              setRulesDraft({ ...rulesDraft, eventImpactRules: next });
                            }}
                          >
                            <option value="none">لا يوجد أثر</option>
                            <option value="delay_days">تأجيل بعدد الأيام</option>
                            <option value="advance_days">تقديم (قدم) بعدد الأيام</option>
                            <option value="fixed_months_delay">تأجيل ثابت (أشهر)</option>
                            <option value="block">مانع ترفيع</option>
                          </select>
                        </td>
                        <td>
                          <input
                            className="form-input"
                            placeholder="مرجع التعليمات..."
                            value={er.legalBasis ?? ''}
                            onChange={(e) => {
                              const next = [...rulesDraft.eventImpactRules];
                              next[idx] = { ...er, legalBasis: e.target.value };
                              setRulesDraft({ ...rulesDraft, eventImpactRules: next });
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={newScaleOpen}
        onClose={() => setNewScaleOpen(false)}
        title="إنشاء إصدار جديد لجدول الرواتب"
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setNewScaleOpen(false)}>إلغاء</button>
            <button type="submit" form="new-scale-form" className="btn btn-primary">إنشاء الإصدار</button>
          </>
        }
      >
        <form id="new-scale-form" onSubmit={createVersion} className="stack-sm">
          <div className="form-group">
            <label className="form-label">اسم الإصدار <span className="req">*</span></label>
            <input className="form-input" value={newScaleName} onChange={(e) => setNewScaleName(e.target.value)} placeholder="مثال: جدول الرواتب الرسمي المعتمد 2026" required />
          </div>
          <div className="form-group">
            <label className="form-label">رقم/اسم المرجع القانوني (اختياري)</label>
            <input className="form-input" value={newScaleRef} onChange={(e) => setNewScaleRef(e.target.value)} />
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">تاريخ بداية النفاذ <span className="req">*</span></label>
              <input type="date" className="form-input" value={newScaleFrom} onChange={(e) => setNewScaleFrom(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label">تاريخ نهاية النفاذ (اختياري)</label>
              <input type="date" className="form-input" value={newScaleTo} onChange={(e) => setNewScaleTo(e.target.value)} />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
