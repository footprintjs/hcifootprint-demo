/** The shop's real programs, each one as a program of its own on this computer. For tests that come in by the front door. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';

const NO_CLAUDE = 'http://127.0.0.1:9';

/** @param settings What stands in its environment beside, or in place of, what stands in ours. */
function start(file: string, settings: Record<string, string>) {
  const program = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', file], { env: { ...process.env, ANTHROPIC_API_KEY: 'none', ...settings } });
  let written = '';
  program.stdout.on('data', (text) => { written += text; });
  program.stderr.on('data', (text) => { written += text; process.stderr.write(text); });
  return { program, stop: () => void program.kill(), /** All that it has written there. */ terminal: () => written };
}

async function freePort(): Promise<number> {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as AddressInfo;
  await once(free.close(), 'close');
  return port;
}

/** The server. @param claude Where its model is. Without one it asks nobody, as there is no key. */
export async function startShop(mode: 'list' | 'direct' | 'mcp', claude = NO_CLAUDE, settings: Record<string, string> = {}) {
  const port = await freePort();
  const { program, ...shop } = start('src/web/server.ts', { HCI_MODE: mode, PORT: String(port), ANTHROPIC_BASE_URL: claude, ...settings });
  await once(program.stdout, 'data');
  return { port, ...shop };
}

/** The chat in the terminal. */
export function startChat(claude = NO_CLAUDE, settings: Record<string, string> = {}) {
  const { program, ...chat } = start('src/chatbot/chat.ts', { ANTHROPIC_BASE_URL: claude, ...settings });
  return { ...chat, write: (line: string) => void program.stdin.write(`${line}\n`), ended: once(program, 'close') };
}
