# dress-shop-demo

A small dress store that becomes an **agent-operable application** — told in three commits,
because the diff *is* the demo.

## The three commits

| Commit | What it adds | What it proves |
|---|---|---|
| 1 | **The application, and nothing else.** A store with subscribers, a tiny router, plain handler methods. | The unbiased baseline — built with zero knowledge of any agent layer. |
| 2 | **The agent layer** ([HCIFootprint](https://github.com/footprintjs/hcifootprint)): `src/agent-layer/graph.ts` (the declared skill graph) + `connect.ts` (three wires: store subscription → tap, router → tool mount/unmount + cursor, existing handlers registered **by reference**). | `git diff <commit1> <commit2> -- src/app` → **empty**. The app's own code did not change. The integration tests show position-aware tools, inference-attributed user actions, an agent purchase inside a skill frame, guards mirroring the app's invariants, and hostile catalog text confined to the data channel. |
| 3 | **The assistant** ([agentfootprint](https://github.com/footprintjs/agentfootprint) + Claude): chat drives the same session the user's clicks flow through. | The whole family in one loop — and **human-in-the-loop by checkpoint**: placing an order pauses the agent run (footprint pause/resume via `askHuman`), you approve at the prompt, the run resumes with your answer. The dispatcher refuses to fire high-effect actions without a real approval. |

The pitch this proves: *an agentic version of your application with zero backend changes and zero
component changes* — the agent inherits the signed-in user's capability envelope by driving the
app's existing handlers, which call the backend through its existing, already-enforced paths.

## Run it

```bash
npm install
npm test            # commits 1+2: the app's tests + the integration proof (no API key needed)

cp .env.template .env   # add your ANTHROPIC_API_KEY
npm run chat        # commit 3: the assistant
# you> find me a red dress and buy it
# confirm> Place the order for 1 item ($120)? (yes/no)
```

`npm run serve` opens the same shop as a web page, with the assistant beside it. Only this computer can reach it, and only
the shop's own page may use it: it talks on your key, so no other web page and no other computer gets an answer.

`/state` and `/brief` at the prompt show the live projected state and the agent's own
session context. `.env` is gitignored; only `.env.template` is committed.

## The same shop on one list

```bash
npm run serve:list      # http://localhost:5180, with Claude Haiku 5.5. Once MOST_DOLLARS (default 1) are spent, it asks Claude nothing more.
```

Here all that can be done in the shop stands in one list ([FootTrail](https://github.com/footprintjs/foottrailjs)), for
the person and the agent alike, and so does all that has happened. The page shows it on the left. `src/app` is untouched
in this mode too.

- The agent has two tools, `look` and `ask`, whatever the shop offers.
- Before an order the shop asks the person by itself, and names the dresses and the price. The model has no word in that
  question. A yes counts only for the question that the person has read, and only while things are as it says: when the
  cart has changed meanwhile, nothing is ordered. Whoever writes something in place of a yes has not said yes.
- When the person has done something in between, the agent is told of it before it can act. An order that the person has
  placed on the page meanwhile is not placed again, also when they say yes to the agent's question afterwards.
- The debugger (`/debug`) shows here too what the model has read and chosen. Only its two extras that ask Claude by
  themselves are closed, as they would cost money beside the limit.

| File | Its one job |
|---|---|
| `src/agent-layer/one-list.ts` | opens the list, puts the session's actions on it, and adds two of the shop's own: a lookup for the dresses on the screen, and the way back to them, which the session's map does not have. It also says when a press has changed nothing, as nobody would hear of its end otherwise |
| `src/chatbot/list-agent.ts` | builds an AgentFootprint agent with the two tools |
| `src/chatbot/list-assistant.ts` | carries the talk on, and stops where only the person can answer |
| `src/chatbot/claude.ts`, `purse.ts` | the model, and what it has cost |
| `src/web/clicks.ts`, `record.ts` | note a person's press, and show who has done what |
| `src/web/own-page.ts` | tells whether a request comes from the shop's own page, and lets no other page show the shop in a frame. All modes use it |
| `src/web/question.ts` | gives each question a name of its own, so that a yes counts for no other one. All modes use it |

The tests of this mode (`test/one-list.test.ts`, `test/clicks.test.ts`, `test/purse.test.ts`) play the model, so they need
no key. `test/question.test.ts` and `test/own-page.test.ts` start the real server, with a stand-in for Claude's service.
