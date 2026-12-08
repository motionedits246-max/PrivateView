import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localDatabase } from './local-db.mjs';
import { publicOrigins, railwayHandler } from './railway.mjs';
import { keysFor, newFragment, seal } from '../src/crypto.js';

const origin = 'https://veil.example';
const alias = 'https://veil-secondary.example';
const ownerKey = randomBytes(32).toString('base64url');

function makeClient(handler, destination = origin) {
  return (path, options) => handler(new Request(`${destination}${path}`, options));
}

function signIn(client, key, source = origin) {
  return client('/owner/sign-in', { method: 'POST', headers: { Origin: source }, body: new URLSearchParams({ key }) });
}

test('only the owner session can administer Railway links and logout invalidates it', async () => {
  const db = localDatabase();
  const send = makeClient(railwayHandler({ db, ownerKey }));
  assert.equal((await send('/healthz')).status, 200);
  assert.equal((await send('/view')).status, 200);
  assert.equal((await send('/api/links', { headers: { 'oai-authenticated-user-id': 'spoof', 'oai-authenticated-user-email': 'spoof@example.com' } })).status, 401);
  assert.deepEqual(await (await send('/api/session')).json(), { signedIn: false, signInPath: '/owner/sign-in', signOutPath: '/owner/sign-out' });
  assert.equal((await signIn(send, ownerKey, 'https://different.example')).status, 403);
  assert.equal((await signIn(send, 'incorrect')).status, 401);
  const signedIn = await signIn(send, ownerKey);
  assert.equal(signedIn.status, 303);
  const cookie = signedIn.headers.get('set-cookie');
  assert.match(cookie, /^__Host-veil_owner=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict;/);
  const headers = { Cookie: cookie.split(';')[0] };
  assert.equal((await (await send('/api/session', { headers })).json()).signedIn, true);
  assert.equal((await send('/api/links', { headers })).status, 200);
  assert.equal((await send('/owner/sign-out', { method: 'POST', headers: { ...headers, Origin: origin } })).status, 303);
  assert.equal((await send('/api/links', { headers })).status, 401);
  db.sqlite.close();
});

test('configured domains accept their own forms and preserve cross-origin protections', async () => {
  const configured = publicOrigins({ VEIL_PUBLIC_ORIGIN: origin, VEIL_PUBLIC_ORIGIN_ALIASES: ` ${alias}, ` });
  assert.equal(configured.get('veil.example'), origin);
  assert.equal(configured.get('veil-secondary.example'), alias);
  assert.equal(configured.has('different.example'), false);
  assert.throws(() => publicOrigins({ VEIL_PUBLIC_ORIGIN: 'http://different.example' }));

  const db = localDatabase();
  try {
    const send = makeClient(railwayHandler({ db, ownerKey }), alias);
    assert.equal((await send('/owner/sign-in')).headers.get('referrer-policy'), 'same-origin');
    assert.equal((await send('/owner/sign-out')).headers.get('referrer-policy'), 'same-origin');
    assert.equal((await send('/view')).headers.get('referrer-policy'), 'no-referrer');
    assert.equal((await signIn(send, ownerKey, 'null')).status, 403);
    assert.equal((await signIn(send, ownerKey, origin)).status, 403);
    const signedIn = await signIn(send, ownerKey, alias);
    assert.equal(signedIn.status, 303);
    const cookie = signedIn.headers.get('set-cookie').split(';')[0];
    assert.equal((await send('/api/links', { method: 'POST', headers: { Cookie: cookie, Origin: origin } })).status, 403);
    assert.equal((await send('/api/links', { method: 'POST', headers: { Cookie: cookie, Origin: alias } })).status, 400);
  } finally {
    db.sqlite.close();
  }
});

test('Railway links and owner sessions survive a restart of the service', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'veil-railway-test-'));
  const filename = join(folder, 'veil.sqlite');
  let db = localDatabase(filename);
  try {
    let send = makeClient(railwayHandler({ db, ownerKey }));
    const response = await signIn(send, ownerKey);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const { id, key } = await keysFor(newFragment(false), '');
    const body = await seal(new TextEncoder().encode('sample payload'), key, id);
    const headers = { 'X-Veil-Id': id };
    const create = await send('/api/links', { method: 'POST', body, headers: { ...headers, Cookie: cookie, Origin: origin, 'X-Veil-Expires': '3600', 'X-Veil-Protected': '0' } });
    assert.equal(create.status, 201);
    db.sqlite.close();
    db = localDatabase(filename);
    send = makeClient(railwayHandler({ db, ownerKey }));
    assert.equal((await send('/api/image', { headers })).status, 200);
    assert.equal((await send('/api/links', { method: 'DELETE', headers: { ...headers, Cookie: cookie, Origin: origin } })).status, 204);
    assert.equal((await send('/api/image', { headers })).status, 404);
  } finally {
    db.sqlite.close();
    await rm(folder, { recursive: true, force: true });
  }
});
