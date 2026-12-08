import { keysFor, newFragment, seal } from '/crypto.js';

const $ = (id) => document.getElementById(id);
const fileInput = $('file');
const form = $('share-form');
const storeKey = 'veil-link-fragments-v1';
const maxInput = 15 * 1024 * 1024;
const accepted = new Set(['image/jpeg', 'image/png', 'image/webp']);
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
let source;
let sourceUrl;
let signedIn;
let links = [];
let lastId;
let deletion;
let pending;

function note(element, message = '') {
  element.textContent = message;
  element.hidden = !message;
}

function loadSecrets() {
  try { return JSON.parse(localStorage.getItem(storeKey)) || {}; }
  catch { return {}; }
}

const secrets = loadSecrets();
function saveSecrets() {
  try { localStorage.setItem(storeKey, JSON.stringify(secrets)); }
  catch { /* The link remains available in the current tab. */ }
}

function shareURL(fragment) {
  return `${location.origin}/view#${fragment}`;
}

async function request(path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.error || 'Veil could not complete the request. Try again.');
  }
  return response;
}

function selectFile(file) {
  note($('create-error'));
  if (!file) return;
  if (!accepted.has(file.type) || file.size > maxInput || !file.size) {
    note($('create-error'), 'Choose a JPG, PNG or WebP image under 15 MB.');
    if (!source) fileInput.value = '';
    return;
  }
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  pending = undefined;
  source = file;
  sourceUrl = URL.createObjectURL(file);
  $('source-preview').src = sourceUrl;
  $('file-name').textContent = file.name;
  $('empty-file').hidden = true;
  $('selected-file').hidden = false;
  $('result').hidden = true;
}

fileInput.addEventListener('change', () => selectFile(fileInput.files[0]));
const drop = $('drop-zone');
for (const event of ['dragenter', 'dragover']) drop.addEventListener(event, (e) => {
  e.preventDefault();
  if (!$('create-button').disabled) drop.classList.add('dragging');
});
for (const event of ['dragleave', 'drop']) drop.addEventListener(event, (e) => {
  e.preventDefault();
  drop.classList.remove('dragging');
});
drop.addEventListener('drop', (e) => {
  if ($('create-button').disabled || !e.dataTransfer.files.length) return;
  selectFile(e.dataTransfer.files[0]);
});

$('lock-extra').addEventListener('change', (event) => {
  $('pass-row').hidden = !event.target.checked;
  $('passphrase').required = event.target.checked;
});
form.addEventListener('input', () => { pending = undefined; });

function watermark(ctx, width, height, label, code) {
  const fontSize = Math.max(10, Math.min(26, Math.round(Math.min(width, height) * 0.042)));
  const caption = `${label || 'PRIVATE COPY'}  ·  ${code}`;
  ctx.font = `700 ${fontSize}px system-ui`;
  ctx.lineWidth = Math.max(1, fontSize / 11);
  ctx.lineJoin = 'round';
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-Math.PI / 6);
  const range = Math.hypot(width, height);
  const spacing = Math.max(fontSize * 14, ctx.measureText(caption).width + fontSize * 3.5);
  const lineHeight = Math.max(fontSize * 4, Math.min(width, height) * 0.24);
  ctx.textAlign = 'center';
  ctx.strokeStyle = 'rgba(0,0,0,.62)';
  ctx.fillStyle = 'rgba(255,255,255,.52)';
  for (let row = -Math.ceil(range / lineHeight); row <= Math.ceil(range / lineHeight); row++) {
    for (let x = -range; x < range + spacing; x += spacing) {
      const shiftedX = x + (row % 2 ? spacing / 2 : 0);
      const alignedX = shiftedX + (range % spacing);
      ctx.strokeText(caption, alignedX, row * lineHeight);
      ctx.fillText(caption, alignedX, row * lineHeight);
    }
  }
}

