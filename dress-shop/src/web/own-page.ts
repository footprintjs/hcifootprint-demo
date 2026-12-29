/**
 * Who may talk to this server: the shop's own page, and programs on this computer. One job: tell whether a request is one of these.
 * Any web page that is open in another tab can send something to a server on this computer. It would chat on your key, and press "yes".
 */
import type { IncomingHttpHeaders } from 'node:http';

/** Another name in the address bar is somebody else's page, also when that name leads to this computer. */
const OWN_ADDRESS = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

/** With each POST a browser says which page has sent it. A program says nothing. */
export const isFromHere = ({ host = '', origin }: IncomingHttpHeaders): boolean =>
  OWN_ADDRESS.test(host) && (origin === undefined || origin === `http://${host}`);
