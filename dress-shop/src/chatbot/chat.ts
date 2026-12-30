/**
 * CLI front-end for the shop assistant. Prefer `npm run serve` for the browser
 * UI; this is the terminal version. Shares all agent/HITL logic with the web
 * server via ./assistant.ts. Run: npm run chat (reads .env for ANTHROPIC_API_KEY).
 */
import readline from 'node:readline/promises';
import type { InputRequestHandle } from 'hcifootprint';
import { DressShop } from '../app/shop.js';
import { connectShop } from '../agent-layer/connect.js';
import { connectOverMcp } from '../agent-layer/mcp-bridge.js';
import { createFeatureLab } from '../action-layer/scenes.js';
import { loadDotEnv } from './env.js';
import { keepKeysOutOfTerminal } from './key.js';
import { createAssistant, type TurnResult } from './assistant.js';

/**
 * The HITL request loop: the chat hands the conversation to a live request
 * until it settles. A wrong answer is NOT an error path — the library's
 * refusal (naming the offered list) is printed and the request stays open,
 * so the next line can still be the real answer.
 */
async function runRequestLoop(
  rl: readline.Interface,
  request: InputRequestHandle,
): Promise<void> {
  while (request.snapshot().state === 'open') {
    const { question, offered } = request.snapshot();
    const values = offered.map((choice) => choice.value).join('/');
    const line = (
      await rl.question(`request> ${question} [${values}] (or: decline <why> / withdraw <why>) `)
    ).trim();
    if (!line) continue;
    try {
      if (line.startsWith('decline')) {
        request.decline('user', line.slice('decline'.length).trim());
      } else if (line.startsWith('withdraw')) {
        request.withdraw(line.slice('withdraw'.length).trim());
      } else {
        request.answer(line, 'user');
      }
    } catch (refusal) {
      console.log(`  [refused: ${refusal instanceof Error ? refusal.message : String(refusal)}]`);
    }
  }
  const settled = request.snapshot();
  console.log(`  [request ${settled.ref.requestId} settled: ${settled.state}${settled.answer !== undefined ? ` — '${settled.answer}'` : ''}]`);
}

loadDotEnv();
keepKeysOutOfTerminal();

async function main(): Promise<void> {
  const shop = new DressShop();
  const session = connectShop(shop);
  const assistant = createAssistant(session, await connectOverMcp(session)); // driven over MCP
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  let atWork = false;
  const working = (turn: Promise<TurnResult>) => {
    atWork = true;
    return turn.finally(() => (atWork = false));
  };
  // A line that nobody has asked for comes in here. While the assistant is at work it counts as on the page: "Stop!" takes back a
  // yes that is not used yet. The commands are no talk. Two lines can come in one piece, and the work on the first begins after both.
  rl.on('line', (line) => setImmediate(() => {
    if (!atWork || !line.trim() || /^\s*[/[]/.test(line)) return;
    assistant.send(line.trim()).catch(() =>
      console.log('  [the assistant is still at work, and reads this with your next message. A yes that it has not used yet no longer counts]'),
    );
  }));

  const lab = createFeatureLab(shop);

  session.onGap((gap) =>
    console.log(`  [gap ledger: ${gap.kind} ${gap.rejectionReason ?? gap.reason ?? ''}]`),
  );
  console.log(
    'dress-shop assistant — chat normally; /state /brief /gaps /quit are local; [features] opens the action-protocol lab.\n',
  );

  for (;;) {
    const line = (await rl.question('you> ')).trim();
    if (!line) continue;
    if (line === '/quit') break;
    const scene = await lab.handle(line);
    if (scene !== undefined) {
      for (const text of scene.lines) console.log(text);
      if (scene.request !== undefined) await runRequestLoop(rl, scene.request);
      continue;
    }
    if (line === '/state') {
      console.log(JSON.stringify(session.state(), null, 2));
      continue;
    }
    if (line === '/brief') {
      console.log(session.contextBrief().text);
      continue;
    }
    if (line === '/gaps') {
      console.log(JSON.stringify(session.gaps(), null, 2));
      continue;
    }

    let turn = await working(assistant.send(line));
    while (turn.type === 'confirm') {
      const answer = (await rl.question(`confirm> ${turn.question.summary} (yes/no) `)).trim().toLowerCase();
      const approved = answer === 'y' || answer === 'yes';
      turn = await working(assistant.confirm(approved, answer));
    }
    console.log(`assistant> ${turn.text}`);
  }
  rl.close();
}

main().catch((error) => {
  if (String(error).toLowerCase().includes('api key') || String(error).includes('401')) {
    console.error('No usable Claude API key. Copy .env.template to .env and add ANTHROPIC_API_KEY.');
  } else {
    console.error(error); // thrown on, it would come into the terminal without a look for the key
  }
  process.exit(1);
});
