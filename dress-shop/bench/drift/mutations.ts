/**
 * D3 — THE MUTATION CORPUS.
 *
 * Drift is what happens when the app moves and the declared graph does not (or
 * the other way round). To measure whether the library's checkers CATCH drift
 * you need drift you planted yourself, so this file generates it: each mutant is
 * the real declaration and the real wiring with exactly ONE thing changed.
 *
 * Nothing here is hand-written per mutant. The generator walks the shipped
 * declaration (`DRESS_SHOP_DECLARATION`) and emits every mutation each class
 * applies to — every handler, every guarded action, every routed page — so the
 * corpus grows with the app instead of going stale beside it.
 *
 * SIX CLASSES, and one of them is in the corpus BECAUSE it is expected to be
 * missed:
 *
 *   handler-removed       the app dropped a handler the graph still declares
 *   page-removed          the app no longer renders a page the graph routes to
 *   guard-key-changed     the guard reads state nothing produces
 *   guard-value-changed   right key, wrong constant — still satisfiable, so no
 *                         static check can prove it dead
 *   effect-write-missing  the graph declares a write the handler never makes
 *   effect-wrong-value    THE BLIND SPOT. The handler writes the declared KEYS
 *                         with the WRONG VALUES. `effectVerified` asks whether
 *                         the declared keys moved, never whether they moved to
 *                         the right thing, so the library is expected to say
 *                         "verified" about a genuinely broken app. The paper
 *                         reports that honestly, which it can only do if the
 *                         case is in the corpus.
 *
 * `expectedCatch` records the PRIOR, and is never used to score a run — the
 * scorer reads only what the checkers actually said. It exists so a test can
 * fail if the blind spot silently closes (or opens wider).
 */
import { DRESS_SHOP_DECLARATION, type DressShopDeclaration } from '../../src/agent-layer/graph.js';
import type { ConnectMutation } from '../../src/agent-layer/connect.js';
import type { DressShop, Page } from '../../src/app/shop.js';
import type { ActionHandler } from 'hcifootprint';

export const MUTATION_CLASSES = [
  'handler-removed',
  'page-removed',
  'guard-key-changed',
  'guard-value-changed',
  'effect-write-missing',
  'effect-wrong-value',
] as const;
export type MutationClass = (typeof MUTATION_CLASSES)[number];

/** Which checker the corpus EXPECTS to see this class (a prior, never a score). */
export type ExpectedCatch = 'lint' | 'runtime' | 'none';

export interface Mutation {
  readonly id: string;
  readonly class: MutationClass;
  /** The action or page the mutation is about. */
  readonly target: string;
  /** One plain sentence: what drifted. */
  readonly description: string;
  /** The declaration this variant compiles (a clone; the shipped one is never touched). */
  readonly declaration: DressShopDeclaration;
  /** How the app is wired differently (inert for graph-only mutations). */
  readonly wiring: (shop: DressShop) => ConnectMutation;
  readonly expectedCatch: ExpectedCatch;
}

type AnyRecord = Record<string, unknown>;

/** A deep clone of the shipped declaration — mutate this, never the original. */
function clone(): DressShopDeclaration {
  return structuredClone(DRESS_SHOP_DECLARATION) as DressShopDeclaration;
}

/** Every action in the declaration as {qualified id, page, def}. Root actions carry page null. */
function actions(declaration: DressShopDeclaration): Array<{ id: string; leaf: string; page: string | null; def: AnyRecord }> {
  const rows: Array<{ id: string; leaf: string; page: string | null; def: AnyRecord }> = [];
  const pages = (declaration as unknown as { pages: Record<string, { actions?: AnyRecord }> }).pages;
  for (const [page, node] of Object.entries(pages)) {
    for (const [leaf, def] of Object.entries(node.actions ?? {})) {
      rows.push({ id: `${page}.${leaf}`, leaf, page, def: def as AnyRecord });
    }
  }
  const root = (declaration as unknown as { actions?: AnyRecord }).actions ?? {};
  for (const [leaf, def] of Object.entries(root)) {
    rows.push({ id: leaf, leaf, page: null, def: def as AnyRecord });
  }
  return rows;
}

/** Reach into a cloned declaration for the same action row. */
function actionIn(declaration: DressShopDeclaration, id: string): AnyRecord {
  const row = actions(declaration).find((a) => a.id === id);
  if (!row) throw new Error(`bench/drift: no action '${id}' in the declaration.`);
  return row.def;
}

const NO_WIRING = (): ConnectMutation => ({});

/**
 * (e2) The right keys, the wrong values. Each entry replaces one handler with a
 * DIFFERENT real app operation that writes exactly the keys the graph declares —
 * so the declaration is satisfied to the letter and violated in substance.
 */
const WRONG_VALUE_HANDLERS: Readonly<Record<string, { note: string; handler: (shop: DressShop) => ActionHandler }>> = {
  'catalog.search-dresses': {
    note: 'searches for the wrong thing: every query is answered with the blue dresses',
    handler: (shop) => () => shop.search('blue'),
  },
  'catalog.filter-by-color': {
    note: 'ignores the requested colour and always filters to blue',
    handler: (shop) => () => shop.filterByColor('blue'),
  },
  'catalog.view-dress': {
    note: 'opens the wrong dress: every id resolves to d1',
    handler: (shop) => () => shop.openDress('d1'),
  },
  'orders.check-order-status': {
    note: 'looks up the wrong order: every id is answered as ord-999',
    handler: (shop) => () => shop.checkOrderStatus('ord-999'),
  },
};

