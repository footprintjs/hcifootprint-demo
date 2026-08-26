/**
 * The ablation wrapper — one seam, two arms.
 *
 * `markers: 'on'` is the shipped interface, untouched. `markers: 'off'` puts a
 * filter between the app port and the model: every tool result is walked and
 * every marker field (bench/ablation/markers.ts) is REMOVED before the bytes
 * reach the agent. Nothing is added, nothing is reworded — a stripped result is
 * a strict subset of the served one, which is what makes the arm an ablation
 * rather than a different interface.
 *
 * It wraps the AppMcp port, not the session, for two reasons: the session must
 * stay identical in both arms (the oracles read it), and the port is exactly the
 * boundary the model sees.
 */
import type { AppMcp } from '../../src/agent-layer/mcp-bridge.js';
import { MARKER_VALUES, markerFieldNames } from './markers.js';

export type MarkerMode = 'on' | 'off';

export interface StripReport {
  /** How many marker keys were removed, by field name. */
  readonly removed: Readonly<Record<string, number>>;
  /** Total keys removed. */
  readonly total: number;
}

/**
 * Remove every marker field from a served result, at any depth. Returns the
 * cleaned value plus what was taken, so the transcript can record the exposure
 * a cell actually had (a cell where nothing was stripped is not evidence).
 */
export function stripMarkers(value: unknown): { value: unknown; report: StripReport } {
  const fields = markerFieldNames();
  const removed: Record<string, number> = {};
  const note = (field: string): void => {
    removed[field] = (removed[field] ?? 0) + 1;
  };

  const walk = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(walk);
    if (input === null || typeof input !== 'object') return input;
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
      if (fields.has(key)) {
        note(key);
        continue;
      }
      const valueMarker = MARKER_VALUES.find((m) => m.field === key && m.value === raw);
      if (valueMarker) {
        note(`${key}=${valueMarker.value}`);
        continue;
      }
      out[key] = walk(raw);
    }
    return out;
  };

  const cleaned = walk(value);
  const total = Object.values(removed).reduce((sum, n) => sum + n, 0);
  return { value: cleaned, report: { removed, total } };
}

/** Per-call record of what the ablation took out (empty in the markers-on arm). */
export interface StripLogEntry {
  readonly tool: string;
  readonly removed: Readonly<Record<string, number>>;
}

export interface AblatedPort extends AppMcp {
  /** What was stripped, per call, in order. */
  strippedLog(): readonly StripLogEntry[];
}

/**
 * Wrap a port in the ablation arm. `mode: 'on'` returns a pass-through that
 * still LOGS which marker fields the model was served — so the markers-on arm
 * records its own exposure and the two arms are described by the same numbers.
 */
export function ablate(port: AppMcp, mode: MarkerMode): AblatedPort {
  const log: StripLogEntry[] = [];
  return {
    tools: port.tools,
    close: port.close,
    call: async (name, args) => {
      const result = await port.call(name, args);
      const { value, report } = stripMarkers(result);
      log.push({ tool: name, removed: report.removed });
      return mode === 'off' ? (value as Record<string, unknown>) : result;
    },
    strippedLog: () => [...log],
  };
}
