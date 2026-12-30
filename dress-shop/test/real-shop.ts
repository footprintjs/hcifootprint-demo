/** The shop's real server, as a program of its own on a free port of this computer. For tests that come in by the front door. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';

async function freePort(): Promise<number> {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as AddressInfo;
  await once(free.close(), 'close');
  return port;
}

/** @param claude Where its model is. Without one it asks nobody, as there is no key. */
export async function startShop(mode: 'list' | 'direct', claude = 'http://127.0.0.1:9') {
  const port = await freePort();
  const program = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/web/server.ts'], {
    env: { ...process.env, HCI_MODE: mode, PORT: String(port), ANTHROPIC_API_KEY: 'none', ANTHROPIC_BASE_URL: claude },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(program.stdout, 'data');
  return { port, stop: () => void program.kill() };
}
