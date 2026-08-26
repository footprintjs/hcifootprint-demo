/**
 * The capability axis, tested as a SCENARIO — the generated app has to be a
 * real app (it compiles, its guards are real, its pages are varied), it has to
 * be deterministic, and the fixed task has to survive every point on the axis.
 *
 * Plus the representation-cost derivations, which are pure and need no network:
 * the token column is measured separately (bench/tokenizer.ts) and cached; the
 * CHARACTER column and the composition of every sample are checkable here.
 */
import { describe, expect, it } from 'vitest';
import { buildNavigationGraph } from 'hcifootprint';
import { DressShop } from '../src/app/shop.js';
import { connectShop, project } from '../src/agent-layer/connect.js';
import { DRESS_SHOP_DECLARATION } from '../src/agent-layer/graph.js';
import {
  CAPABILITY_POINTS,
  REAL_PAGE_COUNT,
  capabilityApp,
  generatedPageId,
  navHtml,
} from './capability-app.js';
import {
  flatCatalogRepresentation,
  flatFilteredRepresentation,
  graphRepresentation,
  modeARepresentation,
  oneJourneyToolRepresentation,
} from './representation-cost.js';
import { flatCatalogTools } from './modalities/flat-surface.js';
import { taskById } from './tasks.js';

describe('the generated capability app is a real app', () => {
  it('starts at the REAL app: N_cap = 6 adds nothing at all', () => {
    const app = capabilityApp(REAL_PAGE_COUNT);
    expect(app.generatedPages).toEqual([]);
    expect(JSON.stringify(app.declaration)).toBe(JSON.stringify(DRESS_SHOP_DECLARATION));
    expect(navHtml(app)).toBe('');
  });

  it('refuses a point below the real page count instead of deleting a real page', () => {
    expect(() => capabilityApp(REAL_PAGE_COUNT - 1)).toThrow(/at least 6/);
  });

  it('compiles at every point on the grid, with 2–4 real actions per generated page', () => {
    for (const nCap of CAPABILITY_POINTS) {
      const app = capabilityApp(nCap);
      expect(Object.keys(app.declaration.pages ?? {})).toHaveLength(nCap);
      expect(() => buildNavigationGraph('dress-shop', app.declaration)).not.toThrow();
      for (const pageId of app.generatedPages) {
        const actions = Object.keys(app.declaration.pages![pageId].actions ?? {});
        expect(actions.length).toBeGreaterThanOrEqual(2);
        expect(actions.length).toBeLessThanOrEqual(4);
      }
    }
  });

  it('varies the page shapes rather than repeating one template', () => {
    const app = capabilityApp(30);
    const shapes = new Set(
      app.generatedPages.map((p) => Object.keys(app.declaration.pages![p].actions ?? {}).length),
    );
    expect(shapes.size).toBeGreaterThan(1);
    // and the guards are real: at least one generated action is guarded.
    const guarded = app.generatedPages.flatMap((p) =>
      Object.values(app.declaration.pages![p].actions ?? {}).filter((a) => 'when' in a),
    );
    expect(guarded.length).toBeGreaterThan(0);
  });

  it('is deterministic — same N_cap, byte-identical declaration', () => {
    expect(JSON.stringify(capabilityApp(30).declaration)).toBe(JSON.stringify(capabilityApp(30).declaration));
    expect(generatedPageId(1)).toBe(generatedPageId(1));
    expect(generatedPageId(1)).not.toBe(generatedPageId(2));
  });

  it('never mutates the real declaration it clones from', () => {
    const before = JSON.stringify(DRESS_SHOP_DECLARATION);
    capabilityApp(60);
    expect(JSON.stringify(DRESS_SHOP_DECLARATION)).toBe(before);
  });

  it('keeps the fixed task literally the same task at every point', () => {
    const task = taskById('open-emerald');
    for (const nCap of CAPABILITY_POINTS) {
      const pages = capabilityApp(nCap).declaration.pages!;
      expect(pages['catalog']).toBeDefined();
      expect(pages['product']).toBeDefined();
      expect(Object.keys(pages['catalog'].actions ?? {})).toContain('view-dress');
    }
    expect(task.instruction).toContain('Emerald Satin Wrap');
  });

  it('adds one journey per generated page — the stated modelling assumption', () => {
    const app = capabilityApp(15);
    expect(app.journeyCount).toBe(3 + app.generatedPages.length);
    const bare = capabilityApp(15, { journeyPerPage: false });
    expect(bare.journeyCount).toBe(3);
    // Same pages and the same actions either way: only the flow declaration differs.
    expect(bare.actionCount).toBe(app.actionCount);
    expect(bare.generatedPages).toEqual(app.generatedPages);
  });

  it('adds one nav link per GENERATED page — the only footprint on a rendered page', () => {
    const app = capabilityApp(15);
    const nav = navHtml(app);
    expect((nav.match(/<a /g) ?? []).length).toBe(app.generatedPages.length);
    expect(nav).not.toContain('nav-catalog'); // the real nav already carries the real pages
  });
});

