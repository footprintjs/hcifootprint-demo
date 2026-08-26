/**
 * THE CAPABILITY AXIS — grow the app's CAPABILITY, not its data.
 *
 * The existing scale axis (bench/scale-catalog.ts) grows records: 500 dresses
 * instead of 10. That is DISTRACTOR scaling, and a typed action graph is flat
 * against it almost by construction — more rows do not create more actions, so
 * there is nothing extra to declare. Reporting only that curve would be
 * claiming a general result from the one axis that cannot lose.
 *
 * This file is the other axis. It grows the number of legitimate pages, routes
 * and action groups the app really has, holding the TASK and the DATA fixed.
 * Here the graph has genuinely more to say: every new page's actions must be
 * declared, so its representation is expected to GROW. Measuring that honestly
 * is the point — the claim the paper can defend is about SLOPE AT MATCHED
 * COVERAGE, not about a flat line.
 *
 * SHAPE OF THE AXIS. `N_cap` is the app's TOTAL page count. The floor is 6,
 * not 5, because the real dress shop has exactly six pages and every point on
 * this axis is the REAL app plus generated pages — so the fixed task
 * (open-emerald, on the real catalog) stays literally the same task at every
 * point. A 5-page point would have meant deleting a real page and changing the
 * task, which is a different experiment.
 *
 * WHAT A GENERATED PAGE CONTAINS. 2–4 real actions, each with an authored
 * `does` string, a binding, a guard over a real state key, and — where the
 * template calls for it — an input contract, declared writes, and a
 * destination. Four templates cycle so the pages are structurally varied
 * rather than 54 copies of one shape: a list page, a detail page, a form, and
 * a status page.
 *
 * ONE MODELLING DECISION, STATED OUT LOUD. Each generated page also
 * contributes ONE journey over its own steps. This matters: the served tool
 * surface in the graph modality is one tool per journey, so this assumption is
 * exactly what makes the graph's representation grow with capability. Without
 * it the graph would measure perfectly flat — but only because the new
 * capability was never declared as reachable, which would be a bookkeeping
 * artifact rather than a result. Every emitted row carries its journey count,
 * so a reader can re-derive the alternative.
 *
 * Deterministic: same N_cap, byte-identical declaration, no RNG, no clock.
 */
import { DRESS_SHOP_DECLARATION } from '../src/agent-layer/graph.js';
import type { NavigationGraphDef } from 'hcifootprint';

/** The page count of the real, unmodified dress shop — the floor of the axis. */
export const REAL_PAGE_COUNT = Object.keys(DRESS_SHOP_DECLARATION.pages).length;

/** The capability grid. 6 = the real app; the rest add generated pages to it. */
export const CAPABILITY_POINTS = [6, 15, 30, 60] as const;

/** The four page shapes the generator cycles through. */
const TEMPLATES = ['list', 'detail', 'form', 'status'] as const;
export type PageTemplate = (typeof TEMPLATES)[number];

const TOPICS = [
  'returns', 'sizing', 'gift-cards', 'loyalty', 'wishlist', 'reviews', 'stylist', 'alterations',
  'delivery', 'store-locator', 'payments', 'addresses', 'notifications', 'referrals', 'lookbook',
] as const;

/** A stable, readable page id for the i-th generated page (1-based). */
export function generatedPageId(i: number): string {
  const topic = TOPICS[(i - 1) % TOPICS.length];
  const round = Math.floor((i - 1) / TOPICS.length) + 1;
  return round === 1 ? topic : `${topic}-${round}`;
}

/** The state key a generated page's guards read. */
const readyKey = (pageId: string): string => `${pageId.replace(/-/g, '_')}_ready`;

interface GeneratedAction {
  does: string;
  binding: { kind: 'element'; locator: { role: string; name: string }; actuation: string };
  when?: Record<string, unknown>;
  input?: Record<string, unknown>;
  writes?: string[];
  goTo?: string;
}

