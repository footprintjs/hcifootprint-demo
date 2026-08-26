# action-layer — making an existing app agent-operable, without touching it

This folder is a worked tutorial for hcifootprint's action protocol (2.x).
The shop in `src/app/` is plain application logic — a store, a router,
handler methods — and it **never imports this folder or the library**
(`test/action-binding.test.ts` pins that). Everything an agent can do to
the shop is declared here, in an adapter the app doesn't know exists.
That separation is the tutorial: this is the shape of the work when the
app already exists and must not be rewritten.

## The recipe, in file order

| file | step | what you declare |
|---|---|---|
| `kinds.ts` | 1. vocabulary | every kind the layer may name (`dress.size`, `order.id`…) — words from the APP's domain, governed by the library's law: matching is exact identity, unknown kinds refuse at connect time |
| `bind.ts` | 2. the adapter | `defineAction` (what a capability IS — contract, input kind, who owns the decision) + `connectAction` (where it lives — this shop, this node) + `declareSurface` (which page can collect/show which kinds) |
| `scenes.ts` | 3. the feature lab | every protocol feature triggerable from the chat by a bracket command, against the LIVE shop — nothing simulated |

Why this order matters: everything the agent later receives — offers,
refusals, walk manifests, input requests — is **derived from the
declarations alone**. There is no second wiring step; if it isn't
declared, it doesn't exist, and the refusal says so in a sentence.

## Try each feature from the chat (`npm run chat`)

Type `[features]` for the list. Each bracket runs the real runtime and
prints the real record, so triggering the feature IS checking it:

- **`[hitl]`** — the agent reaches a value it must not guess (a size) and
  asks you. The offered set comes from live stock, not a hard-coded list.
  Answer `XL` first, on purpose: the refusal **names the offered list and
  the request stays open**, so the wrong attempt costs nothing and your
  real answer still lands. Then `decline <why>` or `withdraw <why>` show
  the other doors — a request never ends by inference from silence.
- **`[hitl late]`** — answer again after it settled. First terminal wins
  and the loser is **kept**: quoted in `lateAnswers`, never adopted.
- **`[walk]`** — a five-step plan admitted up front and executed with no
  model call between steps. The cart really fills; `/state` proves it.
- **`[walk break <reason>]`** — you stop that walk mid-route. The reason
  is REQUIRED and goes on the manifest (`interrupted{by, reason,
  beforeStep}` plus never-reached rows), so the agent replans knowing
  *why* — instead of replanning the same thing. Try `[walk break]` bare:
  the library refuses the reasonless break in its own words.
- **`[walk owned]`** — the agent pre-plans `place-order`, which is
  declared `decisionOwner: 'human'`. The whole plan is refused at
  admission; nothing executed. Ownership is declared, not hoped for.
- **`[channel gap]`** — ask for a governed kind (`gift.wrap`) no page
  collects. The question still goes out (prose is the honest fallback) and
  the miss becomes a **counted** entry in `channelGaps()` — a backlog
  written by actual usage.
- **`[lab on]` / `[lab off]`** — the feature-enable switch (also
  `HCI_LAB=0` in the environment).

## The laws you'll meet, one sentence each

- **What was offered is what was invoked** — offers are derived per step,
  revision-exact; a stale one re-orients instead of dead-ending.
- **The offered-set law** — an answer outside the offered list refuses by
  naming the list, and the request stays open.
- **Absence is established, never assumed** — answer, decline-with-reason,
  withdraw-with-reason, or explicit authority; never silence.
- **First terminal wins, the loser is kept** — late evidence is quoted
  beside the record, never adopted, never reopening.
- **A break carries its reason** — an interrupted walk records who and
  why, at a step boundary, with the remaining steps legible as
  never-reached.

## The web front-end (`npm run serve`)

The browser storefront speaks the same brackets — type `[hitl]` into the
assistant chat. An open request renders as a **panel in the chat**: one
button per offered value, plus a reason field for Decline / Withdraw.
Click-paths and the plumbing behind them:

- `GET /api/requests` — the still-open requests (the page polls this, so
  a request opened from the CLI or a scene shows up in the browser too).
- `POST /api/request/settle` `{ id, door, value?, reason? }` — routed by
  `request-desk.ts`. Settling is HANDLE-owned in the library (possession
  is the capability, the same law as surface retirement); a browser only
  holds the requestId, so the adapter keeps the requestId → handle map.
  That map is an app-layer responsibility on purpose — not a library door.
- A refusal comes back as a 200 with the library's teaching sentence and
  renders inside the panel; the panel stays, because the request is still
  open. The wrong click costs nothing; the right one still lands.

The same scenes are pinned as tests in `test/action-binding.test.ts` —
the chat and the suite run the identical code path (`lab.handle`), and
the desk's settle-by-id flow is pinned there too.
