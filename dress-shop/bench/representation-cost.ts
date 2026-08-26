/**
 * REPRESENTATION COST — what each modality costs to TELL a model, per turn,
 * measured with the model's own tokenizer and no model in the loop.
 *
 * The paid scale study answers "what did a run cost". This answers the prior
 * question: "what does the interface cost before the agent does anything". It
 * is deterministic, it spends no inference budget, and it is the only way to
 * get a curve dense enough to read a slope off.
 *
 * TWO AXES, DELIBERATELY SEPARATE.
 *
 *   DISTRACTOR (bench/scale-catalog.ts) — grow the RECORDS: 10 → 500 dresses,
 *   same six pages, same actions. The app gains data, not capability.
 *
 *   CAPABILITY (bench/capability-app.ts) — grow the PAGES and ACTION GROUPS:
 *   6 → 60 pages, each with real guarded actions, same catalog, same task. The
 *   app gains capability, not data.
 *
 * Keeping them apart is what makes the claim honest. A declared surface is flat
 * against distractors almost by construction and CANNOT be flat against
 * capability — it has strictly more to declare. Reporting one curve as "how it
 * scales" would be picking the axis that cannot lose.
 *
 * THE UNIT: ONE TURN'S SURFACE, AT A FIXED POSITION. For every modality, at the
 * catalog page (where the fixed task acts), the bytes that would reach the model:
 *
 *   hcifootprint   the fixed tool list + one whats_here result (Mode B serves
 *                  disclosure on the result channel, so both halves count)
 *   hcifootprint-one-journey-tool
 *                  THE SAME MODE B, with the library's `journeyTools: 'single'`
 *                  option: one generic journey tool instead of one per declared
 *                  journey, everything else identical. It exists because this
 *                  bench found that 85% of Mode B's tool array was two authored
 *                  constants repeated once per journey — the option is the
 *                  library's answer, and this row is what it actually bought.
 *   hcifootprint-mode-a
 *                  THE SAME LIBRARY, ITS OTHER SERVING MODE: per-edge tools for
 *                  the CURRENT position (`session.toMCPTools()`), plus the same
 *                  result-channel block. See MODE_A below — this row exists
 *                  because "what does hcifootprint cost" has two answers and
 *                  reporting only the eager one would have been a measurement of
 *                  one serving choice reported as a property of the library.
 *   flat-catalog   every declared action as name+description+schema
 *   flat-filtered  the same, narrowed to what can fire here
 *   dom-dump       the rendered page, reader-mode
 *   ax-tree        the same page's pruned accessibility tree, from a real browser
 *
 * WHAT IS NOT COMPARABLE, said plainly. Across AXES the DOM and AX numbers come
 * from different renderers (the real storefront SPA on the distractor axis; the
 * storefront's catalog plus the generated capability nav on the capability
 * axis). Within an axis every modality sees the same app at the same cursor, so
 * SLOPES are comparable and that is what is claimed. Cross-axis absolute values
 * are not, and nothing here reports them as if they were.
 */
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildNavigationGraph, serveToAgent } from 'hcifootprint';
import type { Session } from 'hcifootprint';
import { loadDotEnv } from '../src/chatbot/env.js';
import { DressShop } from '../src/app/shop.js';
import { connectShop, project } from '../src/agent-layer/connect.js';
import { DRESS_SHOP_DECLARATION } from '../src/agent-layer/graph.js';
import { makeCatalog } from './scale-catalog.js';
import { capabilityApp, navHtml, CAPABILITY_POINTS, type CapabilityApp } from './capability-app.js';
import { StorefrontView, stripHtml } from './modalities/render-html.js';
import { CHROMIUM_EXECUTABLE, pruneSnapshot } from './modalities/ax-tree.js';
import { startShopHost } from './web-host.js';
import { flatCatalogTools, filterToFireable, flatToolWire, type FlattenableDeclaration } from './modalities/flat-surface.js';
import { tokenCounter, TOKENIZER_MODEL, type TokenCounter } from './tokenizer.js';
import { RESULTS_DIR } from './config.js';

/** The distractor grid — exactly the catalog sizes the manifest already hashes. */
export const DISTRACTOR_POINTS = [10, 50, 100, 200, 250, 500] as const;

