# PrivateView · Veil

[Open the hosted app](https://veil-private-image.vinousstone5.chatgpt.site/)

Veil turns a photo into a private link you can share on WhatsApp and revoke later. Recipients can open the link in a browser without signing in. The dashboard requires ChatGPT sign-in in the hosted app.

## How sharing works

1. Choose a JPG, PNG or WebP up to 15 MB and set an expiry.
2. Optionally add a recipient label to the watermark and a passphrase of at least 10 characters. Send the passphrase separately.
3. Create the link and copy it or open the WhatsApp composer. Use **Your links** to revoke the link and delete the encrypted image from active storage.

Veil resizes the image and burns a repeating watermark into the copy. It encrypts that copy with AES-GCM before upload. The browser uses the URL fragment and optional passphrase to derive separate access and encryption keys. WhatsApp receives the full link you choose to send. Web requests omit the fragment and the image preview uses generic metadata. The dashboard can revoke your links from any device where you sign in. Copying an existing link from the dashboard requires the browser that created it.

Browsers can still capture screenshots, photograph the screen or extract displayed pixels. Revocation stops subsequent fetches and the stock viewer checks access about every three seconds when open. Revocation cannot erase copies already made. Expiry blocks access. The dashboard can still delete expired records. Deletion removes the encrypted payload from active storage. Cloudflare's managed recovery retention may preserve prior encrypted database revisions until the retention period ends.

## Run locally

Requires Node.js 22.13 or newer. There are no npm dependencies.

```powershell
npm.cmd run dev
```

Open `http://127.0.0.1:3000`. Local development simulates one signed-in owner and keeps an SQLite database in memory. Set `VEIL_DEV_DB` to a local database path for persistence. The local server is for development only.

```powershell
npm.cmd run build
npm.cmd test
```

Production uses the Cloudflare Worker entry in `dist/server/index.js`, the `DB` D1 binding and the migration in `drizzle/`. The Sites proxy supplies verified identity headers. Any other deployment must supply a trusted identity boundary that strips client-provided identity headers or replace the owner identity integration before accepting traffic.
