/**
 * `npm run bench:verify-manifest` — prove the scenario lock still describes this
 * repository.
 *
 * It regenerates the manifest from source and compares it BYTE FOR BYTE with the
 * committed file, then re-derives the content hash from the file's own body (so
 * a hand-edited hash is caught too). Exit 1 on any difference, with the first
 * differing line named — this is a CI gate, not a report.
 *
 * A failure is not necessarily a problem: it means the scenario changed. Commit
 * the regenerated manifest and the paper's numbers are keyed to the new lock.
 * What it prevents is the silent version — results computed against a scenario
 * nobody can rebuild.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  ANON_MANIFEST_PATH,
  MANIFEST_PATH,
  buildManifest,
  canonicalJson,
  manifestBytes,
  sha256,
} from './manifest.js';
import { anonymizeText, blindedTermsIn } from './anonymize.js';

export interface VerifyResult {
  readonly ok: boolean;
  readonly problems: readonly string[];
}

/** Compare two texts and name the first line that differs. */
function firstDifference(expected: string, actual: string): string | null {
  const a = expected.split('\n');
  const b = actual.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      return `line ${i + 1}:\n    committed:  ${b[i] ?? '(end of file)'}\n    regenerated: ${a[i] ?? '(end of file)'}`;
    }
  }
  return null;
}

export function verifyManifest(): VerifyResult {
  const problems: string[] = [];

  if (!existsSync(MANIFEST_PATH)) {
    return { ok: false, problems: [`no manifest at ${MANIFEST_PATH} — run \`npm run bench:manifest\``] };
  }

  const committed = readFileSync(MANIFEST_PATH, 'utf8');
  const regenerated = manifestBytes();
  const difference = firstDifference(regenerated, committed);
  if (difference) problems.push(`the manifest no longer matches the repository — ${difference}`);

  // The hash must follow from the file's OWN body, so an edited hash cannot pass.
  try {
    const parsed = JSON.parse(committed) as Record<string, unknown> & { contentHash: string };
    const { contentHash, ...body } = parsed;
    const recomputed = sha256(canonicalJson(body));
    if (recomputed !== contentHash) {
      problems.push(`contentHash does not match the manifest body (recomputed ${recomputed}, file says ${contentHash})`);
    }
    if (contentHash !== buildManifest().contentHash) {
      problems.push('contentHash differs from the freshly generated scenario');
    }
  } catch (error) {
    problems.push(`the manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!existsSync(ANON_MANIFEST_PATH)) {
    problems.push(`no blinded copy at ${ANON_MANIFEST_PATH} — run \`npm run bench:manifest\``);
  } else {
    const anon = readFileSync(ANON_MANIFEST_PATH, 'utf8');
    if (anon !== anonymizeText(committed)) problems.push('the blinded copy is not the blinding of the committed manifest');
    const leaked = blindedTermsIn(anon);
    if (leaked.length > 0) problems.push(`the blinded copy still names: ${leaked.join(', ')}`);
  }

  return { ok: problems.length === 0, problems };
}

function main(): void {
  const { ok, problems } = verifyManifest();
  if (ok) {
    const manifest = buildManifest();
    console.log(`\n  ✓ scenario lock verified — contentHash ${manifest.contentHash}\n`);
    return;
  }
  console.error('\n  ✗ the scenario lock does not match this repository:\n');
  for (const problem of problems) console.error(`    • ${problem}`);
  console.error('\n  If the change was intended, regenerate: npm run bench:manifest\n');
  process.exit(1);
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) main();
