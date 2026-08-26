/**
 * Double-blind hygiene for GENERATED ARTIFACTS.
 *
 * The harness keeps its real imports — it is code, and code that lies about what
 * it imports does not run. But the files a submission carries as supplementary
 * material must not name the library, the ecosystem, or the author, so every
 * generated artifact has a blinded twin produced by this one substitution table.
 *
 * Substitutions are NAMES, not sentences: `hcifootprint` becomes `action-graph`
 * everywhere, including inside identifiers, so a blinded artifact stays valid
 * JSON with stable, meaningful ids that a reviewer can still follow.
 *
 * The gate is a test, not a habit: it scans every emitted `.anon.` artifact for
 * the blinded terms and fails on a hit.
 */

/** term → replacement. Applied case-insensitively, longest first. */
export const BLINDED_TERMS: Readonly<Record<string, string>> = {
  hcifootprint: 'action-graph',
  agentfootprint: 'agent-runtime',
  footprintjs: 'engine',
  'Sanjay Krishna Anbalagan': 'ANON',
  sanjay: 'anon',
};

/** The regex used to both substitute and to AUDIT (one source of truth). */
export function blindedPattern(): RegExp {
  const terms = Object.keys(BLINDED_TERMS).sort((a, b) => b.length - a.length);
  return new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
}

/** Replace every blinded term in a string. */
export function anonymizeText(text: string): string {
  const lookup = new Map(Object.entries(BLINDED_TERMS).map(([k, v]) => [k.toLowerCase(), v]));
  return text.replace(blindedPattern(), (match) => lookup.get(match.toLowerCase()) ?? match);
}

/** Every blinded term still present — MUST be empty for a supplementary artifact. */
export function blindedTermsIn(text: string): string[] {
  return [...new Set((text.match(blindedPattern()) ?? []).map((m) => m.toLowerCase()))];
}
