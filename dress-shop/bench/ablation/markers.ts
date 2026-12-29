/**
 * THE MARKER TABLE — what "markers off" actually removes, and why.
 *
 * D2 asks a causal question: does the agent behave differently when the
 * interface tells it what it does NOT know? Answering it needs one thing to
 * vary and nothing else, so the boundary has to be stated precisely and be
 * checkable, not vibes.
 *
 * WHAT COUNTS AS A MARKER. A field (or a field carrying a particular value)
 * whose job is to say that something is unverified, unobserved, assumed, still
 * in flight, or never evaluated. Those are the library's statements about the
 * limits of its own knowledge.
 *
 * WHAT DOES NOT. Content (page ids, action lists, produced data, the input
 * contract), POSITIVE evidence (confirm receipts, the guard conditions that
 * were actually evaluated), and protocol scaffolding (judgment, howToAct). The
 * ablation must not make the marker-off arm a worse interface in general — only
 * an interface with no honesty channel.
 *
 * TWO STATED LIMITS, both conservative (they can only shrink a measured effect,
 * never manufacture one):
 *   1. WHOLE FIELDS ONLY — never edited strings. A refusal sentence that
 *      restates a marker in prose (`why`) survives the strip, because rewriting
 *      an authored sentence would be fabricating certainty, which the ablation
 *      is forbidden to do. Markers-off therefore still leaks some prose hints.
 *   2. ABSENCE IS ITSELF A SIGNAL to anyone who knows the scheme. Dropping
 *      `reason` on the two unverified-state refusals leaves `ok:false` with no
 *      cause — the bare failure a marker-less interface gives you — but a model
 *      that had learned the scheme could read the hole. No model in this study
 *      is told the scheme.
 *
 * The strip list is NOT hand-maintained: `library-types.ts` enumerates every
 * optional field of the library's four evidence types, and a test fails if any
 * of them is missing from this table (as a marker or as an explicitly reasoned
 * non-marker). A marker the library adds cannot silently keep flowing.
 */
import { markerCandidateNames } from './library-types.js';

export interface MarkerField {
  /** The key as it appears in a served result, at any depth. */
  readonly field: string;
  /** Where the library declares it — the anchor a rename must break. */
  readonly declaredIn: string;
  /** The limit it states, in one line. */
  readonly says: string;
}

/** Fields removed in the markers-off arm. */
export const MARKER_FIELDS: readonly MarkerField[] = [
  { field: 'effectVerified', declaredIn: 'TransitionRecord', says: 'whether the declared writes were seen to land' },
  { field: 'writesObserved', declaredIn: 'serve/modes (did_it_work)', says: 'the same verdict, on the settled answer' },
  { field: 'outcomeUnknown', declaredIn: 'TransitionRecord', says: 'the app lost contact with its own work: nobody can say whether it was done' },
  { field: 'verifyHeld', declaredIn: 'FireSettlement', says: "whether the action's declared verify contract held" },
  { field: 'guardUnevaluated', declaredIn: 'TransitionRecord / AvailableEdge / JourneyPlanStep', says: 'guard keys taken on faith — the state view never held them' },
  { field: 'arrival', declaredIn: 'TransitionRecord', says: 'claimed vs observed arrival at the destination' },
  { field: 'arrivalMeans', declaredIn: 'serve/modes (did_it_work)', says: 'what that claimed/observed distinction means' },
  { field: 'toNodeClaimed', declaredIn: 'TransitionRecord', says: 'the destination is a claim, not an observation' },
  { field: 'unverifiedEdge', declaredIn: 'TransitionRecord', says: 'this hop passed no guard' },
  { field: 'materialized', declaredIn: 'TransitionRecord / AvailableEdge', says: 'nothing is bound to execute this control' },
  { field: 'activation', declaredIn: 'AvailableEdge', says: "'assumed' — declared here, but nothing has registered" },
  { field: 'presence', declaredIn: 'AvailableEdge', says: 'what the presence index knows about this node' },
  { field: 'effectStatus', declaredIn: 'FireSettlement / serve/modes', says: 'pending / performed / refused / unobservable' },
  { field: 'settlement', declaredIn: 'FireResult', says: 'whether a commit exists yet, or the state report is still awaited' },
  { field: 'settled', declaredIn: 'serve/modes (did_it_work)', says: 'whether the fire has come to rest at all' },
  { field: 'performed', declaredIn: 'serve/modes', says: 'nothing has been done yet' },
  { field: 'stillWorking', declaredIn: 'serve/modes', says: 'the app says it is still working' },
  { field: 'stillWorkingMeans', declaredIn: 'serve/modes', says: 'what "still working" licenses the reader to conclude' },
  { field: 'howToSettle', declaredIn: 'serve/modes', says: 'not finished — go and ask before concluding' },
  { field: 'awaitingState', declaredIn: 'serve/modes', says: 'these steps fired but their state report has not arrived' },
  { field: 'awaitingSettlement', declaredIn: 'serve/modes', says: 'these fires are still in flight' },
  { field: 'pending', declaredIn: 'serve/modes (whats_here)', says: 'the in-flight ledger — what has not come to rest' },
  { field: 'retriable', declaredIn: 'serve/modes', says: 'this refusal is expected to clear on its own' },
];

