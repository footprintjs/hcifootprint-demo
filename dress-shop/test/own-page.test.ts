/** Nobody else may use the shop: it would cost money on your key, and could say "yes" for you. */
import { request, type OutgoingHttpHeaders } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { debugPage } from '../src/web/debug-page.js';
import { isFromHere } from '../src/web/own-page.js';
import { startShop } from './real-shop.js';

it.each([
  ['the page of the shop', { host: 'localhost:5180', origin: 'http://localhost:5180' }],
  ['the same page by its number', { host: '127.0.0.1:5180', origin: 'http://127.0.0.1:5180' }],
  ['the page as it loads its own parts', { host: 'localhost:5180', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'iframe' }],
  ['somebody who has typed the address', { host: 'localhost:5180', 'sec-fetch-site': 'none', 'sec-fetch-dest': 'document' }],
  ['somebody who follows a link to the shop', { host: 'localhost:5180', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document' }],
  ['a program on this computer', { host: 'localhost:5180' }],
])('%s may talk to it', (_who, headers) => expect(isFromHere({ method: 'GET', url: '/', headers })).toBe(true));

it.each([
  ['a web page in another tab', { host: 'localhost:5180', origin: 'https://bad.example' }],
  ['a page of another program on this computer', { host: 'localhost:5180', origin: 'http://localhost:3000' }],
  ['a page that hides where it comes from', { host: 'localhost:5180', origin: 'null' }],
  ['a page whose own name leads to this computer', { host: 'bad.example:5180', origin: 'http://bad.example:5180' }],
  ['a page with a name that only begins like ours', { host: 'localhost.bad.example', origin: 'http://localhost.bad.example' }],
  ['a web page that only wants to load something', { host: 'localhost:5180', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image' }],
  ['a page of another program on this computer that wants the same', { host: 'localhost:5180', 'sec-fetch-site': 'same-site', 'sec-fetch-dest': 'empty' }],
  ['a web page that shows the shop in a frame', { host: 'localhost:5180', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'iframe' }],
  ['somebody who does not say whom they want', {}],
])('%s may not', (_who, headers) => expect(isFromHere({ method: 'GET', url: '/', headers })).toBe(false));

it.each([
  ['GET', '/debug', true],
  ['GET', '/debug?embed=1', true],
  ['GET', '/api/trace', false],
  ['GET', '/debugger', false],
  ['POST', '/', false],
])('a link on another page opens the two pages and nothing else, and so does a typed address: %s %s', (method, url, may) => {
  for (const site of ['cross-site', 'none']) expect(isFromHere({ method, url, headers: { host: 'localhost:5180', 'sec-fetch-site': site, 'sec-fetch-dest': 'document' } })).toBe(may);
});

it('the debugger runs a script of another site only when it is the one that we know', () => {
  const foreign = debugPage(true).match(/<script src="http[^>]*>/g) ?? [];
  expect(foreign).toHaveLength(2);
  for (const script of foreign) expect(script).toMatch(/ integrity="sha384-[\w+/]{64}" crossorigin>$/);
});

describe('the real server', () => {
  let shop: Awaited<ReturnType<typeof startShop>>;

  /** `node:http` and not `fetch`, which does not let a program say another host. */
  function post(path: string, body: object, headers: OutgoingHttpHeaders = {}, host = '127.0.0.1'): Promise<number | string> {
    return new Promise((resolve) => {
      const { port } = shop;
      const call = request({ host, port, path, method: 'POST', headers: { host: `localhost:${port}`, ...headers } }, (res) => resolve(res.resume().statusCode!));
      call.on('error', (error: NodeJS.ErrnoException) => resolve(error.code!));
      call.end(JSON.stringify(body));
    });
  }

  beforeAll(async () => void (shop = await startShop('direct')), 30_000);
  afterAll(() => shop.stop());

  it('does what its own page wants, and nothing that another page wants', async () => {
    const browse = { method: 'browseCatalog' };
    expect(await post('/api/app', browse, { origin: `http://localhost:${shop.port}` })).toBe(200);
    expect(await post('/api/app', browse, { origin: 'https://bad.example' })).toBe(403);
    expect(await post('/api/confirm', { approved: true }, { origin: 'https://bad.example' })).toBe(403);
    expect(await post('/api/app', browse, { host: `bad.example:${shop.port}` })).toBe(403);
  });

  it.each(['/', '/debug', '/api/view'])('lets no other page show it in a frame: %s', async (path) => {
    const { status, headers } = await fetch(`http://localhost:${shop.port}${path}`);
    expect([status, headers.get('content-security-policy')]).toEqual([200, "frame-ancestors 'self'"]);
  });

  it('is not there for another computer', async () => {
    const own = Object.values(networkInterfaces()).flat().find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    if (own) expect(await post('/api/app', { method: 'browseCatalog' }, {}, own)).toBe('ECONNREFUSED');
  });
});
