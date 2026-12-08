# PrivateView · Veil

[Open the ChatGPT Sites app](https://veil-private-image.vinousstone5.chatgpt.site/)

Veil turns a photo into a private link you can share on WhatsApp and revoke later. Recipients can open the link in a browser without signing in. The dashboard requires owner sign-in. The Sites build uses ChatGPT sign-in and the Railway build uses the Railway owner key.

## How sharing works

1. Choose a JPG, PNG or WebP up to 15 MB and set an expiry.
2. Optionally add a recipient label to the watermark and a passphrase of at least 10 characters. Send the passphrase separately.
3. Create the link and copy it or open the WhatsApp composer. Use **Your links** to revoke the link and delete the encrypted image from active storage.

Veil resizes the image and burns a repeating watermark into the copy. It encrypts that copy with AES-GCM before upload. The browser uses the URL fragment and optional passphrase to derive separate access and encryption keys. WhatsApp receives the full link you choose to send. Web requests omit the fragment and the image preview uses generic metadata. The dashboard can revoke your links from any device where you sign in. Copying an existing link from the dashboard requires the browser that created it.

Browsers can still capture screenshots, photograph the screen or extract displayed pixels. Revocation stops subsequent fetches and the stock viewer checks access about every three seconds when open. Revocation cannot erase copies already made. Expiry blocks access. The dashboard can still delete expired records. Deletion removes the encrypted payload from active storage. Provider backups may retain earlier encrypted database revisions according to the provider’s retention settings.

## Run locally

Requires Node.js 24 or newer. There are no npm dependencies.

```powershell
npm.cmd run dev
```

Open `http://127.0.0.1:3000`. Local development simulates one signed-in owner and keeps an SQLite database in memory. Set `VEIL_DEV_DB` to a local database path for persistence. The local server is for development only.

```powershell
npm.cmd run build
npm.cmd test
```

The ChatGPT Sites deployment uses the Cloudflare Worker entry in `dist/server/index.js`, the `DB` D1 binding and the migration in `drizzle/`. The Sites proxy supplies verified identity headers. Any other deployment must supply a trusted identity boundary that strips client-provided identity headers or replace the owner identity integration before accepting traffic.

## Railway deployment

The Dockerfile runs Veil as a Node.js web service. Attach a persistent volume at `/data` and set the service variable `VEIL_OWNER_KEY` to a high-entropy password of 32 to 160 characters. A generated 64-character hex value is suitable. Veil uses `RAILWAY_PUBLIC_DOMAIN` by default. Set `VEIL_PUBLIC_ORIGIN` to the primary HTTPS URL to override it, and list any other registered HTTPS origins in `VEIL_PUBLIC_ORIGIN_ALIASES`, separated by commas. Update these values when you rename a domain. Connect this repo to the service and expose the app with a Railway domain. The container listens on `PORT`, with `3000` as its default, and serves `/healthz` for Railway health checks.

Use the `VEIL_OWNER_KEY` value from the service’s Variables tab on Veil’s owner sign-in screen. Changing this value and redeploying invalidates existing owner sessions. Viewer links are independent of owner sign-in. Previously issued Sites links stay on the Sites deployment. Railway stores its new links separately on the Railway volume.