describe('the representation samples are what they claim to be', () => {
  const shop = new DressShop();
  shop.browseCatalog();
  shop.search('');

  it('the graph sample is the tool list PLUS the position slice, and records the split', () => {
    const session = connectShop(new DressShop());
    const rep = graphRepresentation(session);
    expect(rep.parts).toBeDefined();
    expect(rep.parts!.toolList).toBeGreaterThan(0);
    expect(rep.parts!.positionSlice).toBeGreaterThan(0);
    expect(rep.text).toContain('whats_here');
  });

  it('the flat samples carry no guard, no destination and no page structure', () => {
    const rep = flatCatalogRepresentation(DRESS_SHOP_DECLARATION);
    expect(rep.text).not.toContain('"when"');
    expect(rep.text).not.toContain('"goTo"');
    expect(rep.text).not.toContain('"writes"');
    expect(JSON.parse(rep.text)).toHaveLength(flatCatalogTools().length);
  });

  it('flat-filtered is a strict subset of flat-catalog at the same cursor', () => {
    const session = connectShop(new DressShop());
    const all = JSON.parse(flatCatalogRepresentation(DRESS_SHOP_DECLARATION).text) as { name: string }[];
    const here = JSON.parse(flatFilteredRepresentation(DRESS_SHOP_DECLARATION, session).text) as { name: string }[];
    expect(here.length).toBeLessThan(all.length);
    for (const t of here) expect(all.some((a) => a.name === t.name)).toBe(true);
  });
});

describe('the capability curve is a real curve, not an artifact', () => {
  /** Characters — the network-free half of the measurement. */
  function charsAt(nCap: number): Record<string, number> {
    const app = capabilityApp(nCap);
    const bare = capabilityApp(nCap, { journeyPerPage: false });
    const shopAt = new DressShop();
    shopAt.browseCatalog();
    shopAt.search('');
    const state = project(shopAt.state);
    const session = buildNavigationGraph('dress-shop', app.declaration).createSession({ node: 'catalog', state });
    const bareSession = buildNavigationGraph('dress-shop', bare.declaration).createSession({ node: 'catalog', state });
    const modeA = modeARepresentation(session);
    const modeB = graphRepresentation(session);
    return {
      graph: modeB.text.length,
      graphNoJourneys: graphRepresentation(bareSession).text.length,
      flatCatalog: flatCatalogRepresentation(app.declaration).text.length,
      flatFiltered: flatFilteredRepresentation(app.declaration, session).text.length,
      modeA: modeA.text.length,
      modeAToolList: modeA.parts!.toolList,
      modeBToolList: modeB.parts!.toolList,
      positionSlice: modeA.parts!.positionSlice,
      journeyList: modeA.parts!.journeyList,
    };
  }

  const lo = charsAt(6);
  const hi = charsAt(60);

  it('the declared surfaces GROW with capability — the honest half of the result', () => {
    expect(hi.graph).toBeGreaterThan(lo.graph * 3);
    expect(hi.flatCatalog).toBeGreaterThan(lo.flatCatalog * 3);
  });

  it('filtering — not structure — is what stays flat', () => {
    expect(hi.flatFiltered).toBe(lo.flatFiltered);
  });

  it('the graph slope is attributable: with no journey per page it is flat', () => {
    // This is the sensitivity variant's whole job. If this ever stops holding,
    // the reported slope has a second cause and the claim must be re-derived.
    expect(hi.graphNoJourneys).toBe(lo.graphNoJourneys);
  });
});