/**
 * THE LIBRARY'S OTHER SERVING MODE — position-scoped tools, and a real one.
 *
 * `serveToAgent` (Mode B) freezes ONE tool per declared journey for the life of
 * the conversation; `session.toMCPTools()` (Mode A) emits one tool per edge
 * available AT THE CURSOR and is regenerated every call, collapsing to a single
 * journey's fireable steps plus escape tools while a frame is open
 * (hcifootprint src/traverse/session.ts:4849, src/serve/mcp.ts:42). Both are
 * public, shipped surfaces of the same session.
 *
 * They buy opposite things, which is why BOTH are measured and neither is
 * called the corrected one: Mode B is byte-stable, so every prompt-cache tier
 * survives a turn and any plain MCP host can serve it; Mode A is position-sized,
 * and pays for it with a tool-set change per turn (a full cache bust, and a host
 * that supports tools/list_changed). The eager curve is what the app the demo
 * actually ships costs. The lazy curve is what the same app costs served the
 * other way.
 */
export const MODE_A = 'hcifootprint-mode-a' as const;

/**
 * THE THIRD SERVING CHOICE — Mode B with one generic journey tool.
 *
 * `serveToAgent(session, { journeyTools: 'single' })`, shipped in the library as
 * an OPT-IN after this bench measured where Mode B's tool array actually goes:
 * at 57 declared journeys, 85% of 79,199 bytes was two authored constants
 * repeated 57 times. The mode keeps everything Mode B buys — one frozen array
 * for the life of the conversation, no `tools/list_changed`, plain-MCP
 * serveable — and stops the array depending on how many journeys the app
 * declares.
 *
 * WHAT THIS ROW DOES NOT MEASURE, and it must travel with the number: whether a
 * model SELECTS as well from one generic tool plus a list as it does from N
 * named, described tools. That is a task-grid question (D2's instrument), not a
 * tokenizer one. This axis measures bytes; it has never measured behaviour.
 */
export const ONE_JOURNEY_TOOL = 'hcifootprint-one-journey-tool' as const;

/** The seven modalities, in reporting order. */
export const COST_MODALITIES = [
  'hcifootprint',
  ONE_JOURNEY_TOOL,
  MODE_A,
  'flat-catalog',
  'flat-filtered',
  'dom-dump',
  'ax-tree',
] as const;

/**
 * A SENSITIVITY VARIANT, not a modality anyone ships. Same generated pages and
 * the same generated actions, but the pages contribute no journeys — so Mode B's
 * tool list stays at the real app's three. It exists to answer the obvious
 * challenge to the capability curve: is the graph's growth the CAPABILITY, or
 * the modelling choice to declare a flow per page? Reporting the curve without
 * this row would leave that unanswerable.
 */
export const CAPABILITY_VARIANT = 'hcifootprint-no-extra-journeys' as const;
export type CostModality = (typeof COST_MODALITIES)[number] | typeof CAPABILITY_VARIANT;

export interface CostRow {
  /** 'distractor' (records grow) or 'capability' (pages/actions grow). */
  readonly axis: 'distractor' | 'capability';
  /** Catalog size N on the distractor axis; total page count N_cap on the capability axis. */
  readonly n: number;
  readonly modality: CostModality;
  readonly chars: number;
  /** Tokens under the ruler model's own tokenizer, or null when it was unavailable. */
  readonly tokens: number | null;
  readonly tokenizerModel: string;
  /** What the sample consists of — so a number can be re-derived, not just trusted. */
  readonly sample: string;
  /** Declared-surface size at this point (constant on the distractor axis). */
  readonly actions: number;
  readonly journeys: number;
  readonly pages: number;
  /** Present when a modality could not be measured at this point. */
  readonly unavailable?: string;
  /** For a two-part surface (tool list + position slice), the split in chars. */
  readonly parts?: Readonly<Record<string, number>>;
}

/** One modality's representation, as the exact text a model would be sent. */
export interface Representation {
  readonly modality: CostModality;
  readonly text: string;
  readonly sample: string;
  readonly parts?: Readonly<Record<string, number>>;
}

// ── The five representations ────────────────────────────────────────────────

/**
 * The result-channel half, served identically to both hcifootprint rows: one
 * `whats_here` call at the measurement page.
 *
 * Mode A hosts get this same block — it is a projection of public Session
 * methods (contextBrief / available / availableJourneys / groundTruth), not a
 * Mode B privilege. Serving both rows the SAME block is deliberate and
 * conservative: it leaves the tool channel as the only difference between them,
 * and a Mode A host that hand-rolled a leaner context block would score BELOW
 * the number reported here, never above it.
 */
