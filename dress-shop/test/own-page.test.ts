/** Nobody else may use the shop: it would cost money on your key, and could say "yes" for you. */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { request, type OutgoingHttpHeaders } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isFromHere } from '../src/web/own-page.js';

it.each([
  ['the page of the shop', { host: 'localhost:5180', origin: 'http://localhost:5180' }],
  ['the same page by its number', { host: '127.0.0.1:5180', origin: 'http://127.0.0.1:5180' }],
  ['a program on this computer', { host: 'localhost:5180' }],
])('%s may talk to it', (_who, headers) => expect(isFromHere(headers)).toBe(true));

it.each([
  ['a web page in another tab', { host: 'localhost:5180', origin: 'https://bad.example' }],
  ['a page of another program on this computer', { host: 'localhost:5180', origin: 'http://localhost:3000' }],
  ['a page that hides where it comes from', { host: 'localhost:5180', origin: 'null' }],
  ['a page whose own name leads to this computer', { host: 'bad.example:5180', origin: 'http://bad.example:5180' }],
  ['a page with a name that only begins like ours', { host: 'localhost.bad.example', origin: 'http://localhost.bad.example' }],
  ['somebody who does not say whom they want', {}],
])('%s may not', (_who, headers) => expect(isFromHere(headers)).toBe(false));

describe('the real server', () => {
  let shop: ChildProcess;
  let port: number;

  /** `node:http` and not `fetch`, which does not let a program say another host. */
  function post(path: string, body: object, headers: OutgoingHttpHeaders = {}, host = '127.0.0.1'): Promise<number | string> {
    return new Promise((resolve) => {
      const call = request({ host, port, path, method: 'POST', headers: { host: `localhost:${port}`, ...headers } }, (res) => resolve(res.resume().statusCode!));
      call.on('error', (error: NodeJS.ErrnoException) => resolve(error.code!));
      call.end(JSON.stringify(body));
    });
  }

  beforeAll(async () => {
    const free = createServer().listen(0, '127.0.0.1');
    await once(free, 'listening');
    port = (free.address() as AddressInfo).port;
    await once(free.close(), 'close');
    shop = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/web/server.ts'], {
      env: { ...process.env, HCI_MODE: 'direct', PORT: String(port), ANTHROPIC_API_KEY: 'none' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await once(shop.stdout!, 'data');
  }, 30_000);
  afterAll(() => void shop.kill());

  it('does what its own page wants, and nothing that another page wants', async () => {
    const browse = { method: 'browseCatalog' };
    expect(await post('/api/app', browse, { origin: `http://localhost:${port}` })).toBe(200);
    expect(await post('/api/app', browse, { origin: 'https://bad.example' })).toBe(403);
    expect(await post('/api/confirm', { approved: true }, { origin: 'https://bad.example' })).toBe(403);
    expect(await post('/api/app', browse, { host: `bad.example:${port}` })).toBe(403);
  });

  it('is not there for another computer', async () => {
    const own = Object.values(networkInterfaces()).flat().find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    if (own) expect(await post('/api/app', { method: 'browseCatalog' }, {}, own)).toBe('ECONNREFUSED');
  });
});
