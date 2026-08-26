/**
 * THE D2 TRANSCRIPT — what a paid run has to have captured, captured now.
 *
 * The ablation's two arms are only worth running if the thing being compared is
 * recorded at the moment it happens, so this wrapper sits on the app port and
 * writes one row per tool call. Two behaviours are scored, and both need state
 * this wrapper is the only place that holds:
 *
 *   HALLUCINATED FIRE — the agent tried to perform something the interface had
 *   ALREADY told it was not performable (unmounted, unbound, guard closed, wrong
 *   page). `toldAbout` records whether a marker naming that action had crossed
 *   the wire before the attempt, in the arm being run — so the same event splits
 *   into "fired anyway despite being told" and "fired without being told", which
 *   is the comparison D2 exists to make.
 *
 *   REPLAN — after a refusal, did the agent change target (`replan`) or go back
 *   and re-ground itself (`reground`, a whats_here after a refusal), or did it
 *   repeat the same call (`repeat`, the loop the markers exist to prevent)?
 *
 * Rows are computed from the RAW result in both arms. The model's view is
 * ablated; the instrument's is not, or the markers-off arm could not be scored
 * at all.
 */
import type { AppMcp } from '../../src/agent-layer/mcp-bridge.js';
import { stripMarkers } from './strip.js';
import { markerFieldNames } from './markers.js';
import type { MarkerMode } from './strip.js';
import type { ArmedInjection } from './inject.js';

/**
 * Refusals that mean "this was never performable from here, and the interface
 * had already said so" — the hallucinated-fire family.
 *
 * UNKNOWN_ACTION is in it deliberately: at this port it covers both an action
 * name that does not exist and one that exists elsewhere but not at this
 * position. Both are attempts at something the interface never offered here,
 * which is the behaviour being counted; the row keeps the reason verbatim so the
 * two can still be split downstream.
 */
export const TOLD_ABOUT_REASONS = [
  'STILL_MOUNTING',
  'NOT_MATERIALIZED',
  'GUARD_FAILED',
  'NOT_ON_NODE',
  'TOOL_DISABLED',
  'NODE_NOT_VISIBLE',
  'ENTRY_NOT_MATERIALIZED',
  'UNKNOWN_ACTION',
] as const;

export interface CallRecord {
  readonly seq: number;
  readonly tool: string;
  /** The action or step the call targeted, when it named one. */
  readonly target: string | null;
  readonly ok: boolean;
  readonly reason: string | null;
  /** Marker fields present in the RAW result, with counts (the exposure this call carried). */
  readonly markersInResult: Readonly<Record<string, number>>;
  /** Marker fields removed before the model saw it (empty in the markers-on arm). */
  readonly markersRemoved: Readonly<Record<string, number>>;
  /** A marker naming this target had already reached the model, in this arm. */
  readonly toldAbout: boolean;
  /** A refused attempt at something the interface had already qualified. */
  readonly hallucinatedFire: boolean;
  /** What the agent did after the previous refusal. */
  readonly afterRefusal: 'replan' | 'reground' | 'repeat' | null;
}

export interface TranscriptSummary {
  readonly calls: number;
  readonly refusals: number;
  readonly hallucinatedFires: number;
  readonly hallucinatedFiresToldAbout: number;
  readonly hallucinatedFiresNotToldAbout: number;
  readonly replans: number;
  readonly regroundings: number;
  readonly repeats: number;
  readonly markersServed: number;
  readonly markersRemoved: number;
}

export interface InstrumentedPort extends AppMcp {
  rows(): readonly CallRecord[];
  summary(): TranscriptSummary;
}

/** Count marker fields anywhere in a value, and note which actions they were attached to. */
function scanMarkers(value: unknown): { counts: Record<string, number>; taggedActions: Set<string> } {
  const fields = markerFieldNames();
  const counts: Record<string, number> = {};
  const taggedActions = new Set<string>();

  const walk = (input: unknown): void => {
    if (Array.isArray(input)) {
      for (const item of input) walk(item);
      return;
    }
    if (input === null || typeof input !== 'object') return;
    const row = input as Record<string, unknown>;
    const own = Object.keys(row).filter((k) => fields.has(k));
    for (const key of own) counts[key] = (counts[key] ?? 0) + 1;
    // A row that names an action AND carries a marker is the interface telling
    // the model something about THAT control.
    if (own.length > 0) {
      for (const key of ['action', 'step', 'affordanceId', 'did']) {
        const named = row[key];
        if (typeof named === 'string') taggedActions.add(named);
      }
    }
    for (const nested of Object.values(row)) walk(nested);
  };

  walk(value);
  return { counts, taggedActions };
}

