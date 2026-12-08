const accessCode = /^[a-f0-9]{64}$/;
const maxPayload = 850_000;
const maxLinks = 40;
const expiryOptions = new Set([3600, 86400, 604800, 2592000]);
const security = {
  'Cache-Control': 'no-store, max-age=0',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=()'
};

function respond(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { ...security, ...headers } });
}

function json(value, status = 200) {
  return respond(JSON.stringify(value), status, { 'Content-Type': 'application/json; charset=utf-8' });
}

async function boundedBody(request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxPayload) return null;
  const reader = request.body.getReader();
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxPayload) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length < 29) return null;
  const payload = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    payload.set(part, offset);
    offset += part.byteLength;
  }
  return payload.buffer;
}

async function create(request, db, owner) {
  const id = request.headers.get('x-veil-id') || '';
  const expiry = Number(request.headers.get('x-veil-expires'));
  const protection = request.headers.get('x-veil-protected');
  if (!accessCode.test(id) || !expiryOptions.has(expiry) || !['0', '1'].includes(protection)) {
    return json({ error: 'One or more link settings are invalid.' }, 400);
  }
  const payload = await boundedBody(request);
  if (!payload) return json({ error: 'The encrypted image exceeds the upload limit or is empty.' }, 413);
  const createdAt = Date.now();
  const expiresAt = createdAt + expiry * 1000;
  const guarded = Number(protection);
  // The quota and insert share a transaction boundary in one statement.
  const { meta } = await db.prepare(`
    INSERT OR IGNORE INTO private_images (id, owner, created_at, expires_at, protected, payload)
    SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM private_images WHERE owner = ?) < ?
  `).bind(id, owner, createdAt, expiresAt, guarded, payload, owner, maxLinks).run();
  if (!meta.changes) {
    const previous = await db.prepare('SELECT created_at, expires_at, protected FROM private_images WHERE id = ? AND owner = ?')
      .bind(id, owner).first();
    if (previous) return json({ id, ...previous }, 200);
    return json({ error: 'Your vault is full. Delete a link before creating another.' }, 409);
  }
  return json({ id, created_at: createdAt, expires_at: expiresAt, protected: guarded }, 201);
}

async function retrieve(request, db) {
  const id = request.headers.get('x-veil-id') || '';
  if (!accessCode.test(id)) return json({ error: 'This link is unavailable.' }, 404);
  const now = Date.now();
  if (request.method === 'HEAD') {
    const active = await db.prepare('SELECT 1 FROM private_images WHERE id = ? AND expires_at > ?').bind(id, now).first();
    return respond(null, active ? 204 : 404);
  }
  const row = await db.prepare('SELECT payload, expires_at FROM private_images WHERE id = ? AND expires_at > ?')
    .bind(id, now).first();
  if (!row) return json({ error: 'This link is unavailable.' }, 404);
  return respond(Uint8Array.from(row.payload), 200, {
    'Content-Type': 'application/octet-stream',
    'X-Veil-Expires-At': String(row.expires_at)
  });
}

async function api(request, env, url) {
  const method = request.method;
  const owner = request.headers.get('oai-authenticated-user-email') && request.headers.get('oai-authenticated-user-id');
  if (url.pathname === '/api/session' && method === 'GET') return json({ signedIn: Boolean(owner), ...env.ownerAuthPaths });
  if (method !== 'GET' && method !== 'HEAD' && request.headers.get('origin') !== url.origin) {
    return json({ error: 'This action must be taken from the Veil site.' }, 403);
  }
  if (url.pathname === '/api/image' && (method === 'GET' || method === 'HEAD')) return retrieve(request, env.DB);
  if (!owner) return json({ error: 'Sign in to manage your private links.' }, 401);
  if (url.pathname === '/api/links' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, created_at, expires_at, protected FROM private_images WHERE owner = ? ORDER BY created_at DESC')
      .bind(owner).all();
    return json({ links: results });
  }
  if (url.pathname === '/api/links' && method === 'POST') return create(request, env.DB, owner);
  if (url.pathname === '/api/links' && method === 'DELETE') {
    const id = request.headers.get('x-veil-id') || '';
    if (!accessCode.test(id)) return json({ error: 'This link is unavailable.' }, 404);
    const { meta } = await env.DB.prepare('DELETE FROM private_images WHERE id = ? AND owner = ?').bind(id, owner).run();
    return meta.changes ? respond(null, 204) : json({ error: 'This link is unavailable.' }, 404);
  }
  return json({ error: 'Page not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      if (request.method === 'GET' || request.method === 'HEAD') {
        const asset = embeddedAssets[url.pathname];
        if (asset) {
          const body = request.method === 'HEAD' ? null : asset.base64 ? Uint8Array.from(atob(asset.body), (byte) => byte.charCodeAt(0)) : asset.body;
          return respond(body, 200, { 'Content-Type': asset.type });
        }
      }
      return respond('Page not found', 404, { 'Content-Type': 'text/plain; charset=utf-8' });
    } catch (error) {
      // Keep link capabilities and image data out of application logs.
      console.error('Veil request failed', error.name);
      return json({ error: 'Veil is temporarily unavailable. Please try again.' }, 503);
    }
  }
};
