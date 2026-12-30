/**
 * Local web front-end for the dress-shop assistant — a real browser URL.
 *
 * Dependency-free (Node's built-in http). One process holds one shop + session
 * + assistant (single-user local demo). Endpoints:
 *   GET  /             → the chat UI (inline HTML)
 *   POST /api/chat     → { message } → a reply, or a confirmation request
 *   POST /api/confirm  → { approved, id } → resumes the paused agent run, when `id` is the one of its question
 *   GET  /api/inspect  → live projected state, cursor, and the gap ledger
 * The /api addresses answer the shop's own pages and programs on this computer (curl), but not the address line of a browser.
 * See own-page.ts.
 *
 * Run: npm run serve   (reads .env for ANTHROPIC_API_KEY)
 */
import http from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { DressShop } from '../app/shop.js';
import { connectShop } from '../agent-layer/connect.js';
import { connectDirect, connectOverMcp } from '../agent-layer/mcp-bridge.js';
import { openOneList } from '../agent-layer/one-list.js';
import { makeEmbedder } from '../agent-layer/embedder.js';
import { checkGraph } from 'hcifootprint/testing';
import { dressShopGraph } from '../agent-layer/graph.js';
import { driftedDressShopGraph } from '../drift/drifted-graph.js';
import { createFeatureLab } from '../action-layer/scenes.js';
import { loadDotEnv } from '../chatbot/env.js';
import { createAssistant } from '../chatbot/assistant.js';
import type { Assistant, TurnResult } from '../chatbot/assistant.js';
import { claude, limitReached, paidFrom } from '../chatbot/claude.js';
import { keepKeysOutOfTerminal, withoutKeys } from '../chatbot/key.js';
import { createListAssistant, NO_ANSWER, STOPPED } from '../chatbot/list-assistant.js';
import { createPurse } from '../chatbot/purse.js';
import { notePress } from './clicks.js';
import { isFromHere, NOT_IN_A_FOREIGN_FRAME } from './own-page.js';
import { PAGE } from './page.js';
import { createPlaced } from './placed.js';
import { createQuestions } from './question.js';
import { happenedIn, withRecord } from './record.js';
import { debugPage } from './debug-page.js';

loadDotEnv();
keepKeysOutOfTerminal();

// HCI_MODE=direct → the assistant calls the session in-process; anything else
// (default) → it drives the session over a REAL MCP connection (see mcp-bridge).
// Same behavior either way — the MCP layer is plumbing, not logic.
// HCI_MODE=list → the shop's actions stand in one list for the person and the agent (see one-list), and the agent
// has two tools in place of one for each skill. That assistant stops at MOST_DOLLARS (default 1), and a fresh
// session does not fill the purse again.
const MODE: 'mcp' | 'direct' | 'list' = process.env['HCI_MODE'] === 'list' ? 'list' : process.env['HCI_MODE'] === 'direct' ? 'direct' : 'mcp';
const purse = createPurse(Number(process.env['MOST_DOLLARS'] ?? 1));
// What a reply says when it has ended before the model was through. The older modes show an empty one, when the model gives no answer.
const EARLY = [STOPPED, NO_ANSWER, limitReached(purse), ''];

// Serve the LOCAL AgentThinkingUI build (not the CDN) so the debugger uses our
// hardened proxy behavior + works offline. Read once at boot.
const require2 = createRequire(import.meta.url);
const ATUI_UMD = readFileSync(require2.resolve('agentthinkingui/umd'), 'utf8');
const ATUI_CSS = readFileSync(require2.resolve('agentthinkingui/styles.css'), 'utf8');
const EXPLAIN_MODEL = process.env['ANTHROPIC_MODEL'] ?? 'claude-opus-4-8';
const SCORE_MODEL = process.env['SCORE_MODEL'] ?? 'claude-haiku-4-5'; // cheap judge for tool scoring

// Semantic tool-choice scoring is opt-in: present only with an embedding model
// (OPENAI_API_KEY). Null ⇒ the debugger shows "Semantic score: off" (never faked).
const embedder = makeEmbedder();

// Live progress for the dock: the assistant emits a status before each tool
// runs; we buffer the current turn's steps so the browser can poll and show
// what's happening ("Searching the catalog…") instead of a static "thinking".
let activity: string[] = [];
let turnActive = false;

/**
 * One live app instance: a fresh shop + session + MCP/direct port + assistant.
 * "New session" (POST /api/reset) swaps this out — the whole point of the
 * library is that a session is cheap and ephemeral, so starting fresh just
 * means building a new one, not resetting state in place.
 */
