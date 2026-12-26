/**
 * Optional Self-Hosted Sync Server for علاوات وترفيعات قطاع الاعلام (sajad al-alam)
 * Run with: SYNC_TOKEN="your-strong-secret-token" PORT=4100 node server/index.mjs
 *
 * Security notes:
 * - No hardcoded credentials. Set SYNC_TOKEN in environment variables.
 * - Behind HTTPS in production to encrypt data in transit.
 * - Persists records locally to ./sync-store.json.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT || 4100);
const SYNC_TOKEN = process.env.SYNC_TOKEN || '';
const STORE_PATH = path.resolve(process.env.SYNC_STORE_PATH || './server/sync-store.json');

const ALLOWED_TABLES = new Set([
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
]);

function readStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    }
  } catch (err) {
    console.error('Failed to read store:', err);
  }
  return { tables: {}, updatedAt: null };
}

function writeStore(data) {
  const dir = path.dirname(STORE_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(JSON.stringify(body));
}

function authorize(req) {
  if (!SYNC_TOKEN) return true; // Local LAN mode if explicitly unset
  const auth = req.headers.authorization || '';
  return auth === `Bearer ${SYNC_TOKEN}`;
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'sajad-al-alam-sync', timestamp: new Date().toISOString() });
    return;
  }

  if (!authorize(req)) {
    sendJson(res, 401, { error: 'Unauthorized: invalid or missing sync token' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/sync/pull') {
    const store = readStore();
    sendJson(res, 200, store);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/sync/push') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 50 * 1024 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw || '{}');
        const incoming = body.tables || {};
        const store = readStore();
        let merged = 0;

        for (const [tableName, records] of Object.entries(incoming)) {
          if (!ALLOWED_TABLES.has(tableName) || !Array.isArray(records)) continue;
          const existing = Array.isArray(store.tables[tableName]) ? store.tables[tableName] : [];
          const byId = new Map(existing.map((r) => [String(r.id), r]));
          for (const rec of records) {
            if (!rec || !rec.id) continue;
            byId.set(String(rec.id), rec);
            merged++;
          }
          store.tables[tableName] = Array.from(byId.values());
        }

        store.updatedAt = new Date().toISOString();
        writeStore(store);
        sendJson(res, 200, { ok: true, merged, updatedAt: store.updatedAt });
      } catch (err) {
        sendJson(res, 400, { error: 'Invalid JSON payload', detail: String(err) });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`sajad al-alam optional sync server running on http://localhost:${PORT}`);
  if (!SYNC_TOKEN) {
    console.warn('WARNING: SYNC_TOKEN is not set. Set SYNC_TOKEN before exposing this server beyond localhost.');
  }
});
