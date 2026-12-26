import { db, logAuditEvent } from '../db/database';
import type { BackupRecord } from '../types';
import { decryptText, encryptText, generateId, sha256Hex, type EncryptedEnvelope } from './cryptoService';

const BACKUP_FORMAT = 'sajad-al-alam-backup-v1';

interface PlainBackupPayload {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  checksumSha256: string;
  data: Record<string, unknown[]>;
}

const BACKUP_TABLES = [
  'institutions',
  'departments',
  'employees',
  'salaryScales',
  'serviceEvents',
  'allowanceTransactions',
  'promotionTransactions',
  'promotionReviews',
  'adminOrders',
  'excelTemplates',
  'auditReports',
  'importBatches',
  'auditLogs',
  'rulesConfig',
  'preferences',
] as const;

export async function collectBackupData(): Promise<{ data: Record<string, unknown[]>; counts: Record<string, number> }> {
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const tableName of BACKUP_TABLES) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = await (db as any)[tableName].toArray();
    data[tableName] = rows;
    counts[tableName] = rows.length;
  }
  return { data, counts };
}

export async function buildBackupJson(): Promise<{ json: string; checksumSha256: string; counts: Record<string, number> }> {
  const { data, counts } = await collectBackupData();
  const dataStr = JSON.stringify(data);
  const checksumSha256 = await sha256Hex(dataStr);
  const payload: PlainBackupPayload = {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    checksumSha256,
    data,
  };
  return { json: JSON.stringify(payload, null, 2), checksumSha256, counts };
}

export async function exportBackupFile(encryptionPassword?: string): Promise<BackupRecord> {
  const { json, checksumSha256, counts } = await buildBackupJson();
  const encrypted = Boolean(encryptionPassword && encryptionPassword.trim().length > 0);
  const dateTag = new Date().toISOString().slice(0, 10);
  let outputText = json;
  let fileName = `sajad-al-alam-backup-${dateTag}.json`;

  if (encrypted && encryptionPassword) {
    const envelope = await encryptText(json, encryptionPassword);
    outputText = JSON.stringify(envelope, null, 2);
    fileName = `sajad-al-alam-backup-${dateTag}.encrypted.json`;
  }

  const blob = new Blob([outputText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);

  const record: BackupRecord = {
    id: generateId('bkp'),
    fileName,
    createdAt: new Date().toISOString(),
    encrypted,
    checksumSha256,
    recordCounts: counts,
    sizeBytes: blob.size,
    kind: 'manual',
  };
  await db.backupRecords.add(record);
  await logAuditEvent({
    action: 'backup_create',
    actionLabel: encrypted ? 'إنشاء نسخة احتياطية مشفرة' : 'إنشاء نسخة احتياطية يدوية',
    entityType: 'backup',
    entityId: record.id,
    entityLabel: fileName,
    newValue: { counts, encrypted, checksum: checksumSha256.slice(0, 16) },
  });
  return record;
}

export interface VerifiedBackupPreview {
  exportedAt: string;
  checksumSha256: string;
  integrityValid: boolean;
  recordCounts: Record<string, number>;
  payload: PlainBackupPayload;
}

export function isEncryptedBackupContent(text: string): boolean {
  try {
    const parsed = JSON.parse(text);
    return parsed?.format === 'sajad-al-alam-encrypted-backup-v1';
  } catch {
    return false;
  }
}

export async function verifyAndParseBackup(rawText: string, decryptionPassword?: string): Promise<VerifiedBackupPreview> {
  let plainJson = rawText;
  const parsedOuter = JSON.parse(rawText);
  if (parsedOuter?.format === 'sajad-al-alam-encrypted-backup-v1') {
    if (!decryptionPassword) {
      throw new Error('هذه النسخة مشفرة. يرجى إدخال كلمة مرور فك التشفير.');
    }
    plainJson = await decryptText(parsedOuter as EncryptedEnvelope, decryptionPassword);
  }

  const payload = JSON.parse(plainJson) as PlainBackupPayload;
  if (payload?.format !== BACKUP_FORMAT || typeof payload.data !== 'object' || !payload.data) {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو غير متوافق مع هذا النظام.');
  }

  const recomputed = await sha256Hex(JSON.stringify(payload.data));
  const integrityValid = recomputed === payload.checksumSha256;
  const recordCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(payload.data)) {
    recordCounts[k] = Array.isArray(v) ? v.length : 0;
  }

  return {
    exportedAt: payload.exportedAt,
    checksumSha256: payload.checksumSha256,
    integrityValid,
    recordCounts,
    payload,
  };
}

export async function restoreFromVerifiedBackup(preview: VerifiedBackupPreview, reason = 'استعادة نسخة احتياطية'): Promise<void> {
  if (!preview.integrityValid) {
    throw new Error('فشل التحقق من سلامة النسخة الاحتياطية (عدم تطابق البصمة الرقمية SHA-256).');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tables = BACKUP_TABLES.map((name) => (db as any)[name]);
  await db.transaction('rw', tables, async () => {
    for (const tableName of BACKUP_TABLES) {
      const rows = preview.payload.data[tableName];
      if (!Array.isArray(rows)) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const table = (db as any)[tableName];
      await table.clear();
      if (rows.length > 0) {
        await table.bulkPut(rows);
      }
    }
  });

  await logAuditEvent({
    action: 'backup_restore',
    actionLabel: 'استعادة نسخة احتياطية كاملة',
    entityType: 'backup',
    newValue: preview.recordCounts,
    reason,
  });
}

export async function saveAutoSnapshotIfDue(): Promise<boolean> {
  const prefs = await db.preferences.get('default');
  if (!prefs?.autoBackupEnabled) return false;
  const intervalMs = Math.max(1, prefs.autoBackupIntervalDays || 7) * 86_400_000;
  if (prefs.lastAutoBackupAt) {
    const elapsed = Date.now() - new Date(prefs.lastAutoBackupAt).getTime();
    if (elapsed < intervalMs) return false;
  }

  const { json, checksumSha256, counts } = await buildBackupJson();
  const snapId = generateId('snap');
  const now = new Date().toISOString();
  await db.autoSnapshots.add({
    id: snapId,
    createdAt: now,
    checksumSha256,
    payloadJson: json,
  });

  // Keep only latest 5 auto snapshots to preserve storage
  const allSnaps = await db.autoSnapshots.orderBy('createdAt').reverse().toArray();
  if (allSnaps.length > 5) {
    const toDelete = allSnaps.slice(5).map((s) => s.id);
    await db.autoSnapshots.bulkDelete(toDelete);
  }

  await db.backupRecords.add({
    id: generateId('bkp'),
    fileName: `لقطة-احتياطية-تلقائية-${now.slice(0, 10)}.json`,
    createdAt: now,
    encrypted: false,
    checksumSha256,
    recordCounts: counts,
    sizeBytes: new Blob([json]).size,
    kind: 'auto_snapshot',
  });

  await db.preferences.update('default', { lastAutoBackupAt: now });
  return true;
}