interface Live {
  shop: DressShop;
  session: ReturnType<typeof connectShop>;
  close(): Promise<void>;
  assistant: Pick<Assistant, 'send' | 'confirm' | 'awaitingConfirmation'> & Partial<Pick<Assistant, 'trace'>>;
  questions: ReturnType<typeof createQuestions>;
  /** Which orders a yes has led to, for a reply that ends before the model has told of them. */
  placed: ReturnType<typeof createPlaced>;
  /** Who has done what, on the one list. The other modes have none. */
  happened?(): ReturnType<typeof happenedIn>;
  /** The action-protocol feature lab + its request desk — fresh per session,
   *  like everything else here (a session is cheap; nothing resets in place). */
  lab: ReturnType<typeof createFeatureLab>;
}

async function buildLive(): Promise<Live> {
  const shop = new DressShop();
  const session = connectShop(shop);
  const questions = createQuestions();
  const placed = createPlaced(() => shop.state.orders, EARLY);
  if (MODE === 'list') {
    const assistant = createListAssistant((askPerson) => openOneList(shop, session, askPerson), paidFrom(purse, claude()));
    return { shop, session, assistant, questions, placed, happened: () => happenedIn(assistant.trail), close: async () => assistant.close(), lab: createFeatureLab(shop) };
  }
  const appMcp = MODE === 'mcp' ? await connectOverMcp(session) : connectDirect(session);
  const assistant = createAssistant(session, appMcp, {
    embedder,
    onActivity: (status) => {
      activity.push(status);
      if (activity.length > 24) activity.shift();
    },
  });
  return { shop, session, close: () => appMcp.close(), assistant, questions, placed, lab: createFeatureLab(shop) };
}

let live = await buildLive();