/** The actions a template contributes, with their guards, inputs and effects. */
function actionsFor(template: PageTemplate, pageId: string): Record<string, GeneratedAction> {
  const key = readyKey(pageId);
  const btn = (name: string) => ({ kind: 'element' as const, locator: { role: 'button', name }, actuation: 'click' });
  const link = (name: string) => ({ kind: 'element' as const, locator: { role: 'link', name }, actuation: 'click' });
  const text = (label: string) => ({
    type: 'object',
    properties: { [label]: { type: 'string', description: `${label} to use` } },
    required: [label],
    additionalProperties: false,
  });

  switch (template) {
    case 'list':
      return {
        [`browse-${pageId}`]: { does: `Browse everything under ${pageId}`, binding: link(`Browse ${pageId}`) },
        [`filter-${pageId}`]: {
          does: `Narrow the ${pageId} list`,
          binding: btn(`Filter ${pageId}`),
          when: { [key]: { gt: 0 } },
          input: text('filter'),
          writes: [`${key}_results`],
        },
        [`open-${pageId}`]: {
          does: `Open one item from the ${pageId} list`,
          binding: link(`Open ${pageId} item`),
          when: { [key]: { gt: 0 } },
          input: text('itemId'),
          writes: [`${key}_selected`],
        },
      };
    case 'detail':
      return {
        [`save-${pageId}`]: {
          does: `Save the open ${pageId} entry`,
          binding: btn(`Save ${pageId}`),
          when: { [`${key}_selected`]: { ne: '' } },
          writes: [`${key}_saved`],
        },
        [`share-${pageId}`]: { does: `Share the open ${pageId} entry`, binding: btn(`Share ${pageId}`) },
      };
    case 'form':
      return {
        [`start-${pageId}`]: { does: `Start a new ${pageId} request`, binding: btn(`Start ${pageId}`), writes: [key] },
        [`fill-${pageId}`]: {
          does: `Provide the details for the ${pageId} request`,
          binding: { kind: 'element' as const, locator: { role: 'textbox', name: `${pageId} details` }, actuation: 'type' },
          when: { [key]: { gt: 0 } },
          input: text('details'),
          writes: [`${key}_details`],
        },
        [`submit-${pageId}`]: {
          does: `Submit the ${pageId} request`,
          binding: btn(`Submit ${pageId}`),
          when: { [`${key}_details`]: { ne: '' } },
          writes: [`${key}_submitted`],
        },
        [`cancel-${pageId}`]: { does: `Abandon the ${pageId} request`, binding: btn(`Cancel ${pageId}`), goTo: 'home' },
      };
    case 'status':
      return {
        [`check-${pageId}`]: {
          does: `Look up the current state of a ${pageId} record`,
          binding: btn(`Check ${pageId}`),
          when: { [key]: { gt: 0 } },
          input: text('recordId'),
          writes: [`${key}_message`],
        },
        [`refresh-${pageId}`]: { does: `Refresh the ${pageId} view`, binding: btn(`Refresh ${pageId}`) },
      };
  }
}

export interface CapabilityApp {
  /** Total pages, real + generated. */
  readonly nCap: number;
  /** The declaration: the real dress shop, plus `nCap - REAL_PAGE_COUNT` generated pages. */
  readonly declaration: NavigationGraphDef;
  /** Ids of the generated pages, in order. */
  readonly generatedPages: readonly string[];
  /** Total declared actions (real + generated). */
  readonly actionCount: number;
  /** Total declared journeys (3 real + one per generated page). */
  readonly journeyCount: number;
}

export interface CapabilityOptions {
  /**
   * Give each generated page its own journey (default true — see the header).
   *
   * Setting this false is the SENSITIVITY VARIANT: the same pages and the same
   * actions, declared but never composed into a flow. Mode B serves one tool
   * per journey, so this switch is the difference between "the graph's surface
   * grows with capability" and "it does not" — measuring both is how the
   * modelling assumption is reported rather than hidden.
   */
  readonly journeyPerPage?: boolean;
}

/**
 * The app at capability N_cap: the real dress shop plus generated pages.
 * A pure function of its arguments — the real declaration is deep-cloned,
 * never mutated.
 */
export function capabilityApp(nCap: number, options: CapabilityOptions = {}): CapabilityApp {
  const journeyPerPage = options.journeyPerPage ?? true;
  if (nCap < REAL_PAGE_COUNT) {
    throw new Error(
      `capabilityApp: N_cap must be at least ${REAL_PAGE_COUNT} (the real app's page count) — ` +
        'a smaller app would mean deleting a real page and changing the fixed task.',
    );
  }
  const declaration = structuredClone(DRESS_SHOP_DECLARATION) as unknown as NavigationGraphDef;
  const pages = (declaration.pages ??= {});
  const journeys = (declaration.journeys ??= {});
  const generated: string[] = [];

  for (let i = 1; i <= nCap - REAL_PAGE_COUNT; i++) {
    const pageId = generatedPageId(i);
    const template = TEMPLATES[(i - 1) % TEMPLATES.length];
    const actions = actionsFor(template, pageId);
    pages[pageId] = { route: `/${pageId}`, actions } as (typeof pages)[string];
    if (journeyPerPage) {
      journeys[`use-${pageId}`] = {
        does: `Work through ${pageId}: ${Object.keys(actions).join(', ')}`,
        steps: Object.keys(actions),
      } as (typeof journeys)[string];
    }
    generated.push(pageId);
  }

  const actionCount =
    Object.values(pages).reduce((n, p) => n + Object.keys(p.actions ?? {}).length, 0) +
    Object.keys(declaration.actions ?? {}).length;

  return { nCap, declaration, generatedPages: generated, actionCount, journeyCount: Object.keys(journeys).length };
}

/**
 * The extra site navigation the generated capability adds to a rendered page —
 * the ONLY footprint other pages leave on the page you are standing on. Real
 * apps put a link per destination in the chrome; a page's own controls do not
 * grow because other pages exist.
 *
 * Only the GENERATED pages are listed: the real storefront already renders its
 * own nav for the six real pages, so at N_cap = 6 this adds exactly nothing and
 * the floor of the axis is the real app, unmodified.
 *
 * This asymmetry is the honest core of the capability result — a declared
 * surface must carry every action in the app, while a rendered page carries one
 * link per destination and its own controls. Expect the DOM and AX curves to
 * rise far more slowly than the declared-surface curves, and say so.
 */
export function navHtml(app: CapabilityApp): string {
  if (app.generatedPages.length === 0) return '';
  const links = app.generatedPages
    .map((id) => `    <a data-testid="nav-${id}" href="/${id}">${id}</a>`)
    .join('\n');
  return `  <nav data-testid="capability-nav">\n${links}\n  </nav>`;
}