/** A field dropped only when it carries one of these values (the value IS the marker). */
export interface MarkerValue {
  readonly field: string;
  readonly value: string;
  readonly says: string;
}

export const MARKER_VALUES: readonly MarkerValue[] = [
  { field: 'reason', value: 'STILL_MOUNTING', says: "the node's mounts have not arrived yet — retriable" },
  { field: 'reason', value: 'NOT_MATERIALIZED', says: 'declared, but nothing is bound to perform it' },
];

/**
 * Fields the enumeration surfaces that are deliberately NOT stripped, each with
 * the reason. Editing this list is a research decision, which is why it is
 * written down next to the markers rather than left implicit.
 */
export const NOT_MARKERS: Readonly<Record<string, string>> = {
  payload: 'the input the caller sent — content',
  evidence: 'the guard conditions that WERE evaluated — positive receipts, not a limit',
  produced: 'data the handler returned — content',
  expects: 'the input contract — content',
  schema: 'the input contract — content',
  binding: 'the declared gesture — content',
  navigatesTo: 'the declared destination — content (its CLAIM-ness is toNodeClaimed/arrival, which are stripped)',
  toNode: 'where the app says it went — content',
  node: 'a page id — content',
  descriptionSource: 'provenance of the authored text — study metadata, never served to this app’s model',
  enabled: 'the control is switched off: an evaluated app fact, not a limit on knowledge',
  blockedBecause: "the app's own reason it is off — an evaluated fact",
  holds: 'what the control currently holds — content',
  busy: 'the app says it is working on this control — an evaluated fact',
  humanDecides: 'a governance stamp (whose decision this is), not an uncertainty marker',
  instances: 'repeat keys — content',
  enumeration: 'how the instance list was produced — content',
  error: 'what went wrong — content',
  blockedOn: 'the keys a step waits on — an evaluated fact',
  askId: 'the pointer to a human ask — protocol',
  captured:
    'the in-process capture envelope a contextful action records (guard reads, timings, sensed DOM ' +
    'evidence). It never crosses the serving layer — no result this study shows a model carries it — so ' +
    'stripping it could not change what either arm saw. Classified rather than left unclassified, which ' +
    'is exactly what this table is for: the library grew a field and the enumeration caught it.',
  // ── the 2.x action-protocol fields (hcifootprint 2.0–2.5). All fourteen are
  // declarations, governance stamps, protocol citations, or evaluated facts —
  // none states a limit of the library's knowledge, so none is stripped. The
  // 2.x honesty channel rides the marker fields already in the table above.
  alreadyPerformed: 'the action already happened — a positive assertion the app served, like `enabled`; its claim-ness, where any, is stated by the stripped verification fields',
  alreadyTrue: 'the declared conditions under which the effect is already the case — the contract, content',
  decisionOwner: 'a governance stamp (whose decision this is), the same class as humanDecides — not an uncertainty marker',
  heldByPriorFire: 'held because an earlier fire holds it — an evaluated single-flight fact; its own declaration cites the `busy` limit, and busy is not stripped either',
  instance: 'a repeat key naming which live instance — content, like `instances`',
  instancesTotal: 'the size of the enumerated instance list — content of the enumeration, not a limit',
  mayInvoke: 'a declared invocation policy (who may fire this) — a governance stamp, not a knowledge limit',
  mustCiteOffer: 'protocol scaffolding: whether a fire must carry an offer citation — how the row budgets an offerId, like askId',
  observations: 'receipts from sources the app NAMED — positive evidence like `evidence`; that they prove the report and not the effect is stated by the stripped verification fields',
  offerId: 'the citation pointer to the offer a fire cites — protocol, like askId',
  offerRef: 'the same citation as a structured reference — protocol',
  reads: 'the declared read-set of the handler — a declared contract, content; declared-vs-observed is the stripped fields’ job',
  repeated: 'a caller-asserted repeat linkage, recorded as content — the recording convention, not a limit statement',
  writes: 'the declared write-set — content; whether the writes LANDED is effectVerified, which is stripped',
};

/** Every marker field name, as a set (deep strip membership test). */
export function markerFieldNames(): ReadonlySet<string> {
  return new Set(MARKER_FIELDS.map((m) => m.field));
}

/**
 * Names the library declares as evidence-type fields that this table has not
 * classified. MUST be empty — a non-empty answer means the library grew a field
 * and the ablation would have kept serving it in the markers-off arm.
 */
export function unclassifiedCandidates(): string[] {
  const known = new Set<string>([...markerFieldNames(), ...Object.keys(NOT_MARKERS)]);
  return markerCandidateNames().filter((name) => !known.has(name));
}
