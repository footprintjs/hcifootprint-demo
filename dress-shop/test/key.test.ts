/** No error text shows the key, whatever is in it: neither on the page nor in the terminal. */
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { keepKeysOutOfTerminal, withoutKey, withoutKeys } from '../src/chatbot/key.js';
import { startChat, startShop } from './real-shop.js';

vi.spyOn(process.stderr, 'write').mockReturnValue(true); // the errors here are wanted, and long: they need not fill the log of the tests

/** In each of these keys "FIRST" and "SECOND" are what nobody may read. */
const KEYS = {
  'as it should be': 'sk-ant-FIRST-and_SECOND',
  'with a line break inside': 'sk-ant-FIRST\nSECOND',
  'with more line breaks, and blanks': '\r\n sk-ant-FIRST\r\n\n\t SECOND \n',
  'in quotes, with a line break': '"sk-ant-FIRST\nSECOND"',
  'with all that a program writes in another way': 'sk-ant-FIRST\\n\u0001\u001b\'"`+\u2028\u200b.*$&(SECOND',
};
const WAYS_TO_WRITE_IT: ((text: string) => string)[] = [
  (text) => text,
  (text) => JSON.stringify({ error: text }),
  (text) => JSON.stringify({ error: JSON.stringify({ error: text }) }),
  (text) => inspect({ error: new Error('It is broken.', { cause: new Error(text) }) }),
  (text) => inspect({ text, more: [text, text] }),
];

describe('an error text', () => {
  it.each(Object.entries(KEYS))('does not show a key %s', (_what, key) => {
    for (const write of WAYS_TO_WRITE_IT) {
      const told = withoutKey(write(`Headers.append: "${key.trim()}" is an invalid header value.`), key);
      expect(told).toMatch(/Headers\.append.*\(the key\).*is an invalid header value/s);
      expect(told).not.toMatch(/FIRST|SECOND/);
    }
  });

  it('stays letter by letter as it is, but for the key', () => {
    const text = (key: string) => `The line\n  is "${key}".\\n\n    at here`;
    expect(withoutKey(text('A\nB'), 'A\nB')).toBe(text('(the key)'));
    for (const key of ['', ' \n']) expect(withoutKey(text('A\nB'), key)).toBe(text('A\nB'));
  });
});

describe('of the keys that stand in the environment', () => {
  const PLACES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY'];
  afterEach(() => void vi.unstubAllEnvs());

  it.each(PLACES)('none is shown, also when another one is a piece of it: %s', (place) => {
    for (const each of PLACES) vi.stubEnv(each, each === place ? 'sk-ant-FIRSTx\nSECOND' : 'x');
    expect(withoutKeys('"sk-ant-FIRSTx\nSECOND" is an invalid header value.')).toBe('"(the key)" is an invalid header value.');
  });

  it('none is in what the libraries write into the terminal', () => {
    const seen: string[] = [], { error, warn } = console;
    onTestFinished(() => void Object.assign(console, { error, warn }));
    console.error = console.warn = (text: string) => void seen.push(text);
    vi.stubEnv('ANTHROPIC_API_KEY', KEYS['with a line break inside']);
    keepKeysOutOfTerminal();
    console.error('It is broken:', new Error(KEYS['with a line break inside']));
    console.warn({ again: KEYS['with a line break inside'] });
    expect(seen).toEqual([expect.stringMatching(/^It is broken: Error: \(the key\)/), expect.stringContaining('(the key)')]);
    expect(seen.join()).not.toMatch(/FIRST|SECOND/);
  });
});

describe.each(['list', 'direct', 'mcp'] as const)('the real server: %s', (mode) => {
  it.each(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'])('shows nowhere what stands in %s', async (place) => {
    const { port, stop, terminal } = await startShop(mode, undefined, { [place]: KEYS['with a line break inside'] });
    onTestFinished(stop);
    const ask = async (path: string, body: object) => (await fetch(`http://localhost:${port}/api/${path}`, { method: 'POST', body: JSON.stringify(body) })).text();
    const answers = await Promise.all([ask('chat', { message: 'Hello' }), ask('score', { tools: [] }), ask('explain', { prompt: 'Why?' })]);
    await vi.waitFor(() => expect(terminal()).toContain('invalid header value'));
    expect(answers[0]).toContain('invalid header value');
    for (const told of [...answers, terminal()]) expect(told).not.toMatch(/FIRST|SECOND/);
  }, 30_000);
});

it('the chat in the terminal does not show the key either, when it ends on an error', async () => {
  const { write, ended, stop, terminal } = startChat(undefined, { ANTHROPIC_API_KEY: KEYS['with a line break inside'] });
  onTestFinished(stop);
  write('Hello');
  expect(await ended).toEqual([1, null]);
  expect(terminal()).toContain('invalid header value');
  expect(terminal()).not.toMatch(/FIRST|SECOND/);
}, 30_000);
