/**
 * Who may talk to this server: the shop's own page, and programs on this computer. One job: tell them from all others.
 * A web page in another tab can send requests to this computer too. It could chat on your key, and press "yes" for you.
 */
import type { IncomingMessage } from 'node:http';

const OWN_ADDRESS = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
/**
 * What a link or a typed address may open: the shop and its debugger, each as a page of its own that no other page can read.
 * Nothing else, as another page can have any address fetched ahead, and the browser sends that like a typed one.
 */
const PAGES = /^\/(debug)?(\?|$)/;

export function isFromHere({ method, url = '', headers }: Pick<IncomingMessage, 'method' | 'url' | 'headers'>): boolean {
  const { host = '', origin, 'sec-fetch-site': site, 'sec-fetch-dest': goal } = headers;
  const isOwnOrigin = origin === undefined || origin === `http://${host}`;
  const isOwnSite = site === undefined || site === 'same-origin';
  const isPage = method === 'GET' && goal === 'document' && PAGES.test(url);
  return OWN_ADDRESS.test(host) && isOwnOrigin && (isOwnSite || isPage);
}

/** Another page must not show the shop in a frame. Somebody could be led to press a "yes" there that they do not see. */
export const NOT_IN_A_FOREIGN_FRAME = { 'content-security-policy': "frame-ancestors 'self'" };
