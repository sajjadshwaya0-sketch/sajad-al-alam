import React, { useState } from 'react';
import { Shield, DatabaseBackup, RefreshCw, FlaskConical, Trash2, Upload, Download, CheckCircle2, AlertTriangle, Save } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import { hashPassword, verifyPassword } from '../engine/cryptoService';
import {
  exportBackupFile,
  isEncryptedBackupContent,
  restoreFromVerifiedBackup,
  verifyAndParseBackup,
  type VerifiedBackupPreview,
} from '../engine/backupService';
import { getSessionSyncToken, resolveSyncConflict, runManualSync, setSessionSyncToken } from '../engine/syncService';
import { clearDemoData, loadDemoData } from '../engine/demoData';
import { formatDateTimeDisplay } from '../engine/dateUtils';

export const Settings: React.FC = () => {
  const { preferences, securitySettings, syncConfig, backupRecords, refreshAll, notify } = useApp();
  const [tab, setTab] = useState<'general' | 'security' | 'backup' | 'sync'>('general');

  // General
  const [dateFormat, setDateFormat] = useState(preferences.dateFormat);
  const [directorate, setDirectorate] = useState(preferences.defaultDirectorate);
  const [sector, setSector] = useState(preferences.defaultHealthSector);
  const [autoBkp, setAutoBkp] = useState(preferences.autoBackupEnabled);
  const [autoBkpDays, setAutoBkpDays] = useState(preferences.autoBackupIntervalDays);

  // Security
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [autoLockMin, setAutoLockMin] = useState(securitySettings?.autoLockMinutes ?? 15);

  // Backup
  const [encPwd, setEncPwd] = useState('');
  const [restoreRaw, setRestoreRaw] = useState('');
  const [restorePwd, setRestorePwd] = useState('');
  const [restorePreview, setRestorePreview] = useState<VerifiedBackupPreview | null>(null);

  // Sync
  const [syncEnabled, setSyncEnabled] = useState(syncConfig.enabled);
  const [syncUrl, setSyncUrl] = useState(syncConfig.endpointUrl);
  const [syncDevice, setSyncDevice] = useState(syncConfig.deviceLabel);
  const [syncToken, setSyncToken] = useState(getSessionSyncToken());
  const [syncBusy, setSyncBusy] = useState(false);

  const saveGeneral = async () => {
    await db.preferences.update('default', {
      dateFormat,
      defaultDirectorate: directorate.trim(),
      defaultHealthSector: sector.trim() || 'قطاع الاعلام',
      autoBackupEnabled: autoBkp,
      autoBackupIntervalDays: Math.max(1, autoBkpDays || 7),
    });
    await refreshAll();
    notify('تم حفظ التفضيلات العامة.', 'success');
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!securitySettings) return;
    const ok = await verifyPassword(currentPwd, securitySettings.passwordHashHex, securitySettings.passwordSaltHex, securitySettings.iterations);
    if (!ok) {
      notify('كلمة المرور الحالية غير صحيحة.', 'error');
      return;
    }
    if (newPwd.length < 6 || newPwd !== confirmPwd) {
      notify('تحقق من كلمة المرور الجديدة (6 أحرف على الأقل ومتطابقة).', 'warning');
      return;
    }
    const hashed = await hashPassword(newPwd);
    await db.securitySettings.put({
      id: 'default',
      passwordHashHex: hashed.hashHex,
      passwordSaltHex: hashed.saltHex,
      iterations: hashed.iterations,
      autoLockMinutes: autoLockMin,
      passwordUpdatedAt: new Date().toISOString(),
    });
    await logAuditEvent({ action: 'security_change', actionLabel: 'تغيير كلمة مرور المدير', entityType: 'security' });
    setCurrentPwd('');
    setNewPwd('');
    setConfirmPwd('');
    await refreshAll();
    notify('تم تغيير كلمة المرور وإعدادات القفل بنجاح.', 'success');
  };

  const saveAutoLockOnly = async () => {
    if (!securitySettings) return;
    await db.securitySettings.update('default', { autoLockMinutes: autoLockMin });
    await refreshAll();
    notify('تم تحديث مدة القفل التلقائي.', 'success');
  };

  const handleExportBackup = async (withEncryption: boolean) => {
    if (withEncryption && encPwd.length < 6) {
      notify('أدخل كلمة مرور تشفير 6 أحرف على الأقل.', 'warning');
      return;
    }
    try {
      const rec = await exportBackupFile(withEncryption ? encPwd : undefined);
      setEncPwd('');
      await refreshAll();
      notify(`تم إنشاء النسخة الاحتياطية: ${rec.fileName}`, 'success');
    } catch {
      notify('تعذّر إنشاء النسخة الاحتياطية.', 'error');
    }
  };

  const handleRestoreFile = async (file: File) => {
    const text = await file.text();
    setRestoreRaw(text);
    setRestorePreview(null);
    if (isEncryptedBackupContent(text)) {
      notify('هذه نسخة احتياطية مشفرة — أدخل كلمة مرور فك التشفير ثم اضغط «تحقق».', 'info');
      return;
    }
    try {
      const preview = await verifyAndParseBackup(text);
      setRestorePreview(preview);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ملف النسخة الاحتياطية غير صالح.', 'error');
    }
  };

  const verifyEncryptedRestore = async () => {
    try {
      const preview = await verifyAndParseBackup(restoreRaw, restorePwd);
      setRestorePreview(preview);
      notify('تم فك التشفير والتحقق من سلامة النسخة بنجاح.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'فشل فك التشفير — تحقق من كلمة المرور.', 'error');
    }
  };

  const confirmRestore = async () => {
    if (!restorePreview) return;
    if (!window.confirm('تحذير: ستستبدل الاستعادة جميع البيانات المحلية بمحتوى النسخة الاحتياطية. هل تريد المتابعة؟')) return;
    try {
      await restoreFromVerifiedBackup(restorePreview);
      setRestorePreview(null);
      setRestoreRaw('');
      setRestorePwd('');
      await refreshAll();
      notify('تمت استعادة قاعدة البيانات بنجاح.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'فشلت عملية الاستعادة.', 'error');
    }
  };

  const saveSyncSettings = async () => {
    setSessionSyncToken(syncToken.trim());
    await db.syncConfig.update('default', {
      enabled: syncEnabled,
      endpointUrl: syncUrl.trim(),
      deviceLabel: syncDevice.trim() || 'جهازي',
    });
    await refreshAll();
    notify('تم حفظ إعدادات المزامنة (يُحفظ رمز الجلسة مؤقتاً فقط ولا يُخزّن داخل الكود).', 'success');
  };

  const triggerSync = async () => {
    setSyncBusy(true);
    try {
      const res = await runManualSync();
      await refreshAll();
      notify(res.message, res.success ? 'success' : 'warning');
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1>الإعدادات والأمان والنسخ الاحتياطي والمزامنة</h1>
          <p>تحكم كامل بالخصوصية المحلية، التشفير، النسخ الاحتياطي، المزامنة الاختيارية، والوضع التجريبي.</p>
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'general' ? 'active' : ''}`} onClick={() => setTab('general')}>عام والتنسيق</button>
        <button type="button" className={`tab-btn ${tab === 'security' ? 'active' : ''}`} onClick={() => setTab('security')}><Shield size={15} /> الحماية وكلمة المرور</button>
        <button type="button" className={`tab-btn ${tab === 'backup' ? 'active' : ''}`} onClick={() => setTab('backup')}><DatabaseBackup size={15} /> النسخ الاحتياطي والاستعادة</button>
        <button type="button" className={`tab-btn ${tab === 'sync' ? 'active' : ''}`} onClick={() => setTab('sync')}><RefreshCw size={15} /> المزامنة الاختيارية</button>
      </div>

      {tab === 'general' && (
        <div className="grid grid-2">
          <div className="card">
            <div className="card-header"><div className="card-title">التفضيلات العامة</div></div>
            <div className="card-body stack-sm">
              <div className="form-group">
                <label className="form-label">صيغة عرض التاريخ الميلادي</label>
                <select className="form-select" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}>
                  <option value="DD-MM-YYYY">يوم-شهر-سنة (23-12-2026)</option>
                  <option value="YYYY-MM-DD">سنة-شهر-يوم (2026-12-23)</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">الدائرة الافتراضية</label>
                <input className="form-input" value={directorate} onChange={(e) => setDirectorate(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">اسم القطاع الصحي</label>
                <input className="form-input" value={sector} onChange={(e) => setSector(e.target.value)} />
              </div>
              <label className="checkbox-row">
                <input type="checkbox" checked={autoBkp} onChange={(e) => setAutoBkp(e.target.checked)} />
                <span>تفعيل النسخ الاحتياطي الدوري التلقائي (لقطات محلية)</span>
              </label>
              {autoBkp && (
                <div className="form-group">
                  <label className="form-label">كل كم يوم؟</label>
                  <input type="number" min={1} max={90} className="form-input" value={autoBkpDays} onChange={(e) => setAutoBkpDays(Number(e.target.value))} />
                </div>
              )}
              <button type="button" className="btn btn-primary" onClick={saveGeneral}><Save size={15} /> حفظ التفضيلات</button>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><FlaskConical size={17} /> الوضع التجريبي (منفصل تماماً)</div></div>
            <div className="card-body stack-sm">
              <p className="text-sm text-secondary" style={{ margin: 0 }}>
                يمكنك تحميل بيانات توضيحية اصطناعية لتجربة الحاسبات ومدقق Excel والتقارير دون خلطها ببياناتك الحقيقية، وحذفها بالكامل بضغطة واحدة.
              </p>
              <div className="row-gap">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={async () => {
                    await loadDemoData();
                    await refreshAll();
                    notify('تم تحميل البيانات التجريبية التوضيحية.', 'info');
                  }}
                >
                  <FlaskConical size={15} /> تحميل البيانات التجريبية
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    if (!window.confirm('حذف جميع البيانات التجريبية؟')) return;
                    await clearDemoData();
                    await refreshAll();
                    notify('تم حذف جميع البيانات التجريبية بالكامل.', 'success');
                  }}
                >
                  <Trash2 size={15} /> حذف التجريبية فقط
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div className="card" style={{ maxWidth: 560 }}>
          <div className="card-header"><div className="card-title">أمان المدير والقفل التلقائي</div></div>
          <div className="card-body stack-md">
            <div className="form-group">
              <label className="form-label">مدة القفل التلقائي عند عدم النشاط</label>
              <div className="row-gap">
                <select className="form-select" style={{ flex: 1 }} value={autoLockMin} onChange={(e) => setAutoLockMin(Number(e.target.value))}>
                  <option value={5}>5 دقائق</option>
                  <option value={15}>15 دقيقة</option>
                  <option value={30}>30 دقيقة</option>
                  <option value={60}>ساعة واحدة</option>
                  <option value={0}>معطل</option>
                </select>
                <button type="button" className="btn btn-outline" onClick={saveAutoLockOnly}>حفظ المدة</button>
              </div>
            </div>
            <form onSubmit={changePassword} className="stack-sm" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <div className="fw-700 text-sm">تغيير كلمة المرور</div>
              <input type="password" className="form-input" placeholder="كلمة المرور الحالية" value={currentPwd} onChange={(e) => setCurrentPwd(e.target.value)} required />
              <input type="password" className="form-input" placeholder="كلمة المرور الجديدة (6+ أحرف)" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} required />
              <input type="password" className="form-input" placeholder="تأكيد كلمة المرور الجديدة" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} required />
              <button type="submit" className="btn btn-primary">تحديث كلمة المرور</button>
            </form>
          </div>
        </div>
      )}

      {tab === 'backup' && (
        <div className="stack-md">
          <div className="grid grid-2">
            <div className="card">
              <div className="card-header"><div className="card-title"><Download size={16} /> إنشاء نسخة احتياطية كاملة</div></div>
              <div className="card-body stack-sm">
                <p className="text-sm text-secondary" style={{ margin: 0 }}>
                  تصدّر قاعدة البيانات كاملة مع بصمة سلامة <strong>SHA-256</strong>، ويمكن تشفيرها بـ <strong>AES-GCM-256</strong> لنقلها بأمان إلى جهاز جديد.
                </p>
                <button type="button" className="btn btn-primary" onClick={() => handleExportBackup(false)}>تصدير نسخة JSON عادية</button>
                <div className="row-gap" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <input type="password" className="form-input" style={{ flex: 1 }} placeholder="كلمة مرور تشفير النسخة..." value={encPwd} onChange={(e) => setEncPwd(e.target.value)} />
                  <button type="button" className="btn btn-success" onClick={() => handleExportBackup(true)}>تصدير مشفرة</button>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><div className="card-title"><Upload size={16} /> استعادة نسخة احتياطية</div></div>
              <div className="card-body stack-sm">
                <input type="file" accept=".json" className="form-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleRestoreFile(f); e.target.value = ''; }} />
                {restoreRaw && isEncryptedBackupContent(restoreRaw) && !restorePreview && (
                  <div className="row-gap">
                    <input type="password" className="form-input" style={{ flex: 1 }} placeholder="كلمة مرور فك التشفير..." value={restorePwd} onChange={(e) => setRestorePwd(e.target.value)} />
                    <button type="button" className="btn btn-primary btn-sm" onClick={verifyEncryptedRestore}>تحقق وفك التشفير</button>
                  </div>
                )}
                {restorePreview && (
                  <div className="stack-sm">
                    <div className={`alert ${restorePreview.integrityValid ? 'alert-success' : 'alert-danger'}`}>
                      {restorePreview.integrityValid ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                      <span>
                        {restorePreview.integrityValid ? 'سلامة النسخة مؤكدة (SHA-256 متطابقة).' : 'فشل التحقق من سلامة النسخة!'}
                        {' '}عدد الموظفين: {restorePreview.recordCounts.employees ?? 0}
                      </span>
                    </div>
                    <button type="button" className="btn btn-warning" disabled={!restorePreview.integrityValid} onClick={confirmRestore}>
                      تأكيد استعادة قاعدة البيانات
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title">سجل النسخ الاحتياطية ({backupRecords.length})</div></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>الملف</th><th>النوع</th><th>مشفرة؟</th><th>الحجم</th><th>البصمة SHA-256</th><th>التاريخ</th></tr></thead>
                <tbody>
                  {backupRecords.map((b) => (
                    <tr key={b.id}>
                      <td className="fw-600">{b.fileName}</td>
                      <td>{b.kind === 'manual' ? 'يدوية' : 'تلقائية'}</td>
                      <td>{b.encrypted ? 'نعم (AES-256)' : 'لا'}</td>
                      <td className="num">{Math.round(b.sizeBytes / 1024)} KB</td>
                      <td className="mono text-xs">{b.checksumSha256.slice(0, 16)}…</td>
                      <td className="num text-xs">{formatDateTimeDisplay(b.createdAt, preferences.dateFormat)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'sync' && (
        <div className="stack-md">
          <div className="card">
            <div className="card-header"><div className="card-title">المزامنة الاختيارية بين الهاتف والحاسبة (Local-First)</div></div>
            <div className="card-body stack-sm">
              <div className="alert alert-info">
                <span>
                  البيانات محفوظة محلياً أولاً ولا تُرفع لأي جهة خارجية ما لم تفعّل المزامنة وتحدد خادمك الخاص. يمكنك تشغيل الخادم الاختياري المرفق عبر الأمر:{' '}
                  <code className="mono">SYNC_TOKEN=... node server/index.mjs</code>
                </span>
              </div>
              <label className="checkbox-row">
                <input type="checkbox" checked={syncEnabled} onChange={(e) => setSyncEnabled(e.target.checked)} />
                <span>تفعيل المزامنة مع الخادم الخاص عند توفر الإنترنت</span>
              </label>
              <div className="form-grid-3">
                <div className="form-group">
                  <label className="form-label">عنوان خادم المزامنة</label>
                  <input className="form-input mono" placeholder="https://your-sync-host" value={syncUrl} onChange={(e) => setSyncUrl(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">اسم هذا الجهاز</label>
                  <input className="form-input" value={syncDevice} onChange={(e) => setSyncDevice(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">رمز المزامنة (Session Token فقط)</label>
                  <input type="password" className="form-input" value={syncToken} onChange={(e) => setSyncToken(e.target.value)} placeholder="يُحفظ في الجلسة فقط" />
                </div>
              </div>
              <div className="row-gap">
                <button type="button" className="btn btn-outline" onClick={saveSyncSettings}><Save size={15} /> حفظ الإعدادات</button>
                <button type="button" className="btn btn-primary" disabled={syncBusy || !syncEnabled} onClick={triggerSync}>
                  <RefreshCw size={15} /> {syncBusy ? 'جارٍ المزامنة...' : 'مزامنة الآن'}
                </button>
              </div>
              <div className="text-xs text-muted">
                آخر مزامنة: {formatDateTimeDisplay(syncConfig.lastSyncAt, preferences.dateFormat)} • الحالة: {syncConfig.lastSyncMessage || syncConfig.lastSyncStatus}
              </div>
            </div>
          </div>

          {syncConfig.pendingConflicts.length > 0 && (
            <div className="card">
              <div className="card-header"><div className="card-title text-danger">تعارضات البيانات ({syncConfig.pendingConflicts.length})</div></div>
              <div className="card-body stack-sm">
                {syncConfig.pendingConflicts.map((c) => (
                  <div key={c.id} className="basis-item">
                    <div>
                      <strong>{c.summary}</strong>
                      <div className="text-xs text-muted">محلي: Rev {c.localRevision} | خادم: Rev {c.remoteRevision}</div>
                    </div>
                    <div className="row-gap">
                      <button type="button" className="btn btn-outline btn-sm" onClick={async () => { await resolveSyncConflict(c.id, 'local'); await refreshAll(); }}>الاحتفاظ بالمحلي</button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await resolveSyncConflict(c.id, 'remote'); await refreshAll(); }}>اعتماد السحابي</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
