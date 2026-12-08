import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import './build.mjs';
import { localDatabase } from './local-db.mjs';

const { default: worker } = await import('../dist/server/index.js');
const DB = localDatabase(process.env.VEIL_DEV_DB || ':memory:');
const host = process.env.HOST || '127.0.0.1';
const portArg = process.argv.indexOf('--port');
const port = Number((portArg > 0 ? process.argv[portArg + 1] : process.env.PORT) || 3000);

createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers(incoming.headers);
    const method = incoming.method;
    // The preview has one synthetic local owner. Production uses the Sites proxy.
    headers.set('oai-authenticated-user-id', 'local-preview-owner');
    headers.set('oai-authenticated-user-email', 'owner@localhost');
    const origin = `${headers.get('x-forwarded-proto') || 'http'}://${headers.get('x-forwarded-host') || incoming.headers.host}`;
    const url = new URL(incoming.url, origin);
    const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming);
    const response = await worker.fetch(new Request(url, { method, headers, body, duplex: 'half' }), { DB });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch {
    outgoing.writeHead(500);
    outgoing.end('Preview request failed');
  }
}).listen(port, host, () => console.log(`Veil local preview: http://${host}:${port}`));