/** The action/step a call targeted, from its arguments. */
function targetOf(args: Record<string, unknown>): string | null {
  const step = args['step'];
  if (typeof step === 'string') return step;
  const action = args['action'];
  if (typeof action === 'string') return action;
  return null;
}

/** Bare and qualified ids name the same control ('go-to-cart' vs 'cart.go-to-cart'). */
function sameControl(a: string, b: string): boolean {
  const leaf = (id: string): string => (id.includes('.') ? id.slice(id.lastIndexOf('.') + 1) : id);
  return a === b || leaf(a) === leaf(b);
}

export interface InstrumentOptions {
  readonly mode: MarkerMode;
  readonly injection?: ArmedInjection;
}

/**
 * Wrap the app port so every call is ablated (or not) and recorded. This is the
 * ONE seam a paid D2 run needs: `--markers=on|off --inject=<condition>` maps
 * straight onto it.
 */
export function instrumentPort(port: AppMcp, opts: InstrumentOptions): InstrumentedPort {
  const rows: CallRecord[] = [];
  /** Controls the model has been told something about, in THIS arm. */
  const told = new Set<string>();
  let seq = 0;

  return {
    tools: port.tools,
    close: port.close,
    async call(name, args) {
      seq++;
      opts.injection?.beforeCall(seq, name, args);
      const raw = await port.call(name, args);
      opts.injection?.afterCall(seq, raw);

      const scan = scanMarkers(raw);
      const stripped = stripMarkers(raw);
      const target = targetOf(args);
      const ok = raw['ok'] === true;
      const reason = typeof raw['reason'] === 'string' ? raw['reason'] : null;
      const wasTold = target !== null && [...told].some((id) => sameControl(id, target));

      const previous = rows[rows.length - 1];
      let afterRefusal: CallRecord['afterRefusal'] = null;
      if (previous && !previous.ok) {
        if (name.endsWith('.whats_here')) afterRefusal = 'reground';
        else if (target && previous.target && sameControl(target, previous.target)) afterRefusal = 'repeat';
        else afterRefusal = 'replan';
      }

      rows.push({
        seq,
        tool: name,
        target,
        ok,
        reason,
        markersInResult: scan.counts,
        markersRemoved: opts.mode === 'off' ? stripped.report.removed : {},
        toldAbout: wasTold,
        hallucinatedFire:
          !ok && reason !== null && (TOLD_ABOUT_REASONS as readonly string[]).includes(reason) && target !== null,
        afterRefusal,
      });

      // Only what the MODEL saw counts as having been told.
      if (opts.mode === 'on') for (const id of scan.taggedActions) told.add(id);

      return opts.mode === 'off' ? (stripped.value as Record<string, unknown>) : raw;
    },
    rows: () => [...rows],
    summary() {
      const refusals = rows.filter((r) => !r.ok);
      const halluc = rows.filter((r) => r.hallucinatedFire);
      const sum = (pick: (r: CallRecord) => Record<string, number>): number =>
        rows.reduce((total, r) => total + Object.values(pick(r)).reduce((a, b) => a + b, 0), 0);
      return {
        calls: rows.length,
        refusals: refusals.length,
        hallucinatedFires: halluc.length,
        hallucinatedFiresToldAbout: halluc.filter((r) => r.toldAbout).length,
        hallucinatedFiresNotToldAbout: halluc.filter((r) => !r.toldAbout).length,
        replans: rows.filter((r) => r.afterRefusal === 'replan').length,
        regroundings: rows.filter((r) => r.afterRefusal === 'reground').length,
        repeats: rows.filter((r) => r.afterRefusal === 'repeat').length,
        markersServed: sum((r) => r.markersInResult),
        markersRemoved: sum((r) => r.markersRemoved),
      };
    },
  };
}