/** Run one assistant turn with a fresh activity buffer the browser can poll. */
async function withActivity(run: () => Promise<TurnResult>): Promise<TurnResult> {
  activity = [];
  turnActive = true;
  try {
    return await run();
  } finally {
    turnActive = false;
  }
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/** Every answer leaves here, so no error text gets past without a look for the key. */
function send(res: http.ServerResponse, status: number, body: unknown, type = 'application/json'): void {
  const safe = (name: string, value: unknown) => (name === 'error' && typeof value === 'string' ? withoutKeys(value) : value);
  const payload = type === 'application/json' ? JSON.stringify(body, safe) : String(body);
  res.writeHead(status, { 'content-type': type, ...NOT_IN_A_FOREIGN_FRAME });
  res.end(payload);
}

const server = http.createServer((req, res) => {
  void (async () => {
    let untold = () => ''; // stands before the text of an error, when it is one that ends a reply
    try {
      if (!isFromHere(req)) return send(res, 403, { error: 'Only the page of the shop itself may do this.' });
      const { shop, session, assistant, lab, questions, placed } = live; // the current instance for this request
      if (req.method === 'GET' && req.url === '/') {
        return send(res, 200, MODE === 'list' ? withRecord(PAGE) : PAGE, 'text/html; charset=utf-8');
      }
      if (MODE === 'list' && /^\/api\/(score|explain)$/.test(req.url ?? '')) {
        // These two ask Claude, and the purse does not see it. The debugger does not offer them here.
        return send(res, 200, { error: 'Not on the one list, as it would cost money beside its limit.' });
      }
      if (req.method === 'GET' && (req.url === '/debug' || req.url?.startsWith('/debug?'))) {
        // The agent debugger — atui renders the live reasoning trace. `?embed=1`
        // strips the chrome for iframing inside the storefront modal.
        return send(res, 200, debugPage(MODE !== 'list'), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && req.url === '/api/trace') {
        // The current turn's reasoning as an AgentThinkingUI trace (grows live).
        // With a semantic embedder, tools carry real choice-margin scores.
        return send(res, 200, await live.assistant.trace?.());
      }
      if (req.method === 'GET' && req.url === '/vendor/atui.umd.js') {
        return send(res, 200, ATUI_UMD, 'application/javascript; charset=utf-8');
      }
      if (req.method === 'GET' && req.url === '/vendor/atui.css') {
        return send(res, 200, ATUI_CSS, 'text/css; charset=utf-8');
      }
      if (req.method === 'POST' && req.url === '/api/score') {
        // LLM-as-judge: rate each offered tool 0..1 for THIS choice, from the same
        // context the model chose with. Powers atui's "LLM" strategy ranked bars —
        // the only scorer that ranks a procedural/next-step pick correctly.
        const { context, tools } = (await readBody(req)) as {
          context?: string;
          tools?: { name: string; description?: string }[];
        };
        const catalog = (tools ?? []).map((t) => `- ${t.name}: ${t.description ?? ''}`).join('\n');
        try {
          const client = new Anthropic();
          const message = await client.messages.create({
            model: SCORE_MODEL,
            max_tokens: 900,
            system:
              'You are a tool-selection analyst. Given the choice context and the offered tools, rate how relevant ' +
              'each tool is to the decision the agent faces right now: 0 = irrelevant, 1 = the obvious call. Judge ' +
              'task fit and the natural next step, not popularity. Scores are independent (do not force them to sum ' +
              'to 1). Reply with ONLY a JSON object: {"scores":[{"name":string,"relevance":number,"rationale":string}]}.',
            messages: [
              { role: 'user', content: `CONTEXT:\n${String(context ?? '')}\n\nOFFERED TOOLS:\n${catalog}\n\nScore each offered tool.` },
            ],
          });
          const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
          const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
          const parsed = JSON.parse(json) as {
            scores?: { name: string; relevance?: number; score?: number; rationale?: string }[];
          };
          const scores = (parsed.scores ?? []).map((s) => ({
            name: s.name,
            score: s.relevance ?? s.score ?? 0,
            rationale: s.rationale,
          }));
          return send(res, 200, { scores });
        } catch (error) {
          return send(res, 200, { error: String(error instanceof Error ? error.message : error) });
        }
      }
      if (req.method === 'POST' && req.url === '/api/explain') {
        // The REAL "why this tool?" — hand atui's prepared prompt (task +
        // trajectory + tool menu) to Claude for the model's own reasoning.
        // This is what replaces the misleading lexical proxy.
        const { prompt } = (await readBody(req)) as { prompt?: string };
        try {
          const client = new Anthropic(); // reads ANTHROPIC_API_KEY from .env
          const message = await client.messages.create({
            model: EXPLAIN_MODEL,
            max_tokens: 500,
            messages: [{ role: 'user', content: String(prompt ?? '') }],
          });
          const reason = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
          return send(res, 200, { reason });
        } catch (error) {
          return send(res, 200, { error: String(error instanceof Error ? error.message : error) });
        }
      }
      if (req.method === 'POST' && req.url === '/api/reset') {
        // Start fresh: build a brand-new shop + session + assistant, then close
        // the old MCP connection. Nothing is reset in place — a session is cheap.
        const old = live;
        live = await buildLive();
        activity = [];
        old.placed.take(); // its orders are gone with it
        await old.close().catch(() => undefined);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/api/health') {
        // The one-call health verdict for the live graph, and a deliberately
        // drifted example — the "Graph health" panel toggles between them.
        const initialState = {
          resultIds: [] as string[],
          resultCount: 0,
          activeColor: '',
          selectedDressId: '',
          cartIds: [] as string[],
          cartCount: 0,
          orderCount: 0,
          lastOrderId: '',
          orderStatusMessage: '',
        };
        return send(res, 200, {
          real: checkGraph(dressShopGraph(), { initialState }),
          drifted: checkGraph(driftedDressShopGraph(), { initialState }),
        });
      }
      if (req.method === 'GET' && req.url === '/api/inspect') {
        return send(res, 200, {
          node: session.node,
          version: session.version,
          state: session.state(),
          gaps: session.gaps(),
        });
      }
      if (req.method === 'GET' && req.url === '/api/view') {
        // Everything the storefront renders — the SAME shop instance the agent drives.
        const shopState = shop.state;
        return send(res, 200, {
          node: session.node,
          version: session.version,
          results: shopState.results,
          activeColor: shopState.activeColor,
          selectedDress: shopState.selectedDress,
          cart: shopState.cart,
          orders: shopState.orders.map((order) => ({
            id: order.id,
            total: order.total,
            status: order.status,
            count: order.items.length,
          })),
          lastOrder: shopState.lastOrder ? { id: shopState.lastOrder.id, total: shopState.lastOrder.total } : null,
          orderStatusMessage: shopState.orderStatusMessage,
          gaps: session.gaps().length,
          awaitingConfirmation: assistant.awaitingConfirmation,
          ...(live.happened && { happened: live.happened(), cost: { spent: purse.spent, most: purse.most } }),
          mode: MODE,
        });
      }
      if (req.method === 'POST' && req.url === '/api/app') {
        // The website's buttons — they call the app's OWN handlers, exactly as a
        // human click would. The agent layer sees this motion only through its
        // taps (store subscription + router events); nothing here touches the
        // session directly. Human and agent drive one and the same app.
        const { method, args } = (await readBody(req)) as { method?: string; args?: Record<string, unknown> };
        try {
          if (MODE === 'list' && method) notePress(session, method, args); // so that the one list can say who it was
          switch (method) {
            case 'browseCatalog': shop.browseCatalog(); break;
            case 'search': shop.search(String(args?.['query'] ?? '')); break;
            case 'filterByColor': shop.filterByColor(String(args?.['color'] ?? '')); break;
            case 'openDress': shop.openDress(String(args?.['dressId'] ?? '')); break;
            case 'addToCart': shop.addToCart(); break;
            case 'openCart': shop.openCart(); break;
            case 'checkout': shop.checkout(); break;
            case 'placeOrder': shop.placeOrder(); break;
            case 'openOrders': shop.openOrders(); break;
            case 'checkOrderStatus': shop.checkOrderStatus(String(args?.['orderId'] ?? '')); break;
            case 'navigate': shop.navigate(String(args?.['page'] ?? 'home') as Parameters<typeof shop.navigate>[0]); break;
            default: return send(res, 400, { ok: false, error: 'unknown method' });
          }
          return send(res, 200, { ok: true });
        } catch (error) {
          return send(res, 200, { ok: false, error: String(error instanceof Error ? error.message : error) });
        }
      }
      if (req.method === 'GET' && req.url === '/api/activity') {
        // Polled by the dock while a turn is in flight — the latest line is shown live.
        return send(res, 200, { active: turnActive, steps: activity });
      }
      if (req.method === 'GET' && req.url === '/api/requests') {
        // The still-open input requests — the page's HITL panel polls this.
        return send(res, 200, { open: lab.desk.list() });
      }
      if (req.method === 'POST' && req.url === '/api/request/settle') {
        // Settle one request from the browser. The desk routes the id back to
        // the handle it owns; a refusal (unoffered answer, missing reason) is
        // a 200 with the library's teaching sentence — content, not an error.
        const { id, door, value, reason } = (await readBody(req)) as {
          id?: string;
          door?: string;
          value?: string;
          reason?: string;
        };
        if (typeof id !== 'string' || (door !== 'answer' && door !== 'decline' && door !== 'withdraw')) {
          return send(res, 400, { ok: false, refused: 'settle needs { id, door: answer|decline|withdraw }' });
        }
        return send(res, 200, lab.desk.settle({ id, door, value, reason }));
      }
      if (req.method === 'POST' && req.url === '/api/chat') {
        const { message } = await readBody(req);
        if (typeof message !== 'string' || !message.trim()) {
          return send(res, 400, { error: 'message required' });
        }
        // Bracket commands are the feature lab's, handled BEFORE the model —
        // they are demo triggers, not conversation, and cost no tokens.
        const scene = await lab.handle(message);
        if (scene !== undefined) {
          const opened = scene.request?.snapshot();
          return send(res, 200, {
            type: 'lab',
            lines: scene.lines,
            request: opened
              ? { requestId: opened.ref.requestId, question: opened.question, offered: opened.offered, state: opened.state }
              : null,
          });
        }
        questions.drop();
        untold = placed.take;
        return send(res, 200, questions.show(placed.toldIn(await withActivity(() => assistant.send(message)))));
      }
      if (req.method === 'POST' && req.url === '/api/confirm') {
        const { approved, id } = await readBody(req);
        const instead = questions.take(id);
        if (instead) return send(res, 200, instead);
        untold = placed.take;
        if (approved === true) placed.yes();
        return send(res, 200, questions.show(placed.toldIn(await withActivity(() => assistant.confirm(approved === true)))));
      }
      send(res, 404, { error: 'not found' });
    } catch (error) {
      const message = String(error);
      const credProblem = /api key|authentication|401/i.test(message);
      send(res, credProblem ? 401 : 500, {
        error: untold() + (credProblem ? 'No usable Claude API key — put ANTHROPIC_API_KEY in dress-shop/.env.' : message),
      });
    }
  })();
});

const PORT = Number(process.env['PORT'] ?? 5178);
server.listen(PORT, '127.0.0.1', () => {
  const transport = MODE === 'list' ? `one list, stops after about ${purse.most} dollars` : MODE === 'mcp' ? 'over MCP (real protocol)' : 'direct (in-process, no MCP)';
  console.log(`\n  dress-shop assistant [${transport}] → http://localhost:${PORT}`);
  const scoring = MODE === 'list' ? '' : `  ·  semantic tool-scoring: ${embedder ? 'ON (embedding model)' : 'off (set OPENAI_API_KEY to enable)'}`;
  console.log(`  debugger: /debug${scoring}\n`);
  console.log('  Try: "find me a red floral dress and buy it" — you\'ll be asked to confirm the order.');
  console.log('  The right panel shows live app state and the gap ledger.\n');
});
