const encoder = new TextEncoder();
const format = /^([vp])\.([a-f0-9]{64})$/;
const context = encoder.encode('Veil private image v1');

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(text) {
  return Uint8Array.from(text.match(/../g), (pair) => Number.parseInt(pair, 16));
}

function deriveBits(key, salt, info, length) {
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(info) }, key, length);
}

export function newFragment(hasPassphrase) {
  return `${hasPassphrase ? 'p' : 'v'}.${toHex(crypto.getRandomValues(new Uint8Array(32)))}`;
}

export function readFragment(fragment) {
  const match = format.exec(fragment);
  return match && { protected: match[1] === 'p', seed: fromHex(match[2]) };
}

export async function keysFor(fragment, passphrase) {
  const link = readFragment(fragment);
  if (!link) throw new Error('This private link is incomplete.');
  let combined = link.seed;
  if (link.protected) {
    const password = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
    const stretched = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: link.seed, iterations: 600000 }, password, 256);
    combined = new Uint8Array(64);
    combined.set(link.seed);
    combined.set(new Uint8Array(stretched), 32);
  }
  const root = await crypto.subtle.importKey('raw', combined, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const [id, key] = await Promise.all([
    deriveBits(root, context, 'access ID', 256),
    crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: context, info: encoder.encode('image key') }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  ]);
  return { id: toHex(new Uint8Array(id)), key };
}

export async function seal(bytes, key, id) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(id) }, key, bytes);
  const packed = new Uint8Array(iv.length + data.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(data), iv.length);
  return packed;
}

export function unseal(packed, key, id) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12), additionalData: encoder.encode(id) }, key, packed.slice(12));
}