async function makeCopy(file, label, code) {
  let photo;
  try { photo = await createImageBitmap(file); }
  catch { throw new Error('This image could not be opened. Try exporting it again as a JPG, PNG or WebP.'); }
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    for (const maxSide of [1560, 1200, 900, 650]) {
      const scale = Math.min(1, maxSide / Math.max(photo.width, photo.height));
      canvas.width = Math.max(1, Math.round(photo.width * scale));
      canvas.height = Math.max(1, Math.round(photo.height * scale));
      ctx.fillStyle = '#171815';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
      watermark(ctx, canvas.width, canvas.height, label, code);
      const jpg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .87));
      if (jpg && jpg.size < 849_970) return jpg.arrayBuffer();
    }
  } finally { photo.close(); }
  throw new Error('The image is too detailed to upload. Try a smaller image.');
}

form.noValidate = true;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (signedIn === false) {
    window.top.location.href = $('account').href;
    return;
  }
  if (signedIn !== true || $('create-button').disabled) return;
  if (!source) {
    note($('create-error'), 'Choose an image first.');
    fileInput.focus();
    return;
  }
  if ($('lock-extra').checked && $('passphrase').value.length < 10) {
    note($('create-error'), 'Use a passphrase with at least 10 characters.');
    $('passphrase').focus();
    return;
  }
  note($('create-error'));
  const inputs = form.querySelectorAll('input, select, button');
  inputs.forEach((input) => { input.disabled = true; });
  $('create-label').textContent = 'Encrypting image…';
  try {
    if (!pending) {
      const locked = $('lock-extra').checked;
      const fragment = newFragment(locked);
      const { id, key } = await keysFor(fragment, $('passphrase').value);
      const copy = await makeCopy(source, $('mark').value.trim(), id.slice(0, 7).toUpperCase());
      pending = { id, fragment, payload: await seal(copy, key, id), locked, expiry: $('expiry').value };
    }
    const { id, fragment, payload, locked, expiry } = pending;
    $('create-label').textContent = 'Creating private link…';
    const response = await request('/api/links', { method: 'POST', body: payload, headers: {
      'Content-Type': 'application/octet-stream', 'X-Veil-Id': id, 'X-Veil-Expires': expiry, 'X-Veil-Protected': Number(locked)
    } });
    const saved = await response.json();
    secrets[id] = fragment;
    saveSecrets();
    lastId = id;
    const url = shareURL(fragment);
    $('link-output').value = url;
    $('whatsapp-result').href = `https://wa.me/?text=${encodeURIComponent(`Here’s your private image: ${url}`)}`;
    $('result-expires').textContent = `Expires ${dateFormat.format(saved.expires_at)}${locked ? ' · Passphrase required' : ''}`;
    $('share-feedback').textContent = '';
    $('result').hidden = false;
    $('result-title').focus();
    $('passphrase').value = '';
    $('lock-extra').checked = false;
    $('pass-row').hidden = true;
    $('passphrase').required = false;
    URL.revokeObjectURL(sourceUrl);
    source = sourceUrl = pending = undefined;
    fileInput.value = '';
    $('source-preview').removeAttribute('src');
    $('empty-file').hidden = false;
    $('selected-file').hidden = true;
    links = [saved, ...links.filter((row) => row.id !== id)];
    renderLinks();
    await refreshLinks();
  } catch (error) {
    note($('create-error'), error.message || 'Could not create a link. Try again.');
  } finally {
    inputs.forEach((input) => { input.disabled = false; });
    $('create-label').textContent = 'Create private link';
  }
});

async function copyLink(value) {
  try { await navigator.clipboard.writeText(value); return true; }
  catch { return false; }
}

$('copy-result').addEventListener('click', async () => {
  const output = $('link-output');
  if (await copyLink(output.value)) $('share-feedback').textContent = 'Link copied.';
  else { output.select(); $('share-feedback').textContent = 'Select and copy the link above.'; }
});
$('link-output').addEventListener('click', (event) => event.target.select());

