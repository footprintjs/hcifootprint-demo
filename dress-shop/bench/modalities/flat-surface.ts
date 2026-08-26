/**
 * THE FLAT DECLARED CATALOG — the same app, told to the model as a bare tool list.
 *
 * This is the review's #1 evaluation ask, and the point of it is subtraction.
 * A typed action graph bundles four things together, and a win measured against
 * a DOM baseline cannot say which one paid for it:
 *
 *     1. DECLARATION   — the app says what its actions are, instead of the agent
 *                        inferring them from rendered markup.
 *     2. FILTERING     — only what can run right now is offered.
 *     3. GRAPH         — pages, journeys, routes: where an action sits and what
 *                        it leads to.
 *     4. GUARDS+MARKERS— why an action is closed, and what the app does NOT know.
 *
 * `flat-catalog` serves ingredient 1 alone. `flat-filtered` serves 1 + 2. The
 * shipped graph modality serves all four. Three points on one axis, same app,
 * same tasks, same meter — so a gap can be attributed instead of asserted.
 *
 * WHAT "FLAT" MEANS HERE, precisely. Each action becomes one tool carrying
 * NAME + DESCRIPTION + INPUT SCHEMA and nothing else. Dropped: the owning page,
 * `goTo` (where it leads), `on` (which pages offer it), `when`/`enabledWhen`
 * (the guards), `writes` (the declared effects), `binding` (the gesture),
 * journeys, and every honesty marker. What survives is what a VOIX-shaped
 * `<tool>` declaration or a WebMCP `registerTool` call actually carries.
 *
 * DERIVED FROM THE ONE DECLARATION. Both lists are computed from
 * DRESS_SHOP_DECLARATION — the same object the shipped graph compiles from.
 * A hand-written second catalog would be a different app wearing this one's
 * name, and every measured difference would be uninterpretable.
 *
 * The `does` strings are served VERBATIM. Rewriting them "for the baseline"
 * would confound the comparison with description quality, which is not the
 * variable under study.
 */
import { DRESS_SHOP_DECLARATION } from '../../src/agent-layer/graph.js';

/**
 * The only part of a declaration a flat catalog can read: action ids, their
 * authored text, and their input contract. Structural — so the SAME derivation
 * runs over the shipped app and over a generated capability-scaled one
 * (bench/capability-app.ts) with no second code path.
 */
export interface FlattenableDeclaration {
  readonly pages?: Readonly<Record<string, { readonly actions?: Readonly<Record<string, { does: string; input?: unknown }>> }>>;
  readonly actions?: Readonly<Record<string, { does: string; input?: unknown }>>;
}

/** One action, as a flat tool: name, description, schema. Nothing else. */
export interface FlatTool {
  /** API-safe tool name (`catalog_search_dresses`) — what the model calls. */
  readonly name: string;
  /** The action id the app knows it by (`catalog.search-dresses`) — never shown to the model. */
  readonly actionId: string;
  /** The authored `does` string, verbatim — the only text the model reads. */
  readonly description: string;
  /** The action's declared input contract, or the empty object for a no-input action. */
  readonly inputSchema: Record<string, unknown>;
}

/** Anthropic tool names allow [a-zA-Z0-9_-] only. */
export function toolNameFor(actionId: string): string {
  return actionId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

const NO_INPUT: Record<string, unknown> = { type: 'object', properties: {}, additionalProperties: false };

/**
 * EVERY action the app declares, flattened. Page actions keep their qualified
 * id (`catalog.view-dress`); root actions offered on several pages appear ONCE
 * under their bare id — a flat catalog has no place to say "offered on three
 * pages", which is exactly the structure being withheld.
 */
export function flatCatalogTools(declaration: FlattenableDeclaration = DRESS_SHOP_DECLARATION): FlatTool[] {
  const tools: FlatTool[] = [];
  const push = (actionId: string, action: { does: string; input?: unknown }): void => {
    tools.push({
      name: toolNameFor(actionId),
      actionId,
      description: action.does,
      inputSchema: (action.input as Record<string, unknown> | undefined) ?? NO_INPUT,
    });
  };

  for (const [page, def] of Object.entries(declaration.pages ?? {})) {
    for (const [id, action] of Object.entries(def.actions ?? {})) push(`${page}.${id}`, action);
  }
  for (const [id, action] of Object.entries(declaration.actions ?? {})) push(id, action);
  return tools.sort((a, b) => (a.actionId < b.actionId ? -1 : 1));
}

/** 'go-to-cart' and 'cart.go-to-cart' name the same control (shared with the D2 transcript). */
export function sameAction(a: string, b: string): boolean {
  const leaf = (id: string): string => (id.includes('.') ? id.slice(id.lastIndexOf('.') + 1) : id);
  return a === b || leaf(a) === leaf(b);
}

/**
 * The subset of the flat catalog that can run RIGHT NOW, given the ids the
 * session currently offers. Membership is the ONLY difference from the full
 * catalog — each surviving tool serializes to identical bytes — so a token
 * comparison between the two arms measures list length and nothing else.
 *
 * Takes ids rather than a session so it stays pure and testable; the modality
 * passes `session.available().edges.map(e => e.affordanceId)`.
 */
export function filterToFireable(tools: readonly FlatTool[], offeredIds: readonly string[]): FlatTool[] {
  return tools.filter((t) => offeredIds.some((id) => sameAction(id, t.actionId)));
}

/**
 * The exact bytes a model would be sent as the tool list — the unit the
 * representation-cost study tokenizes. Deliberately NOT the runtime tool
 * objects: those carry executor functions, and a study must measure the wire.
 */
export function flatToolWire(tools: readonly FlatTool[]): { name: string; description: string; input_schema: unknown }[] {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}
