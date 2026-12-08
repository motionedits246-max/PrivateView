import { keysFor, readFragment, unseal } from '/crypto.js';

const $ = (id) => document.getElementById(id);
const fragment = location.hash.slice(1);
const link = readFragment(fragment);
const form = $('view-form');
const canvas = $('view-canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const showButton = $('open-image');
let active;

function locked(title, message, retry = false) {
  const previous = active;
  active = undefined;
  if (previous) {
    clearInterval(previous.poll);
    clearTimeout(previous.expiryTimer);
    previous.photo.close();
  }
  hideImage();
  $('viewer-frame').hidden = true;
  $('view-card').hidden = false;
  $('view-title').textContent = title;
  $('view-description').textContent = message;
  form.hidden = !retry;
  $('view-title').focus();
}

function hideImage() {
  canvas.hidden = true;
  canvas.width = canvas.height = 1;
  $('viewer-paused').hidden = false;
}

function paint(photo) {
  canvas.width = photo.width;
  canvas.height = photo.height;
  ctx.drawImage(photo, 0, 0);
  canvas.hidden = false;
  $('viewer-paused').hidden = true;
}

function expired() {
  locked('Link unavailable', 'This image has expired or its owner revoked access.');
}

async function verify() {
  const state = active;
  if (!state || state.checking) return;
  state.checking = true;
  try {
    const response = await fetch('/api/image', { method: 'HEAD', cache: 'no-store', headers: { 'X-Veil-Id': state.id }, signal: AbortSignal.timeout(4000) });
    if (active !== state) return;
    if (response.status === 404) { expired(); return; }
    if (!response.ok) throw new Error('Access check failed');
    if (!document.hidden && canvas.hidden) paint(state.photo);
  } catch {
    if (active !== state) return;
    hideImage();
    $('viewer-paused').textContent = 'Checking access. The image will reappear when Veil reconnects.';
  } finally { state.checking = false; }
}

if (link) {
  form.hidden = false;
  $('viewer-pass-row').hidden = !link.protected;
  $('viewer-pass').required = link.protected;
  if (link.protected) $('view-description').textContent = 'Enter the passphrase the sender shared with you.';
} else {
  $('view-title').textContent = 'Private link required';
  $('view-description').textContent = 'Ask the sender for the full Veil link.';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (showButton.disabled) return;
  showButton.disabled = true;
  showButton.lastElementChild.textContent = 'Opening image…';
  $('view-error').hidden = true;
  try {
    const { id, key } = await keysFor(fragment, $('viewer-pass').value);
    const reply = await fetch('/api/image', { cache: 'no-store', headers: { 'X-Veil-Id': id }, signal: AbortSignal.timeout(10000) });
    if (reply.status === 404) {
      if (!link.protected) expired();
      else {
        $('view-error').textContent = 'The passphrase is incorrect or the link is no longer active.';
        $('view-error').hidden = false;
      }
      return;
    }
    if (!reply.ok) throw new Error('Could not reach the vault');
    const bytes = await unseal(new Uint8Array(await reply.arrayBuffer()), key, id);
    const photo = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const expiresAt = Number(reply.headers.get('X-Veil-Expires-At'));
    const serverTime = Date.parse(reply.headers.get('Date') || '');
    const remaining = expiresAt - (Number.isNaN(serverTime) ? Date.now() : serverTime);
    if (remaining <= 0) { photo.close(); expired(); return; }
    active = { photo, id, poll: setInterval(verify, 3000), expiryTimer: remaining < 2_147_483_647 ? setTimeout(expired, remaining) : undefined };
    $('viewer-expires').textContent = `Expires ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(expiresAt)}`;
    $('viewer-paused').textContent = 'Checking access…';
    $('view-card').hidden = true;
    $('viewer-frame').hidden = false;
    $('viewer-pass').value = '';
    // Revalidate after decrypting in case the owner revoked during transfer.
    hideImage();
    await verify();
  } catch {
    $('view-error').textContent = 'The image could not be opened. Check your connection and try again.';
    $('view-error').hidden = false;
  } finally {
    showButton.lastElementChild.textContent = 'Open image';
    showButton.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (!active) return;
  if (document.hidden) {
    $('viewer-paused').textContent = 'Checking access…';
    hideImage();
  } else verify();
});
window.addEventListener('offline', () => {
  if (!active) return;
  hideImage();
  $('viewer-paused').textContent = 'Reconnect to continue viewing.';
});
window.addEventListener('online', verify);
window.addEventListener('pagehide', () => {
  if (active) locked('A private image', 'Open the image to see if it’s still available.', true);
});
for (const event of ['contextmenu', 'dragstart']) $('image-wall').addEventListener(event, (e) => e.preventDefault());
