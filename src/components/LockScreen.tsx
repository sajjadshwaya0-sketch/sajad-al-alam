import React, { useState } from 'react';
import { Lock, ShieldCheck, KeyRound, Eye, EyeOff } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useApp } from '../context/AppContext';
import { db, logAuditEvent } from '../db/database';
import { hashPassword, verifyPassword } from '../engine/cryptoService';

export const LockScreen: React.FC = () => {
  const { hasPasswordSetup, securitySettings, unlockApp, refreshAll, notify } = useApp();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [autoLockMinutes, setAutoLockMinutes] = useState(15);
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 6) {
      setError('يجب أن تكون كلمة المرور 6 أحرف على الأقل.');
      return;
    }
    if (password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    setBusy(true);
    try {
      const hashed = await hashPassword(password);
      await db.securitySettings.put({
        id: 'default',
        passwordHashHex: hashed.hashHex,
        passwordSaltHex: hashed.saltHex,
        iterations: hashed.iterations,
        autoLockMinutes,
        passwordUpdatedAt: new Date().toISOString(),
      });
      await logAuditEvent({
        action: 'security_change',
        actionLabel: 'إعداد كلمة مرور المدير لأول مرة',
        entityType: 'security',
      });
      await refreshAll();
      unlockApp();
      notify('تم تأمين النظام وفتح لوحة الإدارة بنجاح.', 'success');
    } catch {
      setError('حدث خطأ أثناء حفظ كلمة المرور.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!securitySettings) return;
    setError('');
    setBusy(true);
    try {
      const ok = await verifyPassword(
        password,
        securitySettings.passwordHashHex,
        securitySettings.passwordSaltHex,
        securitySettings.iterations,
      );
      if (!ok) {
        setError('كلمة المرور غير صحيحة. يرجى المحاولة مرة أخرى.');
        setBusy(false);
        return;
      }
      unlockApp();
    } catch {
      setError('تعذّر التحقق من كلمة المرور.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-card">
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <BrandLogo size={68} />
        </div>
        <h1>علاوات وترفيعات قطاع الاعلام</h1>
        <div className="lock-sub">
          <span className="ltr-num">sajad al-alam</span> — نظام إدارة الموارد البشرية المحلي
        </div>

        {!hasPasswordSetup ? (
          <form className="lock-form" onSubmit={handleSetup}>
            <div className="alert alert-info">
              <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                إعداد الحماية الأولي: هذا النظام مخصص لمستخدم واحد (المدير). يتم تشفير كلمة المرور محلياً باستخدام{' '}
                <strong>PBKDF2-SHA256</strong> ولا تُرسل إلى أي جهة خارجية.
              </span>
            </div>

            <div className="form-group">
              <label className="form-label">
                إنشاء كلمة مرور المدير <span className="req">*</span>
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPwd ? 'text' : 'password'}
                  className="form-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="6 أحرف أو أكثر"
                  autoFocus
                  required
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => setShowPwd((v) => !v)}
                  style={{ position: 'absolute', left: 2, top: 2 }}
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">
                تأكيد كلمة المرور <span className="req">*</span>
              </label>
              <input
                type={showPwd ? 'text' : 'password'}
                className="form-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="أعد إدخال كلمة المرور"
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">القفل التلقائي عند عدم النشاط</label>
              <select
                className="form-select"
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
              >
                <option value={5}>بعد 5 دقائق</option>
                <option value={15}>بعد 15 دقيقة</option>
                <option value={30}>بعد 30 دقيقة</option>
                <option value={60}>بعد ساعة واحدة</option>
                <option value={0}>تعطيل القفل التلقائي</option>
              </select>
            </div>

            {error && <div className="alert alert-danger">{error}</div>}

            <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%', padding: 11 }}>
              <KeyRound size={17} />
              {busy ? 'جارٍ التشفير والحفظ...' : 'حفظ كلمة المرور والدخول إلى النظام'}
            </button>
          </form>
        ) : (
          <form className="lock-form" onSubmit={handleUnlock}>
            <div className="form-group">
              <label className="form-label">أدخل كلمة مرور المدير</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showPwd ? 'text' : 'password'}
                  className="form-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoFocus
                  required
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => setShowPwd((v) => !v)}
                  style={{ position: 'absolute', left: 2, top: 2 }}
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && <div className="alert alert-danger">{error}</div>}

            <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%', padding: 11 }}>
              <Lock size={17} />
              {busy ? 'جارٍ التحقق...' : 'فتح النظام'}
            </button>
          </form>
        )}

        <div className="text-xs text-muted mt-3">
          تعمل البيانات محلياً داخل جهازك (<span className="ltr-num">IndexedDB</span>) دون إنترنت وبسرية تامة.
        </div>
      </div>
    </div>
  );
};
