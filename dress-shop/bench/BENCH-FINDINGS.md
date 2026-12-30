# BENCH-FINDINGS

What the benchmark surfaced about the library and about itself, in the protocol's
own order: **symptom → root cause → fix location → fix → re-run status**.

Two standing rules for this file:

- **The library repo is not edited from here.** A finding that lands in
  `hcifootprint` is written up as a proposal (see *Library proposals* at the
  end), with what to change, where, and the expected effect — and applied there,
  by someone holding that repo.
- **Nothing measured is deleted because it turned out to be the unflattering
  number.** Where a second way of serving the same app is cheaper, both are
  measured and both stay in the results; the finding is the difference and the
  trade between them, not the smaller figure.

Library line numbers below were read on 2026-08-04 against `hcifootprint` at
`c825ad4` **plus an unstaged working tree** — that repo is being edited
concurrently, so the symbol names are the durable reference and the line numbers
will drift.

---

## 1 — The capability-axis token slope is the journey surface, and 85% of it is one constant repeated

### Symptom

On the capability axis (pages 6 → 60, catalog and task fixed) the `hcifootprint`
modality grew **2,230 → 22,035 tokens per turn (9.88×)**, while the sensitivity
variant with the same pages and the same actions but no journey declared per page
stayed at **2,230, exactly flat**, and `flat-filtered` stayed at **259**. A
declared surface is expected to grow with capability; a 9.88× slope against a
flat variant is a claim about a modelling choice wearing the library's name.

### Root cause

Two separate causes, in two channels. Both are in the library, and the bench was
measuring only one of the two serving modes the library ships.

**(a) The tool channel — one tool per DECLARED journey, no matter where the
cursor is.** `serveToAgent` builds its tool array once, from
`session.availableJourneys()`, and freezes it (`serve/modes.ts`, `staticTools`
at :599). That is Mode B working as designed: the array is byte-stable for the
life of the conversation. It is also unconditional — every declared journey gets
a tool whether or not it can be entered from here.

Measured composition at N_cap = 60 (57 journeys), from the port's own bytes:

| | bytes |
|---|---|
| whole tool array | 79,199 |
| the 4 fixed generics (`whats_here` / `why` / `do_action` / `did_it_work`) | 3,400 |
| 57 journey tools | 75,800 |
| — of which: `STEP_INPUT_SCHEMA`, **byte-identical**, × 57 | 44,460 |
| — of which: the `JOURNEY_USAGE` sentence (401 chars), **verbatim**, × 57 | 22,857 |
| **duplicated constants as a share of the whole tool array** | **85.0%** |

Per journey the marginal cost is ~1,331 bytes, of which ~1,181 is the same two
strings again. The journey's own authored `description` — the only part that
carries information about that journey — is 21–121 bytes of it.

**(b) The result channel — `whats_here` lists every declared journey.**
`callWhatsHere` (`serve/modes.ts`:814) maps `session.availableJourneys().journeys`
with no position filter. Measured: the `journeys` array grows 382 → 8,651 bytes
across the axis, and the rest of the position slice does not move at all
(1,461 bytes at both ends). **100% of the position slice's growth is that one
list.**

**What is NOT the cause — the thing the finding suspected.** Journey *steps* are
already lazy, exactly as Mode B's design intends: steps appear in neither the
tool array nor `whats_here`; they arrive as `readySteps` data after the journey is
entered. The bench was using that path correctly. Eager step disclosure was never
happening.

**What the bench was doing by its own choice.** The library ships a second, fully
public serving mode that the measurement never touched:
`session.toMCPTools()` (`traverse/session.ts`:5260 → `serve/mcp.ts`
`edgesToMCPTools`:42) emits one tool per edge **available at the cursor**,
regenerated per call, collapsing to an open journey's fireable steps plus escape
tools. Calling only `serveToAgent` and labelling the row `hcifootprint` reported
one serving choice as the library's cost.

### Fix location

Bench for (the missing mode), library for (a) and (b).

### Fix

- `bench/representation-cost.ts` — added `modeARepresentation()` and the
  `hcifootprint-mode-a` row to `COST_MODALITIES`, measured on **both** axes. It
  is served the *same* `whats_here` block as Mode B on purpose, so the tool
  channel is the only difference between the two rows; a Mode A host with a
  leaner context block would score below this, never above.
- Same file — every hcifootprint row now records `parts.journeyList` alongside
  `toolList` / `positionSlice`, because the two channels grow for two different
  reasons and one "it grew" number cannot tell them apart.
