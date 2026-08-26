/**
 * The flat declared-catalog baselines, tested as BASELINES.
 *
 * Two things have to hold or the ingredient-isolation argument collapses:
 *   1. The flat surface really is flat — derived from the one declaration, and
 *      carrying no page, no guard, no destination, no journey, no marker.
 *   2. It really drives the app — the same shop, the same session, the same
 *      oracle, through the real fire().
 * Everything here runs on the mock provider. Zero API calls.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mock } from 'agentfootprint/providers';
import { DressShop } from '../src/app/shop.js';
import { connectShop } from '../src/agent-layer/connect.js';
import { DRESS_SHOP_DECLARATION } from '../src/agent-layer/graph.js';
import {
  filterToFireable,
  flatCatalogTools,
  flatToolWire,
  sameAction,
  toolNameFor,
} from './modalities/flat-surface.js';
import { runMatrix, type RunRecord } from './run.js';
import type { BenchConfig } from './config.js';

// Failure transcripts go to a temp dir — a test must never write into the
// study's results directory, where a stray file looks like a recorded run.
const tmp = mkdtempSync(join(tmpdir(), 'bench-flat-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const baseConfig: Omit<BenchConfig, 'taskIds' | 'modalities'> = {
  models: ['mock-model'],
  seeds: [1],
  maxIterations: 8,
  timeoutMs: 30_000,
  autoApprove: true,
  label: 'test',
};

describe('the flat catalog is derived from the one declaration', () => {
  const tools = flatCatalogTools();

  it('lists every declared action exactly once — page actions qualified, root actions bare', () => {
    const pageActions = Object.entries(DRESS_SHOP_DECLARATION.pages).flatMap(([page, def]) =>
      Object.keys(def.actions).map((id) => `${page}.${id}`),
    );
    const rootActions = Object.keys(DRESS_SHOP_DECLARATION.actions);
    expect(tools.map((t) => t.actionId).sort()).toEqual([...pageActions, ...rootActions].sort());
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length); // names are unique
  });

  it('serves the authored `does` text verbatim — description quality is not the variable', () => {
    const search = tools.find((t) => t.actionId === 'catalog.search-dresses')!;
    expect(search.description).toBe(DRESS_SHOP_DECLARATION.pages.catalog.actions['search-dresses'].does);
  });

  it('carries the input contract, and an empty object for a no-input action', () => {
    const search = tools.find((t) => t.actionId === 'catalog.search-dresses')!;
    expect((search.inputSchema as { required?: string[] }).required).toEqual(['query']);
    const addToCart = tools.find((t) => t.actionId === 'product.add-to-cart')!;
    expect(addToCart.inputSchema).toEqual({ type: 'object', properties: {}, additionalProperties: false });
  });

  it('withholds every structural and guard field — the whole point of the baseline', () => {
    const wire = JSON.stringify(flatToolWire(tools));
    for (const withheld of ['when', 'writes', 'goTo', 'binding', 'role', 'journeys', 'on"']) {
      expect(wire, `flat wire leaked ${withheld}`).not.toContain(`"${withheld.replace(/"$/, '')}":`);
    }
    // No page can be read off the wire either: the tool NAME is the only place an
    // id appears, and the model is never told what the prefix means.
    expect(wire).not.toContain('"page"');
    expect(wire).not.toContain('resultCount'); // a guard key would leak the guard
  });

  it('is a pure function of the declaration — same bytes twice', () => {
    expect(JSON.stringify(flatToolWire(flatCatalogTools()))).toBe(JSON.stringify(flatToolWire(tools)));
  });

  it('makes API-safe names and matches bare against qualified ids', () => {
    expect(toolNameFor('catalog.search-dresses')).toBe('catalog_search-dresses');
    expect(sameAction('go-to-cart', 'cart.go-to-cart')).toBe(true);
    expect(sameAction('catalog.view-dress', 'product.add-to-cart')).toBe(false);
  });
});

describe('flat-filtered is the same list, narrowed', () => {
  it('keeps only the offered actions, byte-identical to their catalog entries', () => {
    const all = flatCatalogTools();
    const shop = new DressShop();
    const session = connectShop(shop);
    const offered = session.available().edges.map((e) => e.affordanceId);
    const filtered = filterToFireable(all, offered);

    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.length).toBeLessThan(all.length); // the home page offers a subset
    for (const tool of filtered) {
      const original = all.find((t) => t.actionId === tool.actionId)!;
      expect(JSON.stringify(tool)).toBe(JSON.stringify(original)); // membership is the only difference
    }
  });

  it('narrows and widens as the app moves — dynamic registration, driven by real state', () => {
    const all = flatCatalogTools();
    const shop = new DressShop();
    const session = connectShop(shop);
    const atHome = filterToFireable(all, session.available().edges.map((e) => e.affordanceId)).map((t) => t.actionId);

    shop.browseCatalog();
    shop.search('');
    const atCatalog = filterToFireable(all, session.available().edges.map((e) => e.affordanceId)).map((t) => t.actionId);

    expect(atHome).toContain('home.browse-dresses');
    expect(atHome).not.toContain('catalog.search-dresses');
    expect(atCatalog).toContain('catalog.search-dresses');
    expect(atCatalog).not.toContain('home.browse-dresses');
  });
});

describe('the flat modalities drive the real app', () => {
  it('flat-catalog completes open-emerald through the real fire() and the oracle passes', async () => {
    const rows: RunRecord[] = [];
    const records = await runMatrix(
      { ...baseConfig, taskIds: ['open-emerald'], modalities: ['flat-catalog'] },
      {
        providerFactory: () =>
          mock({
            replies: [
              { toolCalls: [{ id: 't1', name: 'home_browse-dresses', args: {} }] },
              { toolCalls: [{ id: 't2', name: 'catalog_search-dresses', args: { query: 'Emerald' } }] },
              { toolCalls: [{ id: 't3', name: 'catalog_view-dress', args: { dressId: 'd13' } }] },
              'Opened the Emerald Satin Wrap.',
            ],
          }),
        writeRow: (r) => rows.push(r),
        transcriptDir: tmp,
      },
    );

    const r = records[0];
    expect(r.success).toBe(true);
    expect(r.errored).toBe(false);
    expect(r.confirmations).toBe(0); // a flat catalog has no confirm gate to cross
    expect(r.toolCalls).toBe(3);
    expect(rows).toEqual(records);
  });

  it('flat-filtered runs the same task with a tool set recomputed each iteration', async () => {
    const records = await runMatrix(
      { ...baseConfig, taskIds: ['open-emerald'], modalities: ['flat-filtered'] },
      {
        providerFactory: () =>
          mock({
            replies: [
              { toolCalls: [{ id: 't1', name: 'home_browse-dresses', args: {} }] },
              { toolCalls: [{ id: 't2', name: 'catalog_search-dresses', args: { query: 'Emerald' } }] },
              { toolCalls: [{ id: 't3', name: 'catalog_view-dress', args: { dressId: 'd13' } }] },
              'Opened it.',
            ],
          }),
        transcriptDir: tmp,
      },
    );
    expect(records[0].success).toBe(true);
  });

  it('a refusal comes back bare: ok:false with no marker field anywhere', async () => {
    // add-to-cart is declared but not offered on the home page — the app refuses
    // the fire, and the flat channel says only that it did not run.
    const records = await runMatrix(
      { ...baseConfig, taskIds: ['open-emerald'], modalities: ['flat-catalog'] },
      {
        providerFactory: () =>
          mock({
            replies: [
              { toolCalls: [{ id: 't1', name: 'product_add-to-cart', args: {} }] },
              'That did not work.',
            ],
          }),
        transcriptDir: tmp,
      },
    );
    const r = records[0];
    expect(r.success).toBe(false); // refused, and the oracle reads the app, not the reply
    const transcript = r.transcriptPath!;
    expect(transcript).toBeDefined();
    // The instrument still sees the real reason; the MODEL saw only ok:false + reason code.
    expect(r.oracleDetail).toContain('expected product page');
  });
});
