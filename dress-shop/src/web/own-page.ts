/**
 * Who may talk to this server: the shop's own page, and programs on this computer. One job: tell them from all others.
 * A web page in another tab can send requests to this computer too. It could chat on your key, and press "yes" for you.
 */
import type { IncomingHttpHeaders } from 'node:http';

const OWN_ADDRESS = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

export function isFromHere({ host = '', origin, 'sec-fetch-site': site, 'sec-fetch-dest': goal }: IncomingHttpHeaders): boolean {
  const isOwnOrigin = origin === undefined || origin === `http://${host}`;
  // `none`: the person has typed the address. A link on another page may open the shop as a page of its own, and nothing else.
  const isOwnSite = site === undefined || site === 'same-origin' || site === 'none' || goal === 'document';
  return OWN_ADDRESS.test(host) && isOwnOrigin && isOwnSite;
}

/** Another page must not show the shop in a frame. Somebody could be led to press a "yes" there that they do not see. */
export const NOT_IN_A_FOREIGN_FRAME = { 'content-security-policy': "frame-ancestors 'self'", 'x-frame-options': 'SAMEORIGIN' };