function whatsHereAt(session: Session): Record<string, unknown> {
  const port = serveToAgent(session, { source: 'agent' });
  const whatsHere = port.tools().find((t) => t.name.endsWith('.whats_here'));
  return whatsHere ? (port.call(whatsHere.name, {}) as Record<string, unknown>) : {};
}

/**
 * The two-part split every hcifootprint row records.
 *
 * `journeyList` is a SUBSET of `positionSlice` and is broken out because the two
 * halves grow for two different reasons: the tool list grows because Mode B
 * mints a tool per declared journey, and the position slice grows because
 * `whats_here` lists every declared journey whether or not its entry is
 * available here. A single "it grew" number cannot tell those apart, and they
 * have different fixes.
 */
function graphParts(tools: unknown, here: Record<string, unknown>): Record<string, number> {
  return {
    toolList: JSON.stringify(tools).length,
    positionSlice: JSON.stringify(here).length,
    journeyList: JSON.stringify(here['journeys'] ?? []).length,
  };
}

/**
 * Mode B's per-turn surface: the fixed tool list plus one whats_here result.
 * Both halves count — Mode B deliberately moves disclosure OFF the tool channel
 * and onto the result channel, so measuring only the tool list would flatter it.
 * `parts` records the split, because which half grows is the whole question.
 */
export function graphRepresentation(
  session: Session,
  modality: CostModality = 'hcifootprint',
  journeyTools: 'per-journey' | 'single' = 'per-journey',
): Representation {
  const port = serveToAgent(session, { source: 'agent', journeyTools });
  const tools = port.tools();
  const whatsHere = tools.find((t) => t.name.endsWith('.whats_here'));
  const here = whatsHere ? (port.call(whatsHere.name, {}) as Record<string, unknown>) : {};
  return {
    modality,
    text: JSON.stringify({ tools, whats_here: here }),
    sample:
      journeyTools === 'single'
        ? 'tools/list (ONE generic journey tool) + one whats_here result at the measurement page'
        : 'tools/list + one whats_here result at the measurement page',
    parts: graphParts(tools, here),
  };
}

/**
 * Mode B served with the library's single-journey-tool option — the same result
 * channel, the same cache contract, one tool where there were N.
 *
 * Deliberately the SAME function as the row above with one option flipped: if
 * these two rows ever stop differing only in the tool channel, the comparison
 * has stopped being about the option.
 */
export function oneJourneyToolRepresentation(session: Session): Representation {
  return graphRepresentation(session, ONE_JOURNEY_TOOL, 'single');
}

/**
 * Mode A's per-turn surface: the SAME result-channel block, over the tool list
 * the library emits for the current position.
 *
 * `session.toMCPTools()` is regenerated per call and carries only the edges
 * available at the cursor — so a page the agent is not standing on contributes
 * nothing to the tool channel. What it costs instead is stated on MODE_A above
 * and must travel with any number taken from this row.
 */
export function modeARepresentation(session: Session): Representation {
  const tools = session.toMCPTools();
  const here = whatsHereAt(session);
  return {
    modality: MODE_A,
    text: JSON.stringify({ tools, whats_here: here }),
    sample: 'per-edge tools for the current position (session.toMCPTools) + the same whats_here result',
    parts: graphParts(tools, here),
  };
}

export function flatCatalogRepresentation(declaration: FlattenableDeclaration): Representation {
  return {
    modality: 'flat-catalog',
    text: JSON.stringify(flatToolWire(flatCatalogTools(declaration))),
    sample: 'every declared action as name + description + input schema',
  };
}

export function flatFilteredRepresentation(declaration: FlattenableDeclaration, session: Session): Representation {
  const offered = session.available().edges.map((e) => e.affordanceId);
  const tools = filterToFireable(flatCatalogTools(declaration), offered);
  return {
    modality: 'flat-filtered',
    text: JSON.stringify(flatToolWire(tools)),
    sample: 'the fireable-here subset of the same flat list',
  };
}

// ── The browser half (ax-tree) ──────────────────────────────────────────────

