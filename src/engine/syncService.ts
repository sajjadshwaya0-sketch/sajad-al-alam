import { db, logAuditEvent } from '../db/database';
import type { SyncConflict } from '../types';
import { generateId } from './cryptoService';

const SYNC_TABLES = [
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
] as const;

export interface SyncRunResult {
  success: boolean;
  message: string;
  pushed: number;
  pulled: number;
  conflicts: SyncConflict[];
}

/**
 * Optional Local-First Sync Service.
 * - Never sends sensitive HR data unless the user explicitly enables sync and supplies an endpoint & session token.
 * - Never hardcodes credentials/tokens in frontend code. Token is entered per session (kept in sessionStorage only).
 */
export function getSessionSyncToken(): string {
  try {
    return sessionStorage.getItem('sajad_sync_token') ?? '';
  } catch {
    return '';
  }
}

export function setSessionSyncToken(token: string): void {
  try {
    if (token) sessionStorage.setItem('sajad_sync_token', token);
    else sessionStorage.removeItem('sajad_sync_token');
  } catch {
    // ignore storage errors
  }
}

export async function runManualSync(): Promise<SyncRunResult> {
  const cfg = await db.syncConfig.get('default');
  if (!cfg || !cfg.enabled || !cfg.endpointUrl.trim()) {
    return { success: false, message: 'المزامنة غير مفعّلة أو عنوان الخادم غير محدد.', pushed: 0, pulled: 0, conflicts: [] };
  }
  if (!navigator.onLine) {
    await db.syncConfig.update('default', {
      lastSyncStatus: 'offline',
      lastSyncMessage: 'لا يوجد اتصال بالإنترنت — البيانات محفوظة محلياً وسيتم إعادة المحاولة عند توفر الاتصال.',
    });
    return { success: false, message: 'الجهاز غير متصل بالإنترنت.', pushed: 0, pulled: 0, conflicts: [] };
  }

  await db.syncConfig.update('default', { lastSyncStatus: 'syncing', lastSyncMessage: 'جارٍ المزامنة...' });

  const endpoint = cfg.endpointUrl.replace(/\/+$/, '');
  const token = getSessionSyncToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    // Pull remote state
    const pullRes = await fetch(`${endpoint}/api/sync/pull?since=${encodeURIComponent(cfg.lastSyncAt ?? '')}`, {
      method: 'GET',
      headers,
    });
    if (!pullRes.ok) {
      throw new Error(`فشل الاتصال بخادم المزامنة (HTTP ${pullRes.status}).`);
    }
    const remotePayload = (await pullRes.json()) as {
      tables: Record<string, Array<{ id: string; updatedAt?: string; revision?: number }>>;
    };

    let pulled = 0;
    let pushed = 0;
    const conflicts: SyncConflict[] = [];
    const pushPayload: Record<string, Array<Record<string, unknown>>> = {};

    for (const tableName of SYNC_TABLES) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const table = (db as any)[tableName];
      const localRows = (await table.toArray()) as Array<Record<string, unknown>>;
      const remoteRows = (remotePayload.tables?.[tableName] ?? []) as Array<Record<string, unknown>>;

      const localMap = new Map(localRows.map((r) => [String(r.id), r]));
      const remoteMap = new Map(remoteRows.map((r) => [String(r.id), r]));
      pushPayload[tableName] = [];

      // Compare remote vs local
      for (const [id, remoteRec] of remoteMap) {
        const localRec = localMap.get(id);
        if (!localRec) {
          await table.put(remoteRec);
          pulled++;
        } else {
          const lRev = Number(localRec.revision ?? 1);
          const rRev = Number(remoteRec.revision ?? 1);
          const lUp = String(localRec.updatedAt ?? '');
          const rUp = String(remoteRec.updatedAt ?? '');
          if (JSON.stringify(localRec) === JSON.stringify(remoteRec)) continue;

          if (rRev > lRev && (!cfg.lastSyncAt || lUp <= cfg.lastSyncAt)) {
            await table.put(remoteRec);
            pulled++;
          } else if (lRev > rRev && (!cfg.lastSyncAt || rUp <= cfg.lastSyncAt)) {
            pushPayload[tableName].push(localRec);
            pushed++;
          } else if (lUp !== rUp) {
            conflicts.push({
              id: generateId('cnf'),
              table: tableName,
              recordId: id,
              localRevision: lRev,
              remoteRevision: rRev,
              localUpdatedAt: lUp,
              remoteUpdatedAt: rUp,
              localRecord: localRec,
              remoteRecord: remoteRec,
              summary: `${tableName} — ${String(localRec.fullName ?? localRec.name ?? localRec.orderNumber ?? id)}`,
            });
          }
        }
      }

      // Push local-only records
      for (const [id, localRec] of localMap) {
        if (!remoteMap.has(id)) {
          pushPayload[tableName].push(localRec);
          pushed++;
        }
      }
    }

    if (pushed > 0) {
      const pushRes = await fetch(`${endpoint}/api/sync/push`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: cfg.deviceId,
          deviceLabel: cfg.deviceLabel,
          tables: pushPayload,
        }),
      });
      if (!pushRes.ok) {
        throw new Error(`فشل رفع التغييرات إلى الخادم (HTTP ${pushRes.status}).`);
      }
    }

    const now = new Date().toISOString();
    await db.syncConfig.update('default', {
      lastSyncAt: now,
      lastSyncStatus: conflicts.length > 0 ? 'error' : 'success',
      lastSyncMessage:
        conflicts.length > 0
          ? `تمت المزامنة مع وجود ${conflicts.length} تعارض بحاجة إلى قرار يدوي.`
          : `نجحت المزامنة (رفع ${pushed} / سحب ${pulled}).`,
      pendingConflicts: conflicts,
    });

    await logAuditEvent({
      action: 'sync_event',
      actionLabel: 'تنفيذ مزامنة بيانات',
      entityType: 'sync',
      newValue: { pushed, pulled, conflicts: conflicts.length },
    });

    return {
      success: conflicts.length === 0,
      message:
        conflicts.length > 0
          ? `تم رصد ${conflicts.length} تعارض بيانات — يرجى الاختيار بين النسخة المحلية أو السحابية.`
          : `اكتملت المزامنة بنجاح (رفع: ${pushed}، سحب: ${pulled}).`,
      pushed,
      pulled,
      conflicts,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذّر الاتصال بخادم المزامنة.';
    await db.syncConfig.update('default', {
      lastSyncStatus: 'error',
      lastSyncMessage: msg,
    });
    return { success: false, message: msg, pushed: 0, pulled: 0, conflicts: [] };
  }
}

export async function resolveSyncConflict(conflictId: string, keep: 'local' | 'remote'): Promise<void> {
  const cfg = await db.syncConfig.get('default');
  if (!cfg) return;
  const conflict = cfg.pendingConflicts.find((c) => c.id === conflictId);
  if (!conflict) return;

  if (keep === 'remote') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (db as any)[conflict.table].put(conflict.remoteRecord);
  }
  const remaining = cfg.pendingConflicts.filter((c) => c.id !== conflictId);
  await db.syncConfig.update('default', {
    pendingConflicts: remaining,
    lastSyncStatus: remaining.length === 0 ? 'success' : 'error',
    lastSyncMessage: remaining.length === 0 ? 'تم حل جميع التعارضات.' : `متبقٍ ${remaining.length} تعارض.`,
  });
}