/** The whole corpus, generated from the shipped declaration. Deterministic and ordered. */
export function mutationCorpus(): Mutation[] {
  const shipped = DRESS_SHOP_DECLARATION;
  const rows = actions(shipped);
  const out: Mutation[] = [];

  // (a) the app dropped a handler the graph still declares
  for (const action of rows) {
    out.push({
      id: `handler-removed/${action.id}`,
      class: 'handler-removed',
      target: action.id,
      description: `the app no longer wires '${action.id}', but the graph still declares it`,
      declaration: shipped,
      wiring: () => ({ omitHandlers: [action.id] }),
      expectedCatch: 'runtime',
    });
  }

  // (b) the app no longer renders a page the graph routes to
  const routedPages = [
    ...new Set(rows.map((a) => a.def['goTo']).filter((page): page is string => typeof page === 'string')),
  ].sort();
  for (const page of routedPages) {
    out.push({
      id: `page-removed/${page}`,
      class: 'page-removed',
      target: page,
      description: `the app no longer renders '${page}' — nothing mounts there and no arrival is ever confirmed, while the graph still routes to it`,
      declaration: shipped,
      wiring: () => ({ blockPages: [page as Page] }),
      expectedCatch: 'runtime',
    });
  }

  // (c) the guard now reads state nothing produces
  for (const action of rows) {
    const guard = action.def['when'] as AnyRecord | undefined;
    if (!guard) continue;
    for (const key of Object.keys(guard)) {
      const declaration = clone();
      const target = actionIn(declaration, action.id);
      const when = { ...(target['when'] as AnyRecord) };
      when[`${key}Renamed`] = when[key];
      delete when[key];
      target['when'] = when;
      out.push({
        id: `guard-key-changed/${action.id}/${key}`,
        class: 'guard-key-changed',
        target: action.id,
        description: `'${action.id}' is now gated on '${key}Renamed', which nothing in the app produces`,
        declaration,
        wiring: NO_WIRING,
        expectedCatch: 'lint',
      });
    }
  }

  // (d) right key, wrong constant — still satisfiable, so no static check can prove it dead
  for (const action of rows) {
    const guard = action.def['when'] as Record<string, AnyRecord> | undefined;
    if (!guard) continue;
    for (const [key, condition] of Object.entries(guard)) {
      const declaration = clone();
      const target = actionIn(declaration, action.id);
      const when = structuredClone(target['when'] as Record<string, AnyRecord>);
      // The constant must be one the app never reaches, or the mutation is a
      // no-op the corpus would be lying about. `ne: ''` inverted stays true for
      // every real value, so it becomes an equality against a value nothing holds.
      const [op] = Object.keys(condition);
      when[key] = op === 'gt' ? { gt: 999 } : { eq: 'no-such-value' };
      target['when'] = when;
      out.push({
        id: `guard-value-changed/${action.id}/${key}`,
        class: 'guard-value-changed',
        target: action.id,
        description: `'${action.id}' still reads '${key}' but against a constant the app never reaches (${JSON.stringify(when[key])})`,
        declaration,
        wiring: NO_WIRING,
        expectedCatch: 'runtime',
      });
    }
  }

  // (e1) the graph declares a write the handler never makes
  for (const action of rows) {
    const writes = action.def['writes'] as string[] | undefined;
    if (!writes || writes.length === 0) continue;
    const declaration = clone();
    const target = actionIn(declaration, action.id);
    target['writes'] = [...writes, 'ghostKey'];
    // A write no guard reads would only be an advisory note; gating a real
    // action on it makes the declaration a claim the app must actually meet.
    const consumer = actionIn(declaration, 'orders.check-order-status');
    consumer['when'] = { ...(consumer['when'] as AnyRecord), ghostKey: { ne: '' } };
    out.push({
      id: `effect-write-missing/${action.id}`,
      class: 'effect-write-missing',
      target: action.id,
      description: `the graph says '${action.id}' writes 'ghostKey'; the handler never does`,
      declaration,
      wiring: NO_WIRING,
      expectedCatch: 'runtime',
    });
  }

  // (e2) THE BLIND SPOT: right keys, wrong values
  for (const [id, spec] of Object.entries(WRONG_VALUE_HANDLERS)) {
    out.push({
      id: `effect-wrong-value/${id}`,
      class: 'effect-wrong-value',
      target: id,
      description: `'${id}' ${spec.note} — it writes exactly the keys the graph declares, with wrong values`,
      declaration: shipped,
      wiring: (shop) => ({ overrideHandlers: { [id]: spec.handler(shop) } }),
      expectedCatch: 'none',
    });
  }

  return out;
}

/** Corpus size per class — used by the manifest and the report header. */
export function corpusShape(): Record<MutationClass, number> {
  const shape = Object.fromEntries(MUTATION_CLASSES.map((c) => [c, 0])) as Record<MutationClass, number>;
  for (const mutation of mutationCorpus()) shape[mutation.class]++;
  return shape;
}