/** Serve one HTML document on an ephemeral port — the capability axis's page host. */
async function serveHtml(html: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>dress shop</title></head><body>\n${html}\n</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** The pruned accessibility tree of a page, from a real headless browser. */
async function snapshotAx(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  url: string,
  settleMs: number,
): Promise<string> {
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(settleMs);
    const snap = await (page as unknown as { _snapshotForAI: () => Promise<{ full: string }> })._snapshotForAI();
    return pruneSnapshot(snap.full);
  } finally {
    await page.close().catch(() => undefined);
  }
}

// ── The two axes ────────────────────────────────────────────────────────────

/** A shop and session parked on the catalog with all results showing. */
function catalogSession(catalog?: readonly { id: string }[]): { shop: DressShop; session: Session } {
  const shop = new DressShop(catalog as never);
  const session = connectShop(shop);
  shop.browseCatalog();
  shop.search(''); // the full catalog is showing — the perception under test
  return { shop, session };
}

async function measureRow(
  rep: Representation,
  counter: TokenCounter,
  base: Omit<CostRow, 'modality' | 'chars' | 'tokens' | 'sample'>,
): Promise<CostRow> {
  let tokens: number | null = null;
  let unavailable: string | undefined;
  try {
    tokens = await counter.count(rep.text);
  } catch (error) {
    unavailable = `tokens unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }
  return {
    ...base,
    modality: rep.modality,
    chars: rep.text.length,
    tokens,
    sample: rep.sample,
    ...(rep.parts ? { parts: rep.parts } : {}),
    ...(unavailable ? { unavailable } : {}),
  };
}

/** DISTRACTOR axis: the real app, catalog size N, everything else fixed. */
export async function measureDistractorAxis(
  counter: TokenCounter,
  browser: Awaited<ReturnType<typeof chromium.launch>> | null,
  log: (line: string) => void,
): Promise<CostRow[]> {
  const rows: CostRow[] = [];
  const declaredActions = flatCatalogTools().length;
  const base = {
    axis: 'distractor' as const,
    tokenizerModel: TOKENIZER_MODEL,
    actions: declaredActions,
    journeys: Object.keys(DRESS_SHOP_DECLARATION.journeys).length,
    pages: Object.keys(DRESS_SHOP_DECLARATION.pages).length,
  };

  for (const n of DISTRACTOR_POINTS) {
    const catalog = makeCatalog(n);
    const { shop, session } = catalogSession(catalog);
    const view = new StorefrontView(shop);
    view.goto('/dresses');

    const reps: Representation[] = [
      graphRepresentation(session),
      oneJourneyToolRepresentation(session),
      modeARepresentation(session),
      flatCatalogRepresentation(DRESS_SHOP_DECLARATION),
      flatFilteredRepresentation(DRESS_SHOP_DECLARATION, session),
      { modality: 'dom-dump', text: view.html(), sample: 'the rendered catalog page, reader-mode HTML' },
    ];

    if (browser) {
      const host = await startShopHost(shop);
      try {
        const ax = await snapshotAx(browser, host.url, 400);
        reps.push({ modality: 'ax-tree', text: ax, sample: "the same page's pruned accessibility tree (real browser)" });
      } finally {
        await host.close().catch(() => undefined);
      }
    }

    for (const rep of reps) rows.push(await measureRow(rep, counter, { ...base, n }));
    if (!browser) {
      rows.push({
        ...base, n, modality: 'ax-tree', chars: 0, tokens: null,
        sample: "the same page's pruned accessibility tree (real browser)",
        unavailable: 'no headless browser available on this machine',
      });
    }
    log(`  distractor N=${n}: ${rows.filter((r) => r.n === n && r.axis === 'distractor').length} modalities measured`);
  }
  return rows;
}

/**
 * CAPABILITY axis: the real app plus generated pages, catalog and task fixed.
 *
 * The rendered page is the real catalog page PLUS the nav the extra pages add —
 * the only place other pages show up on a page you are standing on. That
 * asymmetry (a declared surface carries every action; a rendered page carries
 * one link per destination) is the finding, not a flaw in the measurement.
 */
export async function measureCapabilityAxis(
  counter: TokenCounter,
  browser: Awaited<ReturnType<typeof chromium.launch>> | null,
  log: (line: string) => void,
): Promise<CostRow[]> {
  const rows: CostRow[] = [];

  for (const nCap of CAPABILITY_POINTS) {
    const app: CapabilityApp = capabilityApp(nCap);
    const base = {
      axis: 'capability' as const,
      n: nCap,
      tokenizerModel: TOKENIZER_MODEL,
      actions: app.actionCount,
      journeys: app.journeyCount,
      pages: nCap,
    };

    // The graph and its session: the generated app, cursor on the real catalog,
    // seeded from the real shop's state so the fixed task is literally unchanged.
    const shop = new DressShop();
    shop.browseCatalog();
    shop.search('');
    const graph = buildNavigationGraph('dress-shop', app.declaration);
    const session = graph.createSession({ node: 'catalog', state: project(shop.state) });

    const view = new StorefrontView(shop);
    view.goto('/dresses');
    const domHtml = stripHtml(`${view.html()}\n${navHtml(app)}`);

    // The sensitivity variant: identical pages and actions, no journey per page.
    const bare = capabilityApp(nCap, { journeyPerPage: false });
    const bareSession = buildNavigationGraph('dress-shop', bare.declaration).createSession({
      node: 'catalog',
      state: project(shop.state),
    });

    const reps: Representation[] = [
      graphRepresentation(session),
      oneJourneyToolRepresentation(session),
      modeARepresentation(session),
      graphRepresentation(bareSession, CAPABILITY_VARIANT),
      flatCatalogRepresentation(app.declaration as FlattenableDeclaration),
      flatFilteredRepresentation(app.declaration as FlattenableDeclaration, session),
      { modality: 'dom-dump', text: domHtml, sample: 'the real catalog page plus one nav link per generated page' },
    ];

    if (browser) {
      const host = await serveHtml(domHtml);
      try {
        const ax = await snapshotAx(browser, host.url, 150);
        reps.push({ modality: 'ax-tree', text: ax, sample: "the same page's pruned accessibility tree (real browser)" });
      } finally {
        await host.close().catch(() => undefined);
      }
    } else {
      rows.push({
        ...base, modality: 'ax-tree', chars: 0, tokens: null,
        sample: "the same page's pruned accessibility tree (real browser)",
        unavailable: 'no headless browser available on this machine',
      });
    }

    for (const rep of reps) {
      // The variant measures a DIFFERENT declaration, so it gets that
      // declaration's counters. Filing it under the full app's journey count
      // said "57 journeys served in 9185 characters", which is not what was
      // measured and is exactly the number a reader would try to re-derive.
      const rowBase =
        rep.modality === CAPABILITY_VARIANT
          ? { ...base, actions: bare.actionCount, journeys: bare.journeyCount }
          : base;
      rows.push(await measureRow(rep, counter, rowBase));
    }
    log(`  capability N_cap=${nCap}: ${app.actionCount} actions, ${app.journeyCount} journeys`);
  }
  return rows;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

export const DISTRACTOR_FILE = join(RESULTS_DIR, 'representation-cost.jsonl');
export const CAPABILITY_FILE = join(RESULTS_DIR, 'capability-scale.jsonl');

async function main(): Promise<void> {
  loadDotEnv();
  mkdirSync(RESULTS_DIR, { recursive: true });

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({ executablePath: CHROMIUM_EXECUTABLE });
  } catch {
    console.warn('  (no headless browser — ax-tree rows will be recorded as unavailable rather than guessed)');
  }

  const counter = tokenCounter();
  const log = (line: string): void => console.log(line);
  console.log('\n  representation cost — deterministic, no model in the loop\n');

  try {
    const distractor = await measureDistractorAxis(counter, browser, log);
    const capability = await measureCapabilityAxis(counter, browser, log);

    for (const [file, rows] of [
      [DISTRACTOR_FILE, distractor],
      [CAPABILITY_FILE, capability],
    ] as const) {
      rmSync(file, { force: true });
      writeFileSync(file, '', 'utf8');
      for (const row of rows) appendFileSync(file, JSON.stringify(row) + '\n', 'utf8');
    }

    const { hits, misses } = counter.stats();
    console.log(`\n  wrote ${distractor.length} distractor rows → ${DISTRACTOR_FILE}`);
    console.log(`  wrote ${capability.length} capability rows → ${CAPABILITY_FILE}`);
    console.log(`  tokenizer: ${hits} cached, ${misses} counted on the wire`);
    console.log('  table: npx tsx bench/representation-report.ts\n');
  } finally {
    counter.flush();
    await browser?.close().catch(() => undefined);
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
