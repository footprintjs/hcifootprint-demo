/**
 * The representation-cost tables — both axes, all modalities, re-derived from
 * the JSONL and nothing else.
 *
 * Two tables, never merged. The distractor axis grows records; the capability
 * axis grows pages and actions. They answer different questions and their
 * absolute values are not comparable (different renderers behind the DOM/AX
 * columns), so the report prints the SLOPE per axis and says which comparisons
 * are meaningful rather than leaving a reader to assume.
 */
import { existsSync, readFileSync } from 'node:fs';
import { CAPABILITY_FILE, DISTRACTOR_FILE, type CostRow } from './representation-cost.js';

export function readCostRows(file: string): CostRow[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as CostRow);
}

const pad = (cells: string[], w: number[]): string => cells.map((c, i) => c.padEnd(w[i])).join('');

/** tokens at the largest N over tokens at the smallest — the axis's growth factor. */
export function growth(rows: readonly CostRow[], modality: string): { lo: number; hi: number; factor: number } | null {
  const mine = rows.filter((r) => r.modality === modality && typeof r.tokens === 'number');
  if (mine.length < 2) return null;
  const sorted = [...mine].sort((a, b) => a.n - b.n);
  const lo = sorted[0].tokens as number;
  const hi = sorted[sorted.length - 1].tokens as number;
  return { lo, hi, factor: lo > 0 ? hi / lo : Number.NaN };
}

export function formatAxis(rows: readonly CostRow[], title: string, nLabel: string, note: string): string {
  if (rows.length === 0) return `${title}\n  (no rows — run \`npx tsx bench/representation-cost.ts\`)`;
  const ns = [...new Set(rows.map((r) => r.n))].sort((a, b) => a - b);
  const modalities = [...new Set(rows.map((r) => r.modality))];
  const w = [10, ...modalities.map((m) => Math.max(18, m.length + 2))];

  const lines = [title, '═'.repeat(w.reduce((a, b) => a + b, 0))];
  lines.push(note);
  lines.push('');
  lines.push(pad([nLabel, ...modalities], w));
  lines.push(pad(w.map((x) => '─'.repeat(x - 1)), w));
  for (const n of ns) {
    lines.push(
      pad(
        [
          String(n),
          ...modalities.map((m) => {
            const row = rows.find((r) => r.n === n && r.modality === m);
            if (!row) return '—';
            return row.tokens === null ? 'n/a' : `${row.tokens}`;
          }),
        ],
        w,
      ),
    );
  }

  lines.push('');
  const first = rows.find((r) => r.n === ns[0]);
  const last = rows.find((r) => r.n === ns[ns.length - 1]);
  if (first && last) {
    lines.push(
      `declared surface: ${first.actions} actions / ${first.journeys} journeys / ${first.pages} pages  →  ` +
        `${last.actions} / ${last.journeys} / ${last.pages}`,
    );
  }
  lines.push(`growth from ${nLabel}=${ns[0]} to ${nLabel}=${ns[ns.length - 1]} (tokens per turn):`);
  for (const m of modalities) {
    const g = growth(rows, m);
    if (g) lines.push(`  ${m.padEnd(30)} ${String(g.lo).padStart(6)} → ${String(g.hi).padStart(6)}   ${g.factor.toFixed(2)}×`);
  }
  return lines.join('\n');
}

function main(): void {
  const distractor = readCostRows(DISTRACTOR_FILE);
  const capability = readCostRows(CAPABILITY_FILE);
  console.log('');
  console.log(
    formatAxis(
      distractor,
      'AXIS 1 — DISTRACTOR SCALING (records grow; pages, actions and task fixed)',
      'N',
      'Catalog size N. Every modality perceives the same catalog page. Tokens per turn.',
    ),
  );
  console.log('\n');
  console.log(
    formatAxis(
      capability,
      'AXIS 2 — CAPABILITY SCALING (pages and action groups grow; catalog and task fixed)',
      'N_cap',
      'Total pages N_cap. The measured page is the real catalog; other pages reach it only\n' +
        'through the nav, while a declared surface must carry every action. Tokens per turn.',
    ),
  );
  console.log(`
READING THESE HONESTLY
  • Within an axis, every modality sees the same app at the same cursor — slopes compare.
  • The three 'hcifootprint*' columns are ONE library served three ways, and all three ship.
    Mode B (serveToAgent) freezes one tool per declared journey: byte-stable across turns, so
    every prompt-cache tier survives and any plain MCP host can serve it — and its tool channel
    carries every journey the app declares, standing anywhere. Mode A (session.toMCPTools) emits
    the edges available AT THE CURSOR, regenerated per call: position-sized, and it pays a
    tool-set change per turn (cache bust + a host that supports tools/list_changed). Quote
    whichever you like, but quote the trade with it.
  • 'hcifootprint-one-journey-tool' is Mode B with journeyTools: 'single' — everything Mode B
    buys (one frozen array, no tools/list_changed) with an array that no longer depends on how
    many journeys the app declares. It is flat here because this axis counts BYTES. Whether a
    model selects as well from one generic tool plus a list as it does from N named tools is
    unmeasured, and no reading of this table may claim otherwise; that is a task-grid question.
  • Across axes they do not: the DOM/AX columns come from different renderers.
  • The two axes disagree, and that is the result. A declared surface is flat against
    distractors and grows against capability; a rendered page is the other way round.
  • 'hcifootprint-no-extra-journeys' is a sensitivity variant, not a shipped modality: same
    pages, same actions, no flow declared per page. Compare it to 'hcifootprint' to see how
    much of the capability slope is the capability and how much is that modelling choice.
  • 'flat-filtered' is flat on BOTH axes. Filtering — not structure, not markers — is what
    buys size-independence; structure and markers have to be argued for on other grounds.
    Mode A is the same lesson inside this library: it filters by position, and it flattens.
`);
}

const invokedDirectly = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) main();