- Same file — the sensitivity-variant rows were filing the FULL app's counters
  (`actions: 158, journeys: 57`) against a measurement of the BARE declaration.
  They now carry the declaration they actually measured. Any earlier reading of
  "57 journeys served in 9,185 characters" came from that mislabel.
- `bench/representation-report.ts` — the reading notes now state the trade both
  ways round, so a slope cannot be quoted without the cache/`tools/list_changed`
  cost that buys it.
- `bench/manifest.ts` — a `servingModes` block; both modes are named and pinned.
- `bench/capability-scale.test.ts` — five new assertions pinning the
  decomposition (Mode A's tool channel is constant; Mode B's is not; the residual
  growth equals the journey-list growth exactly; both modes serve the same result
  block; Mode A's tools are the fireable-here set).

**And after the library applied L1 + L2:**

- `bench/representation-cost.ts` — `oneJourneyToolRepresentation()` and the
  `hcifootprint-one-journey-tool` row on **both** axes. It is the SAME function
  as the Mode B row with one option flipped, deliberately: if the two rows ever
  differ in anything but the tool channel, the comparison has stopped being about
  the option.
- `bench/capability-scale.test.ts` — the two assertions that pinned the journey
  list GROWING were replaced by their opposites (it is flat; the position slice
  moves by exactly ONE byte, the digits of `journeysElsewhere`), plus one pinning
  the single tool's constant array. That is how a benchmark records a fix: the
  number that used to move is now asserted not to. 178 → 180 tests.
- `bench/manifest.ts` — `servingModes` names three modes, and the third carries
  its own unmeasured-behaviour caveat in the lock itself.
- `bench/representation-report.ts` — the reading notes gained the sentence a
  reader of the flat column needs: it is flat because this axis counts BYTES.
- `bench/ablation/markers.ts` — **unrelated to L1–L3, and caught by rebuilding
  the library**: `TransitionRecord.captured` (the library's D21 capture envelope)
  was a new optional field on an enumerated evidence type, so the marker table's
  own staleness gate failed, exactly as designed. Classified as a non-marker with
  the reason recorded — it never crosses the serving layer, so no result either
  arm shows a model could carry it.

### Re-run status

**RE-RUN TWICE.** The first table below was the state before the library acted.
The second is the same command against a library carrying L1 and L2 — the
proposals at the end of this file, now applied (hcifootprint working tree,
2026-08-05). Both are kept: what a finding CHANGED is only readable against what
it found.

#### Run 1 — before L1/L2 (`hcifootprint` 35145cb, journey list un-scoped)

| N_cap | hcifootprint (Mode B) | hcifootprint-mode-a | no-extra-journeys | flat-catalog | flat-filtered | dom-dump | ax-tree |
|---|---|---|---|---|---|---|---|
| 6 | 2,230 | 778 | 2,230 | 472 | 259 | 1,524 | 1,274 |
| 15 | 5,400 | 1,121 | 2,230 | 1,678 | 259 | 1,746 | 1,406 |
| 30 | 10,861 | 1,777 | 2,230 | 3,767 | 259 | 2,148 | 1,630 |
| 60 | 22,035 | 3,209 | 2,230 | 8,230 | 259 | 3,024 | 2,102 |
| **growth** | **9.88×** | **4.12×** | **1.00×** | **17.44×** | **1.00×** | **1.98×** | **1.65×** |

Distractor axis: Mode B 2,303 flat, Mode A 851 flat.

#### Run 2 — with L1 + L2 in the library (74 rows, 59 cached + 15 on the wire)

`npx tsx bench/representation-cost.ts` — both axes, real headless Chromium for
the ax-tree rows. 42 distractor rows, 32 capability rows (a seventh modality:
`hcifootprint-one-journey-tool`, Mode B served with the library's new
`journeyTools: 'single'` option).

**Capability axis, tokens per turn:**

| N_cap | hcifootprint (Mode B) | one-journey-tool | mode-a | no-extra-journeys | flat-catalog | flat-filtered | dom-dump | ax-tree |
|---|---|---|---|---|---|---|---|---|
| 6 | 2,288 | 1,743 | 836 | 2,288 | 472 | 259 | 1,524 | 1,274 |
| 15 | 5,115 | 1,743 | 836 | 2,288 | 1,678 | 259 | 1,746 | 1,406 |
| 30 | 9,920 | 1,743 | 836 | 2,288 | 3,767 | 259 | 2,148 | 1,630 |
| 60 | 19,662 | 1,743 | 836 | 2,288 | 8,230 | 259 | 3,024 | 2,102 |
| **growth** | **8.59×** | **1.00×** | **1.00×** | **1.00×** | **17.44×** | **1.00×** | **1.98×** | **1.65×** |

**Distractor axis, tokens per turn:** Mode B 2,361 flat, one-journey-tool 1,816
flat, Mode A 909 flat, flat-catalog 472 flat, flat-filtered 259 flat, dom-dump
36.09×, ax-tree 34.14×. Conclusion unchanged.

**The channel decomposition, in characters (the network-free half):**

| | N_cap 6 | N_cap 60 | slope |
|---|---|---|---|
| Mode B tool array | 7,318 | 79,199 | 10.82× |
| one-journey-tool tool array | 4,982 | **4,982** | 1.00× |
| Mode A tool array | 1,006 | **1,006** | 1.00× |
| `journeys` list inside `whats_here` | **246** | **246** | 1.00× |
| whole `whats_here` result | 2,049 | 2,050 | 1.00× |
| one-journey-tool per-turn surface | 7,055 | 7,056 | 1.00× |
| Mode A per-turn surface | 3,079 | 3,080 | 1.00× |

**Measured against what was predicted, including where it missed.** The
diagnosis predicted the scoped journey list at 246 bytes flat — **exactly right**,
to the byte. It predicted the capability slope of both position-scoped modes at
1.00× — **right** (both are flat to within one character across a 10× app). Two
predictions were WRONG, both in the same direction, and both because the
prediction costed the fix without costing its honesty:

- Mode A per-turn surface predicted **2,737 chars**; measured **3,079**. The
  missing 342 is `journeysElsewhere` plus the authored sentence that says what
  the scoped list omits and how to reach it. The prediction priced the deletion
  and not the disclosure.
- The combined L1+L2 surface predicted **≈6,160 chars**; measured **7,055**. The
  same 342, plus 554 because the one generic tool is BIGGER than one per-journey
  tool: it carries the `journey` argument, its `required`, and a description that
  has to teach discovery ("call whats_here first") rather than describe one flow.

Neither miss changes a conclusion, and the numbers reported are the measured
ones. **The flatness claim is unchanged and the absolute floor is ~15% higher
than predicted.**

At N_cap = 60 the same app, same cursor, same task costs **11.3× less** served
with one journey tool (1,743 vs 19,662 tokens) and **23.5× less** served Mode A
(836). Mode B's own floor went UP by 58 tokens at N_cap 6 (2,230 → 2,288) — that
is the disclosure sentence, and it is the price of a scoped list that says it is
scoped.

### What the honest paper claim becomes

1. **Distractor axis (unchanged).** Every *declared* surface is flat against
   record growth; the perceptual baselines grow 34–36×. This is the axis a
   declared surface cannot lose, and it is reported as such.
2. **Capability axis.** A declared surface carries what it declares, so it grows —
   but "how much" is a property of the SERVING CHOICE, not of the library. The
   same app, same cursor, same task: **8.59×** served Mode B as the demo ships
   it, **1.00×** with one generic journey tool, **1.00×** served Mode A, **1.00×**
   if no flow is declared per page. Quote them together or not at all.
3. **Mechanism.** What buys size-independence is **position filtering plus
   constant-size tooling** — not structure, not honesty markers. `flat-filtered`
   is flat and `flat-catalog` is the steepest column on the axis (17.44×); the
   library's two flat columns are flat for exactly the same reason, one by
   scoping the tools to the cursor and one by not minting a tool per declaration.
   Structure and markers must be argued on the grounds they actually earn
   (refusal quality, attribution, drift) — D2's territory, not this table's.
4. **The trade, stated with the number.** Mode B's slope buys prompt-cache
   stability (tools render first; any tool-set change busts every cache tier) and
   plain-MCP compatibility (no `tools/list_changed`). Mode A's flat tool channel
   pays a tool-set change per turn. The one-journey-tool column pays NEITHER of
   those — it is frozen for the conversation like Mode B — and pays instead in a
   currency this axis cannot measure: the model selects from one generic tool
   plus a list rather than from N named, described tools. **Unmeasured is not
   free.** It is why the library shipped it as an option with the default
   untouched, and why the D2 grid is the instrument that decides it.
5. **Not claimable from this table:** that hcifootprint is cheaper than a flat
   declared catalog per turn. At the floor it is not (2,288 vs 472). It overtakes
   flat-catalog on slope by N_cap = 30 with one journey tool (1,743 vs 3,767) and
   by N_cap = 15 in Mode A — a slope result at matched coverage, which is the
   only comparison the design supports.

---

## 2 — Approval bypass on the flat catalog: the gate was declared above `fire()`

**Safety-relevant. Read this one before the public release.**

### Symptom

On the flat declared catalog, a bare
`session.fire('checkout.place-order', { source: 'agent' })` **succeeded and the
order was placed** — no card raised, no approval asked for, none recorded. The
same session serving the same app through Mode B stops that action every time.
The human-in-the-loop gate was a property of the serving mode, not of the
session.

### Root cause

**Bench wiring, with a library-side discoverability gap behind it.** The library
has serving-mode-independent enforcement and this app never declared it.

Three places could hold the gate. The app used the two weakest:

1. `serveToAgent`'s `confirmHighEffect` (`serve/modes.ts`, `askBeforeHighEffect`
   :561) — a property of the journey **port**. Protects Mode B and nothing else.
2. `createAssistant`'s own `approvals` `Set<string>`
   (`src/chatbot/assistant.ts`:293, checked :337) — a property of one **chatbot**.
   Protects that chatbot and nothing else. It is precisely the pattern the
   library's own docs call out: a boolean in the model's tool arguments, tied to
   nothing (`atom/types.ts`:572 — "a model that never asked was
   indistinguishable from one that got a yes").
3. `SessionOptions.requireHumanApproval` (`atom/types.ts`:593) — a property of
   the **session**, enforced inside `fire()` itself
   (`traverse/session.ts`:2317, `#holdsFiresFrom(source) && aff.highEffect`),
   keyed on the principal. **Never used by this app.**

`connectShop` created its session with `{ node, state, onWarn }` and nothing
else, so doors 1 and 2 were the whole gate — and the flat baselines, holding the
session and calling `fire()` themselves, crossed neither.

**The security implication, stated plainly:** with `requireHumanApproval` absent
(the default), *any* consumer that reaches the session — a flat tool surface,
another MCP host, a script, a second port — performs high-effect actions with no
approval and leaves no record that one was skipped. The gate an integrator
believes they configured on the port does not travel with the session.

### Fix location

Bench (the app declares it at the right layer). One small library-side item —
discoverability, not mechanism — is proposed as **L3**.

### Fix

- `src/agent-layer/connect.ts` — `ConnectOptions.requireHumanApproval`, passed
  through to `createSession`. **Default off, deliberately:** the recorded pilot,
  scale and D2 arms all ran with the session ungated, and flipping the default
  would silently change what those numbers mean. The option is omitted entirely
  when unset, so every existing path is byte-identical.
- `bench/modalities/types.ts`, `bench/config.ts`, `bench/run.ts` —
  `requireApproval` threaded to every session-holding modality, so the gate is an
  ARM of the study rather than a property of one modality's file.
- `bench/modalities/flat-catalog.ts` — builds its session gated on that arm, and
  its header comment is corrected: it had asserted that the gate is a property of
  the serving mode *full stop*, which was true of this app and false about the
  library.
- `bench/modalities/hcifootprint.ts` — on the gated arm the runner's
  auto-approval stops being a boolean it holds: it answers the card the port
  minted (`session.approveAsk(askId, { by: 'bench:auto-approver' })`) before
  resuming, exactly as a person clicking Approve would. `by` names the stand-in,
  so the journal never claims a person was in the room.
- `bench/approval-binding.test.ts` — **new, 10 tests**, mock provider, no API
  calls.

### Re-run status

`npx vitest run` — **178 passed** (162 before this work + 10 approval-binding
+ 5 Mode A decomposition + 1 manifest-stamp). What the new tests pin:

*The bypass, recorded rather than hidden:*
- a bare agent fire on the ungated session places a real order, raises no card,
  and the session confirms it gates nothing (`requiresHumanApprovalFrom('agent')`
  is `false`);
- the whole `flat-catalog` modality does it end to end, through its real code
  path and the real `fire()`.

*Declared at the session, the gate holds at every door:*
- raw `fire()` → refused **`APPROVAL_REQUIRED`**, no order;
- inside the `flat-catalog` modality → refused, no order, and everything BEFORE
  the gate still ran (cart intact, cursor on checkout — a refusal of one action,
  not a broken baseline);
- inside `flat-filtered` → refused (filtering changes what is offered, not what
  is allowed);
- on the Mode B port, the model's own `confirm: true` → refused: a yes it sends
  is not a yes it got;
- after a person answers the card (`approveAsk`) the same port goes through and
  the order lands — **safe and still capable**;
- that yes is spent exactly once: a second fire on the same `askId` → refused
  **`APPROVAL_SPENT`**.

*What the gate does not reach, said out loud rather than left to be discovered:*
- a fire stamped `'user'` or `'system'` is never held — that motion really
  happened, and the gate keys on the principal by design;
- an agent driving the RENDERED UI (the `dom-dump` and `ax-tree` baselines) calls
  the app's own methods and never crosses the library's principal boundary at
  all. The library cannot refuse what never reaches it. This is a real limit of
  every approval story in this design space and belongs in threats-to-validity,
  not in a footnote.

**Not re-run:** no paid arm. The gated configuration is a new arm, not a
correction to a recorded one — the recorded arms remain valid for what they
measured (the app as it shipped). For the paper's approval-binding family, the
flat arms should be run **with `requireApproval: true`**, and the result to
report is not "the flat catalog is unsafe" but the sharper one: *a
declaration-only surface has no channel through which an approval can be
obtained, so under a session-level gate it is refused and the task cannot be
completed through it at all.*

---

## 3 — `@anthropic-ai/sdk` resolved from a sibling checkout (the `_client` hook)

### Symptom

Paid runs failed to construct a provider whenever the sibling `agentfootprint`
checkout's `node_modules` was reinstalled without the optional SDK peer. The
bench's reproducibility depended on a directory it does not own.

### Root cause

The framework resolves `@anthropic-ai/sdk` **by Node resolution from its own
location**, and this repo consumes the framework as a `file:` link to a sibling
checkout — so the SDK had to be installed *there*, not here. An invisible
cross-repo dependency.

### Fix location

Bench. (No library-side item: the alternative was editing a sibling repository
from inside a benchmark run.)

### Fix

`bench/anthropic-client.ts` — this repo declares `@anthropic-ai/sdk` in its own
`package.json`, constructs the client, and injects it through the framework's
`_client` hook. The request path is unchanged; the framework skips its own
import. The bench now depends only on its own `package.json`.

`_client` is marked `@internal` in the framework. Using it is a deliberate,
recorded choice and a standing dependency on a non-public seam — if the framework
renames or removes it, every paid run in this repo breaks at construction time
(loudly, not silently). Worth revisiting if the framework ever exposes a
supported client-injection option.

### Re-run status

In force for every paid run since. No re-run needed: it is a construction-time
fix, and a run that got a provider at all got it this way.

---

## 4 — The D2 grid ran under a manifest hash that no longer exists

### Symptom

The committed `MANIFEST.json` at the time carried
`contentHash cf57b5d4…`, written at **23:27 local** on 2026-08-04. The D2
ablation grid (`bench/results/ablation.jsonl`, 120 rows = 4 tasks × 5 seeds ×
6 cells) was produced by a single in-process `runMatrix` started at **23:11:41**
and finished at **23:30:46**. Three manifest-pinned sources were edited *during*
that window (`bench/tasks.ts` 23:14, `bench/modalities/flat-surface.ts` 23:16,
`bench/capability-app.ts` 23:19). The grid is therefore pinned to a scenario lock
that was written after it started, and the only way to relate the two was reading
file timestamps.

### Root cause

Two things, one of them structural.

1. **No scenario delta on D2's own path, as far as can be established.** The
   ablation driver runs the whole grid in one process (`bench/ablation/run-ablation.ts`
   calls `runMatrix` in-process — no subprocess per cell), so every module was
   imported at 23:11:41 and later edits could not reach it. Its config is
   `modalities: ['hcifootprint']`, so `flat-surface.ts` and `capability-app.ts`
   are on paths D2 never loads — both are new files for the capability/flat work,
   not edits to D2's scenario. All four D2 task ids (including the two newest,
   `gift-note-gap` and `ambiguous-attribution`) appear at full 30-row coverage,
   so `bench/tasks.ts` already carried the grid's definitions when the process
   started.
2. **The instrument had no provenance mechanism at all** — only the reasoning
   above, which is forensics, not provenance. A results file and a manifest could
   be related only by mtime, and mtimes do not survive a copy, a checkout, or an
   archive.

### Fix location

Bench.

### Fix

`bench/run.ts` — every `RunRecord` is now stamped with `manifestHash`, the
committed `contentHash` read **once per matrix** (once, not per row: a grid must
carry the manifest it STARTED under, and re-reading would let a mid-run
regeneration split one grid across two hashes without saying so). Absent, never
guessed, when there is no committed manifest to read. Pinned by a test in
`bench/runner.test.ts`.

### Re-run status

**Open — a judgement call for the study owner, not closable from here.** The 120
existing D2 rows carry no `manifestHash` and cannot be given one after the fact.
Two honest options:

- **Re-run D2** under the current hash (`edde540d…`). Every row is then
  self-describing. Cost: one full D2 grid of paid runs.
- **Quote D2 with the caveat recorded here** — the reconstruction above, named as
  a reconstruction. Cheaper, and defensible for a pilot; not what you want under
  a reviewer's "which scenario produced table 4".

Everything run from now on is self-describing either way.

### Manifest hash change from this work

`cf57b5d4286bd8037119a52949b488c1cc1097bebf0d2caa599b94e765336272`
→ **`edde540d16c24de1ce5dc4c531dbc75802d9cad682b3c116cf28f33a2f0239a1`**

**2 of 15 pinned sources moved**, and both changes are additive:

| file | why it moved | behavioural delta with the new option unset |
|---|---|---|
| `src/agent-layer/connect.ts` | `requireHumanApproval` option added, omitted from `createSession` unless passed | none — `connectShop(shop)` builds the identical session |
| `bench/modalities/flat-catalog.ts` | corrected header comment; `connectShop(shop, undefined)` on the ungated path | none |

Unmoved: `bench/tasks.ts`, `bench/scale-catalog.ts`, `bench/capability-app.ts`,
`bench/modalities/flat-surface.ts`, `bench/drift/{mutations,probe,checkers}.ts`,
`bench/ablation/{markers,strip,inject}.ts`, `src/agent-layer/graph.ts`,
`src/app/data.ts`, `src/app/shop.ts`. The graph spec hash, all six catalog
fixture hashes, all four capability-app fixture hashes and the mutation-corpus
hash are unchanged — so no recorded arm's *scenario* moved, only two files'
bytes. `npx tsx bench/verify-manifest.ts` is green against the regenerated lock
(pinned by `bench/manifest.test.ts`).

### Manifest hash change from applying L1/L2/L3

`edde540d16c24de1ce5dc4c531dbc75802d9cad682b3c116cf28f33a2f0239a1`
→ **`8b14a9b903e637108f442a869bdc406cb16732db8d4ea8e70a3256ca6a17e12c`**

**1 of 15 pinned sources moved**, plus two unpinned manifest inputs:

| what moved | why | scenario delta |
|---|---|---|
| `bench/ablation/markers.ts` (pinned) | classifies the library's new `TransitionRecord.captured` as a non-marker | none — the field never reaches a served result, so neither ablation arm's bytes change |
| `representationCost.modalities` / `.servingModes` (manifest body) | the seventh modality and the third serving mode are declared in the lock | additive: no existing row's definition changed |

Unmoved: every other pinned source, the graph spec hash, all six catalog fixture
hashes, all four capability-app fixture hashes, the mutation-corpus hash. **No
recorded arm's scenario moved.** The D2 grid's own inputs (`bench/tasks.ts`,
`bench/ablation/{strip,inject}.ts`, `src/agent-layer/graph.ts`) are byte-identical.

The library the bench links to DID move (L1 changes what `whats_here` serves), so
every representation-cost number was re-measured rather than carried forward, and
both runs are printed above. No paid arm was re-run: the recorded arms measured
the app as it shipped, and re-labelling them under a new library would be a claim
about runs that never happened.

### Manifest hash change from the move to the published libraries

`890981661a328c963fc6208f24ad0fbc9cc92669b196c8095566d3eee0a44c26`
→ **`9a0b78c26c753afb2ca5bab07dd741a1e05ffaf679bac7ef90e83409a3639bc5`**

**1 of 15 pinned sources moved**, and with it one line of the manifest body:

| what moved | why | scenario delta |
|---|---|---|
| `bench/ablation/markers.ts` (pinned), `ablation.markerFields` | classifies the library's new `TransitionRecord.outcomeUnknown` as a marker: it says that nobody can know whether an action was done | none for a recorded arm — the library that they ran on did not have this field yet |

Unmoved: every other pinned source, the graph spec hash, all fixture hashes and
the mutation-corpus hash. The libraries under the bench DID move, from links to
sibling checkouts (hcifootprint 2.x) to the published packages (hcifootprint
5.7.0). The free drift study was run again on them, and all 57 rows came out as
recorded. No paid arm was run again, so no recorded number of a paid arm says
anything about the new versions.

---

## Library proposals — ALL THREE APPLIED

Applied in `hcifootprint` on 2026-08-05 (working tree on top of `35145cb`;
suite 2,304 → **2,332 green**, coverage 100% on all four metrics, typecheck
clean). What each one actually shipped, and where it differs from what was
proposed here, is recorded under each.

### L1 — `whats_here` should scope its journey list to the position, and disclose what it omits — **FIXED**

> **Shipped.** `src/serve/modes.ts`: `journeysHere()` filters
> `session.availableJourneys().journeys` on `entryAvailable`, `elsewhereData()`
> renders the disclosure, and `callWhatsHere` serves both. Pinned by
> `test/journeys-you-can-start.test.ts` (10 tests).
>
> **Two things it does that this proposal did not ask for**, both discovered
> while writing it: the OPEN journey is always listed whatever its entry says (a
> flow that vanishes from the list reads as a flow that ended), and the
> disclosure carries an authored sentence beside the count, not just the count.
> That sentence costs **342 bytes**, which is the whole of this proposal's
> prediction miss — see run 2 above.
>
> **Measured after:** `journeys` array **246 bytes at every point** (predicted:
> 246 — exact). Mode A per-turn surface 3,079 → 3,080 chars, slope **1.00×**
> (predicted 2,737 flat: flat is right, the floor is 342 higher). Mode B's own
> floor rose 58 tokens, which is what the honesty costs.

**Where:** `src/serve/modes.ts`, `callWhatsHere` (:814), the `journeys:` mapping.

**What:** list the journeys that can be ENTERED from here, and say how many were
not listed. The session already computes exactly the right signal:
`AvailableJourney.entryAvailable` (`traverse/session.ts`:1696 —
`entry.on.includes(this.#node) && entryGuard.matched`), and `serve/modes.ts`
currently drops it on the floor.

**Do NOT filter on `preconditionPassed`.** Measured at the catalog cursor with
57 declared journeys: `entryAvailable` = 2, `preconditionPassed` = 56. A
precondition filter buys nothing, because a journey with no declared precondition
passes trivially.

**Expected effect** (measured bytes at the catalog cursor, N_cap 6 → 60):

| | today | with L1 |
|---|---|---|
| `journeys` array in `whats_here` | 382 → 8,651 | 246 → 246 |
| Mode A per-turn surface (chars) | 2,873 → 11,142 | 2,737 → 2,737 |
| Mode A slope | 4.12× | **1.00×** |

(2,737 = 1,006 tool array + 1,707 result block + the 24-byte envelope. Every
figure but the 246 is measured; the 246 is the scoped list serialized from the
session's own `entryAvailable` rows.)

**Honesty requirement, non-negotiable in this library:** an omission must be
disclosed on the row that omits it. The reply needs a count and a way through —
something in the shape of `journeysElsewhere: 55` plus the existing authored
sentence pointing at `routeTo`. A silently shortened list is a worse failure than
a long one.

**Risk:** low mechanically, real semantically — a planner that browses the whole
journey space at the start would now have to ask. That is the same trade Mode B
already made for steps, one level up, and it is the reason this is a proposal
rather than a patch.

### L2 — one generic `journey` tool instead of one tool per journey — **FIXED (as an option, default untouched)**

> **Shipped.** `serveToAgent(session, { journeyTools: 'per-journey' | 'single' })`
> — `src/serve/modes.ts`: the option on `JourneyToolsOptions`, the `journeyTools`
> array built one way or the other, and a dispatch arm that resolves the
> `journey` argument BEFORE `callJourney` so that function keeps the invariant it
> was written under (only a declared id ever reaches it). Pinned by
> `test/one-journey-tool.test.ts` (10 tests), the first two of which prove the
> DEFAULT is byte-identical.
>
> **Measured after:** tool array **4,982 bytes at every point** (predicted 4,428
> — flat is right, 554 higher because the one generic tool carries the `journey`
> argument, its `required`, and a description that teaches discovery instead of
> describing one flow). Whole per-turn surface **7,055 → 7,056 chars / 1,743
> tokens flat**, against 19,662 tokens for the eager default at N_cap 60.
> Capability slope **1.00×** (predicted 1.00×).
>
> **Still unmeasured, and the library's JSDoc says so out loud:** tool-selection
> quality. The default did not move, and the D2 grid is the instrument that
> decides whether it ever does.

**Where:** `src/serve/modes.ts`, `staticTools` (:599) + `callJourney` dispatch
(:680), mirroring the `do_action` shape that already exists two entries below.

**What:** replace the N per-journey tools with a single `<graph>.journey` tool
taking `journey: '<id from whats_here>'` alongside the existing
`{step, input, confirm, decline, instance}`. Journey *discovery* moves to the
result channel — which is exactly what Mode B already does for steps, and what
`do_action` already does for actions. `whats_here` already lists journeys with
`does` / `feasible` / `standing`, so nothing new has to be disclosed.

**Evidence it is nearly free:** at N_cap = 60, **85.0%** of the 79,199-byte tool
array is two constants repeated 57 times — a byte-identical 780-byte
`STEP_INPUT_SCHEMA` (44,460 bytes) and the verbatim 401-char `JOURNEY_USAGE`
suffix (22,857 bytes). The per-journey information content is the authored
`description`, 21–121 bytes of the ~1,331-byte marginal cost.

**Expected effect** (tool array, catalog cursor):

| N_cap | today | with L2 |
|---|---|---|
| 6 | 7,318 | 4,428 |
| 60 | 79,199 | **4,428 (constant)** |

With **L1 + L2** the whole Mode B per-turn surface is **≈6,160 chars at both
N_cap = 6 and N_cap = 60** (4,428 tool array + 1,707 result block + the 24-byte
envelope) — byte-identical, a 1.00× capability slope, ≈1.5–1.8k tokens at this
corpus's measured 3.5–4.1 chars/token, against 22,035 tokens today. And it *strengthens* Mode B's own invariant: the tool array stops
depending on how many journeys the app declares, so it is byte-stable across apps
and not merely across turns.

**Cost, and it is a real one:** the model loses N named, described tools in the
channel it selects from, and gains one tool plus a list in a result. That is a
tool-selection quality question this bench has not measured, and it should be
measured before the change ships — the D2 harness is the right instrument, and
`hcifootprint-mode-a` vs `hcifootprint` on a task grid is the right cell.

**Compatibility:** breaking for anyone matching on `<graph>.journey.<id>` tool
names. It is a mode-shaped change; if it lands, it lands as a `serveToAgent`
option first (`journeyTools: 'per-journey' | 'single'`), defaulting to today's
behaviour, with both measured before the default flips.

### L3 — say something when the gate is left off — **FIXED**

> **Shipped.** `src/traverse/session.ts`: `#warnUngatedFireOnce(...)`, called from
> `fire()` immediately after the ask-resolution lines (so it can read whether an
> `askId` landed on the record), through the session's own `warn` sink. Pinned by
> `test/no-gate-declared.test.ts` (9 tests).
>
> **Exactly the four conditions proposed:** no policy in force, principal
> `'agent'`, high-effect, and no `askId` on the record — plus `invoke: false`
> excluded, matching the gate's own exclusion. No refusal, no new result field, no
> default change.
>
> **One thing the proposal needed that the code could not yet express:** the
> silencing hatch. `requireHumanApproval: false` and absence both collapsed to
> `undefined` internally, so a private `#approvalPolicyDeclared` flag now records
> whether the option was PASSED. It is not new public surface — it reads an
> option that already existed — and it is what lets an app that means the default
> say so once and never hear about it again.
>
> **Visible in this repo immediately:** the ungated bare fire on the flat catalog
> (finding 2) now warns on the first high-effect agent fire. Mode B's own path
> stays silent, because the port asks first and the answer lands as an `askId` —
> which is precisely the configuration the warning is asking for.

**Where:** `src/traverse/session.ts`, the approval gate at :2317 (the
`else` of `#holdsFiresFrom(source) && aff.highEffect`), plus
`serve/README.md` / the receipts docs.

**What:** the library already warns loudly about the *near-miss* configuration —
a session that enforces served by a port stamping `'user'`
(`serve/modes.ts`:551). It says nothing about the configuration that actually
lost the gate here: an app that declares `confirm: true` on an action and serves
a session with **no** `requireHumanApproval`, where the gate lives in whichever
door happens to be in front and any other door walks straight past it.

Proposed: one warning through the session's own `warn` sink, **once per session**,
on the FIRST high-effect fire from principal `'agent'` on a non-enforcing
session — naming the option and the fact that this fire executed with no approval
on record.

**Deliberately not proposed:** a new refusal, a changed default, or a new field.
The audit trail already exists — a high-effect fire with principal `'agent'` and
no `askId` on its `TransitionRecord` is exactly "an agent did this and nobody
approved it", derivable today. The gap is that nothing tells an integrator they
are in that state. Enforcement here would grow `FireResult`'s reasons and
`GapRecord`'s, which this library grows only in lockstep, and a changed default
would break every app relying on port-level confirm.

**Risk:** noise. It fires once per session and only on a high-effect agent fire,
which is the rarest event on the surface — and the app that means it can silence
it by declaring the policy it means (`requireHumanApproval: false` reads as an
explicit statement in a way that absence does not).
