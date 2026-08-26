/**
 * The library's OWN type declarations, read as data.
 *
 * The ablation needs a list of honesty markers, and a hand-written list is a
 * list that goes stale: the library adds a marker, the ablation quietly keeps
 * serving it, and the "markers off" cell stops being markers-off. So the list
 * is not written here — it is ENUMERATED from the shipped type declarations and
 * cross-checked against a classification table (ablation/markers.ts). A field
 * the library adds and nobody classified fails a test rather than leaking.
 *
 * The rule this file encodes: in the evidence types, an OPTIONAL field is the
 * library's honesty convention. Every marker is "presence-only, absent when
 * unknown, never filled in" — so `field?:` on TransitionRecord / AvailableEdge /
 * JourneyPlanStep / FireSettlement is exactly the candidate set. Required fields
 * are structure (an id, a page, a cause) and are never markers.
 *
 * It parses `.d.ts` text rather than importing the TypeScript compiler: the
 * declarations are generated, flat, and one-field-per-line, and a 40-line reader
 * with a test on it beats a build dependency the bench does not otherwise need.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

/** The four types whose optional fields ARE the library's honesty vocabulary. */
export const EVIDENCE_TYPES = [
  'TransitionRecord',
  'AvailableEdge',
  'JourneyPlanStep',
  'FireSettlement',
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** Absolute path to the installed library's atom/types declarations. */
export function libraryTypesFile(): string {
  const entry = require.resolve('hcifootprint');
  // dist/index.js → dist/atom/types.d.ts; a linked source checkout also ships dist.
  const distDir = dirname(entry);
  const candidates = [
    join(distDir, 'atom', 'types.d.ts'),
    join(distDir, '..', 'src', 'atom', 'types.ts'),
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error(
    `bench/ablation: cannot find the library's atom/types declarations near ${distDir}. ` +
      'The marker enumeration reads them; without them the ablation cannot prove it strips everything.',
  );
}

/** The body text of `export interface <name> { … }`, brace-matched. */
function interfaceBody(source: string, name: string): string {
  const start = source.search(new RegExp(`^export interface ${name}(?:<[^>]*>)? (?:extends [^{]+)?\\{`, 'm'));
  if (start === -1) {
    throw new Error(
      `bench/ablation: the library no longer declares “${name}”. The marker enumeration is anchored to it — ` +
        'update ablation/library-types.ts and re-classify, do not delete the check.',
    );
  }
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(source.indexOf('{', start) + 1, i);
  }
  /* c8 ignore next -- a .d.ts with unbalanced braces would not have compiled */
  throw new Error(`bench/ablation: unbalanced braces reading “${name}”.`);
}

/** Top-level field names of an interface body, split into required and optional. */
function fieldsOf(body: string): { required: string[]; optional: string[] } {
  const required: string[] = [];
  const optional: string[] = [];
  let depth = 0;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    // Only depth-0 lines are this interface's own fields; nested object literals
    // (FireSettlement carries one) belong to their parent field, already counted.
    const opens = (line.match(/[{[(]/g) ?? []).length;
    const closes = (line.match(/[}\])]/g) ?? []).length;
    const atTop = depth === 0;
    depth += opens - closes;
    if (!atTop) continue;
    const match = /^(?:readonly )?([A-Za-z_$][\w$]*)(\??):/.exec(line);
    if (!match) continue;
    (match[2] === '?' ? optional : required).push(match[1]);
  }
  return { required, optional };
}

/** Every optional field of the library's evidence types — the marker candidate set. */
export function markerCandidates(): Record<EvidenceType, string[]> {
  const source = readFileSync(libraryTypesFile(), 'utf8');
  const out = {} as Record<EvidenceType, string[]>;
  for (const type of EVIDENCE_TYPES) out[type] = fieldsOf(interfaceBody(source, type)).optional;
  return out;
}

/** Flat, de-duplicated candidate names. */
export function markerCandidateNames(): string[] {
  return [...new Set(Object.values(markerCandidates()).flat())].sort();
}

/** True when the library's declarations mention this string literal (e.g. a refusal reason). */
export function libraryDeclares(literal: string): boolean {
  return readFileSync(libraryTypesFile(), 'utf8').includes(`'${literal}'`);
}
