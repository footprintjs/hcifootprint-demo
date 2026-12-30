/**
 * A key is a secret. One job: keep each one that stands in the environment out of the error texts, on the page and in the terminal.
 * A key that cannot be sent, for example with a line break inside, is quoted in full by the library that refuses it.
 */
import { format } from 'node:util';

/** Where a key may stand. */
const PLACES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY'];

/** What JSON and the terminal write in another way than it stands in the key: a line break as "\n", or even as "\n' +" and a new line. */
const CHANGED = /(?:\\(?:u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|[bfnrt])|[\s\p{C}"'`\\+])+/u;

/** The text with "(the key)" in place of the key, in whatever way it is written there. */
export function withoutKey(text: string, key: string): string {
  const parts = key.split(CHANGED).filter(Boolean).map((part) => part.replace(/[$()*.?[\]^{|}/]/g, '\\$&'));
  return parts.length ? text.replace(new RegExp(parts.join(CHANGED.source), 'gu'), '(the key)') : text;
}

/** The same for each key that this program may have. The longest first: a short one, such as an "x" for a test, can be a piece of it. */
export const withoutKeys = (text: string): string =>
  PLACES.map((place) => process.env[place] ?? '').sort((a, b) => b.length - a.length).reduce((told, key) => withoutKey(told, key), text);

/** The libraries write their errors into the terminal by themselves. From here on these come through the function above, too. */
export function keepKeysOutOfTerminal(): void {
  for (const way of ['error', 'warn'] as const) {
    const write = console[way];
    console[way] = (...what: unknown[]) => write(withoutKeys(format(...what)));
  }
}