/**
 * The SAME library, three serving choices — and where each one's growth actually
 * comes from. These are the assertions behind finding 1 in
 * bench/BENCH-FINDINGS.md; if one of them breaks, that write-up is stale.
 *
 * REWRITTEN after the library applied L1 and L2. The two assertions that pinned
 * the journey list GROWING are gone, because the thing they pinned is fixed —
 * they are replaced by their opposites, which is the honest way a benchmark
 * records a fix: the number that used to move is now asserted not to.
 */
describe('three serving choices, and what each one carries', () => {
  function partsAt(nCap: number): {
    modeA: Record<string, number>;
    modeB: Record<string, number>;
    single: Record<string, number>;
  } {
    const app = capabilityApp(nCap);
    const shopAt = new DressShop();
    shopAt.browseCatalog();
    shopAt.search('');
    const session = buildNavigationGraph('dress-shop', app.declaration).createSession({
      node: 'catalog',
      state: project(shopAt.state),
    });
    return {
      modeA: modeARepresentation(session).parts!,
      modeB: graphRepresentation(session).parts!,
      single: oneJourneyToolRepresentation(session).parts!,
    };
  }

  const lo = partsAt(6);
  const hi = partsAt(60);

  it("Mode A's tool channel does not grow at all — it carries the cursor, not the app", () => {
    expect(hi.modeA.toolList).toBe(lo.modeA.toolList);
  });

  it("Mode B's tool channel carries every declared journey, standing anywhere", () => {
    expect(hi.modeB.toolList).toBeGreaterThan(lo.modeB.toolList * 9);
  });

  it('one generic journey tool: the same channel, and it does NOT grow (library L2)', () => {
    expect(hi.single.toolList).toBe(lo.single.toolList);
    // …and at the top of the axis it is a fraction of the per-journey array.
    expect(hi.single.toolList).toBeLessThan(hi.modeB.toolList / 10);
  });

  it('the journey list inside whats_here no longer grows either (library L1)', () => {
    // It used to be 100% of the position slice's growth: 382 → 8,651 bytes,
    // every turn, listing flows that could not be started from this cursor. The
    // list is now scoped to the journeys enterable HERE.
    expect(hi.modeA.journeyList).toBe(lo.modeA.journeyList);
  });

  it('and what remains of the position slice moves by ONE byte, which is the omission count', () => {
    // The disclosure carries `journeysElsewhere: n` — 1 elsewhere at N_cap 6, 55
    // at N_cap 60 — so the slice differs by the digits of that count and nothing
    // else. A scoped list that did not say what it omitted would be a byte
    // cheaper and a lie.
    expect(hi.modeA.positionSlice - lo.modeA.positionSlice).toBe(1);
  });

  it('all three serve the same result-channel block — the tool channel is the only difference', () => {
    expect(hi.modeA.positionSlice).toBe(hi.modeB.positionSlice);
    expect(hi.single.positionSlice).toBe(hi.modeB.positionSlice);
    expect(hi.modeA.journeyList).toBe(hi.modeB.journeyList);
    expect(hi.single.journeyList).toBe(hi.modeB.journeyList);
  });

  it('serves per-edge tools for THIS page — the same membership flat-filtered computes', () => {
    const shopAt = new DressShop();
    const session = connectShop(shopAt);
    const tools = JSON.parse(modeARepresentation(session).text)['tools'] as { name: string }[];
    const fireable = session.available().edges.map((e) => e.affordanceId);
    expect(tools.length).toBe(fireable.length);
    for (const t of tools) {
      expect(fireable.some((id) => t.name.endsWith(id))).toBe(true);
    }
  });
});
