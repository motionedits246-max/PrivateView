import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../dist/server/index.js';
import { keysFor, newFragment, seal, unseal } from '../src/crypto.js';
import { localDatabase } from './local-db.mjs';

const origin = 'https://veil.test';
const viewURL = `${origin}/view`;
const bytes = new TextEncoder().encode('test image content');

function harness() {
  const DB = localDatabase();
  return {
    DB,
    send(path, { owner, method = 'GET', id, body, expires = '3600', guard = '0', from = origin } = {}) {
      const headers = { origin: from };
      if (owner) Object.assign(headers, { 'oai-authenticated-user-id': owner, 'oai-authenticated-user-email': `${owner}@test.invalid` });
      if (id) headers['X-Veil-Id'] = id;
      if (body) Object.assign(headers, { 'X-Veil-Expires': expires, 'X-Veil-Protected': guard });
      return worker.fetch(new Request(`${origin}${path}`, { method, headers, body }), { DB });
    }
  };
}

test('viewer entry is generic and opens with no account', async () => {
  const { send } = harness();
  const response = await send('/view');
  assert.equal(response.url, '');
  assert.equal(new URL(`${viewURL}#${newFragment(false)}`).pathname, '/view');
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('cache-control').includes('no-store'));
  assert.match(await response.text(), /A private image on Veil/);
  assert.deepEqual(await (await send('/api/session')).json(), { signedIn: false });
});

test('encrypt, share, isolate owner records, and remove access and payload on deletion', async () => {
  const { DB, send } = harness();
  const { id, key } = await keysFor(newFragment(false), '');
  const body = await seal(bytes, key, id);
  assert.equal((await send('/api/links', { method: 'POST', id, body })).status, 401);
  assert.equal((await send('/api/links', { method: 'POST', id, body, owner: 'one', from: 'https://other.test' })).status, 403);
  assert.equal((await send('/api/links', { method: 'POST', id, body, owner: 'one' })).status, 201);
  assert.equal((await send('/api/links', { method: 'POST', id, body, owner: 'one' })).status, 200);
  assert.deepEqual(await (await send('/api/links', { owner: 'two' })).json(), { links: [] });
  assert.equal((await send('/api/links', { method: 'DELETE', id, owner: 'two' })).status, 404);
  const list = await (await send('/api/links', { owner: 'one' })).json();
  assert.equal(list.links.length, 1);
  assert.equal(list.links[0].payload, undefined);
  const response = await send('/api/image', { id });
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('cache-control').includes('no-store'));
  const encrypted = new Uint8Array(await response.arrayBuffer());
  assert.notDeepEqual(encrypted, bytes);
  assert.deepEqual(new Uint8Array(await unseal(encrypted, key, id)), bytes);
  assert.equal((await send('/api/image', { method: 'HEAD', id })).status, 204);
  assert.equal((await send('/api/links', { method: 'DELETE', id, owner: 'one' })).status, 204);
  assert.equal((await send('/api/image', { method: 'HEAD', id })).status, 404);
  assert.equal((await send('/api/image', { id })).status, 404);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) AS remaining FROM private_images').get().remaining, 0);
});

test('a wrong passphrase derives a different locator and expired images do not open', async () => {
  const { DB, send } = harness();
  const fragment = newFragment(true);
  const right = await keysFor(fragment, 'correct sample passphrase');
  const wrong = await keysFor(fragment, 'incorrect sample passphrase');
  assert.notEqual(right.id, wrong.id);
  const body = await seal(bytes, right.key, right.id);
  assert.equal((await send('/api/links', { method: 'POST', ...right, body, owner: 'one', guard: '1' })).status, 201);
  assert.equal((await send('/api/image', { id: wrong.id })).status, 404);
  await assert.rejects(unseal(body, wrong.key, right.id));
  DB.sqlite.prepare('UPDATE private_images SET expires_at = ? WHERE id = ?').run(Date.now() - 1, right.id);
  assert.equal((await send('/api/image', { id: right.id })).status, 404);
  assert.equal((await send('/api/image', { method: 'HEAD', id: right.id })).status, 404);
});

test('the server rejects unbounded uploads', async () => {
  const { send } = harness();
  const id = 'a'.repeat(64);
  const response = await send('/api/links', { method: 'POST', body: new Uint8Array(850_001), id, owner: 'one' });
  assert.equal(response.status, 413);
});