function renderLinks() {
  const list = $('link-list');
  list.querySelectorAll('.link-row').forEach((row) => row.remove());
  const now = Date.now();
  $('link-count').lastChild.textContent = ` ${links.filter((row) => row.expires_at > now).length} active`;
  $('empty-list').hidden = links.length !== 0;
  for (const row of links) {
    const content = $('link-template').content.cloneNode(true);
    const expired = row.expires_at <= now;
    content.querySelector('.link-info strong').textContent = `Private image · ${row.id.slice(0, 7).toUpperCase()}`;
    content.querySelector('[data-created]').textContent = `Created ${dateFormat.format(row.created_at)}`;
    content.querySelector('[data-protected]').hidden = !row.protected;
    content.querySelector('[data-expiry]').textContent = `${expired ? 'Expired' : 'Expires'} ${dateFormat.format(row.expires_at)}`;
    const copy = content.querySelector('[data-copy]');
    copy.hidden = !secrets[row.id] || expired;
    copy.addEventListener('click', async () => {
      const url = shareURL(secrets[row.id]);
      if (await copyLink(url)) {
        copy.lastChild.textContent = ' Copied';
        setTimeout(() => { copy.lastChild.textContent = ' Copy'; }, 1800);
      } else window.prompt('Copy this private link', url);
    });
    const revoke = content.querySelector('[data-revoke]');
    if (expired) revoke.querySelector('span').textContent = 'Delete';
    revoke.addEventListener('click', () => {
      deletion = row.id;
      note($('revoke-error'));
      $('revoke-dialog').showModal();
    });
    list.append(content);
  }
}

async function refreshLinks() {
  try {
    links = await (await request('/api/links')).json().then((data) => data.links);
    note($('list-error'));
    renderLinks();
  } catch (error) { note($('list-error'), error.message); }
}

const revokeDialog = $('revoke-dialog');
$('cancel-revoke').addEventListener('click', () => revokeDialog.close());
revokeDialog.addEventListener('cancel', (event) => {
  if ($('confirm-revoke').disabled) event.preventDefault();
});
$('confirm-revoke').addEventListener('click', async (event) => {
  const id = deletion;
  if (!id) return;
  const button = event.currentTarget;
  button.disabled = $('cancel-revoke').disabled = true;
  note($('revoke-error'));
  try {
    const response = await fetch('/api/links', { method: 'DELETE', headers: { 'X-Veil-Id': id } });
    if (!response.ok && response.status !== 404) throw new Error('The link could not be deleted. Try again.');
    delete secrets[id];
    saveSecrets();
    if (id === lastId) {
      $('result').hidden = true;
      $('link-output').value = '';
      $('whatsapp-result').removeAttribute('href');
    }
    links = links.filter((row) => row.id !== id);
    revokeDialog.close();
    $('links-title').setAttribute('tabindex', '-1');
    $('links-title').focus();
    renderLinks();
    await refreshLinks();
  } catch (error) { note($('revoke-error'), error.message); }
  finally { button.disabled = $('cancel-revoke').disabled = false; }
});

async function initialize() {
  const button = $('create-button');
  try {
    const session = await (await request('/api/session')).json();
    signedIn = session.signedIn;
    if (session.signInPath) $('account').href = session.signInPath;
    if (signedIn) {
      $('account-label').textContent = 'Sign out';
      $('account').href = session.signOutPath || '/signout-with-chatgpt?return_to=%2F';
      await refreshLinks();
    } else {
      $('create-label').textContent = 'Sign in to create link';
      $('empty-description').textContent = 'Sign in to see and manage your private links.';
    }
  } catch { note($('create-error'), 'The connection to Veil was interrupted. Reload to try again.'); }
  finally { button.disabled = signedIn === undefined; }
}

$('create-button').disabled = true;
initialize();
