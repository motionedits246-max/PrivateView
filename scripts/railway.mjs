import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import worker from '../dist/server/index.js';
import { localDatabase } from './local-db.mjs';

const authPaths = { signInPath: '/owner/sign-in', signOutPath: '/owner/sign-out' };
const cookieName = '__Host-veil_owner';
const cookieAttributes = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const sessionSeconds = 7 * 24 * 60 * 60;
const ownerPage = readFileSync(new URL('../src/owner.html', import.meta.url), 'utf8');
const digest = (value) => createHash('sha256').update(value).digest();

function page(title, description, form, status = 200) {
  return new Response(ownerPage.replace('{{title}}', title).replace('{{heading}}', title)
    .replace('{{description}}', description).replace('{{form}}', form), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; script-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow, noarchive'
    }
  });
}

function signIn(message = '', status = 200) {
  return page('Owner sign-in', 'Use the owner key from your Railway service variables.', `
    <form method="post" action="${authPaths.signInPath}">
      <label for="owner-key">Owner key</label><input id="owner-key" name="key" type="password" required maxlength="160" autocomplete="current-password">
      ${message ? `<p class="notice error" role="alert">${message}</p>` : ''}
      <button class="button primary" type="submit">Sign in</button>
    </form>`, status);
}

function signOut() {
  return page('Sign out of Veil?', 'You can sign in again with your owner key.', `
    <form method="post" action="${authPaths.signOutPath}"><button class="button primary" type="submit">Sign out</button></form>`);
}

function redirect(cookie) {
  return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
}

function text(body, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function suppliedKey(request) {
  const limit = 1024;
  if (Number(request.headers.get('content-length')) > limit || !request.body ||
      request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return '';
    }
    chunks.push(value);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('key') || '';
}

export function railwayHandler({ db, ownerKey }) {
  const { sqlite } = db;
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS owner_sessions (
      digest TEXT PRIMARY KEY NOT NULL,
      expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS owner_sessions_expiry ON owner_sessions (expires);
  `);
  const ownerDigest = digest(ownerKey);
  const sessionHash = (token) => createHmac('sha256', ownerKey).update('Veil session\0').update(token).digest('hex');
  const findSession = sqlite.prepare('SELECT 1 FROM owner_sessions WHERE digest = ? AND expires > ?');
  const saveSession = sqlite.prepare('INSERT INTO owner_sessions (digest, expires) VALUES (?, ?)');
  const removeSession = sqlite.prepare('DELETE FROM owner_sessions WHERE digest = ?');
  const prune = sqlite.prepare('DELETE FROM owner_sessions WHERE expires <= ?');
  const health = sqlite.prepare('SELECT id FROM private_images LIMIT 1');

  return async function handle(request) {
    const { origin, pathname } = new URL(request.url);
    const method = request.method;
    if (pathname === '/healthz' && method === 'GET') {
      health.get();
      return text('ok');
    }
    const token = request.headers.get('cookie')?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const hash = token && /^[A-Za-z0-9_-]{43}$/.test(token) ? sessionHash(token) : undefined;
    if (pathname === authPaths.signInPath || pathname === authPaths.signOutPath) {
      if (method === 'GET') return pathname === authPaths.signInPath ? signIn() : signOut();
      if (method !== 'POST') return text('Method not allowed', 405);
      if (request.headers.get('origin') !== origin) {
        return page('Open Veil again', 'The form couldn’t verify its origin. Open Veil in this tab and try again.',
          '<a class="button primary" href="/">Back to Veil</a>', 403);
      }
      if (pathname === authPaths.signOutPath) {
        if (hash) removeSession.run(hash);
        return redirect(`${cookieName}=; ${cookieAttributes}; Max-Age=0`);
      }
      const key = await suppliedKey(request);
      if (!timingSafeEqual(ownerDigest, digest(key))) return signIn('The owner key did not match.', 401);
      const now = Date.now();
      const fresh = randomBytes(32).toString('base64url');
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        prune.run(now);
        if (hash) removeSession.run(hash);
        saveSession.run(sessionHash(fresh), now + sessionSeconds * 1000);
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      return redirect(`${cookieName}=${fresh}; ${cookieAttributes}; Max-Age=${sessionSeconds}`);
    }
    // Railway is a public origin. Generate the existing worker identity only from a verified cookie.
    request.headers.delete('oai-authenticated-user-id');
    request.headers.delete('oai-authenticated-user-email');
    if (hash && findSession.get(hash, Date.now())) {
      request.headers.set('oai-authenticated-user-id', 'railway-owner');
      request.headers.set('oai-authenticated-user-email', 'owner@veil.invalid');
    }
    return worker.fetch(request, { DB: db, ownerAuthPaths: authPaths });
  };
}

export function publicOrigins(env) {
  const primary = env.VEIL_PUBLIC_ORIGIN || (env.RAILWAY_PUBLIC_DOMAIN && `https://${env.RAILWAY_PUBLIC_DOMAIN}`);
  if (!primary) throw new Error('Set VEIL_PUBLIC_ORIGIN or configure a Railway public domain');
  const aliases = (env.VEIL_PUBLIC_ORIGIN_ALIASES || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  return new Map([primary, ...aliases].map((origin) => {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Each public origin must be an HTTPS origin');
    }
    return [url.host, url.origin];
  }));
}

function serve(env) {
  process.umask(0o077);
  const origins = publicOrigins(env);
  const ownerKey = env.VEIL_OWNER_KEY;
  if (!ownerKey || ownerKey.length < 32 || ownerKey.length > 160) throw new Error('Set VEIL_OWNER_KEY to a high-entropy owner key of 32 to 160 characters');
  const directory = env.RAILWAY_VOLUME_MOUNT_PATH || env.VEIL_DB_DIRECTORY;
  if (!directory || !statSync(directory).isDirectory()) throw new Error('Mount a persistent volume for the Veil database');
  const db = localDatabase(join(directory, 'veil.sqlite'));
  db.sqlite.exec('PRAGMA secure_delete = ON');
  const handle = railwayHandler({ db, ownerKey });
  const server = createServer({ requestTimeout: 25_000 }, async (incoming, outgoing) => {
    outgoing.setHeader('Strict-Transport-Security', 'max-age=31536000');
    outgoing.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (!incoming.url?.startsWith('/') || incoming.url.startsWith('//') || incoming.url.includes('\\')) {
        outgoing.writeHead(400).end('Invalid request path');
        return;
      }
      const method = incoming.method;
      const host = incoming.headers.host?.toLowerCase();
      const healthCheck = host === 'healthcheck.railway.app' && method === 'GET' && incoming.url === '/healthz';
      const origin = healthCheck ? 'https://healthcheck.railway.app' : origins.get(host);
      if (!origin) {
        outgoing.writeHead(421, { 'Cache-Control': 'no-store' }).end('This host is not configured for Veil');
        return;
      }
      const url = new URL(incoming.url, origin);
      if (url.origin !== origin) {
        outgoing.writeHead(400).end('Invalid request path');
        return;
      }
      const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming);
      const request = new Request(url, { method, headers: incoming.headers, body, duplex: 'half' });
      const response = await handle(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (!response.body) { outgoing.end(); return; }
      const stream = Readable.fromWeb(response.body);
      outgoing.on('close', () => stream.destroy());
      stream.on('error', () => outgoing.destroy());
      stream.pipe(outgoing);
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(500, { 'Cache-Control': 'no-store' }).end('Veil could not complete the request');
      else outgoing.destroy();
    }
  });
  const port = Number(env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => console.log(`Veil listening on port ${port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve(process.env);
