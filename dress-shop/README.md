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

`npm run serve` opens the same shop as a web page, with the assistant beside it. It talks on your key, so no other computer
and no other web page gets an answer from it. Its `/api` addresses answer the shop's own pages and programs on this computer
(`curl http://localhost:5178/api/inspect`), but not the address line of a browser.

Neither `npm run chat` nor `npm run serve` has a limit in dollars. The shop on one list, below, has one.

`/state` and `/brief` at the prompt show the live projected state and the agent's own
session context. `.env` is gitignored; only `.env.template` is committed.

## The same shop on one list

```bash
npm run serve:list      # http://localhost:5180, with Claude Haiku 5.5. After each start it may spend about MOST_DOLLARS (default 1).
```

Here the actions of the shop stand in one list ([FootTrail](https://github.com/footprintjs/foottrailjs)), for the person
and the agent alike, and so does all that has happened. The page shows that on the left. `src/app` is untouched in this
mode too.

- The agent has two tools, `look` and `ask`, whatever the shop offers.
- Before an order the shop asks the person by itself, in its own words: the dresses and the price. What the model sends
  along is not in that question. A yes counts only for the question that the person has read, and only while things are as
  it says: when the cart has changed meanwhile, nothing is ordered. Whoever writes something in place of a yes has not
  said yes. (In the older modes the model writes the question, and a yes lets it place one order with whatever is in the
  cart by then.)
- When the person has done something in between, the agent is told of it before it can act. An order that the person has
  placed on the page meanwhile is not placed again, also when they say yes to the agent's question afterwards.
- The debugger (`/debug`) shows here too what the model has read and chosen. Its two extras that ask Claude on a click are
  not there, as they would cost money beside the limit.

| File | Its one job |
|---|---|
| `src/agent-layer/one-list.ts` | opens the list, puts the session's actions on it, and adds two of the shop's own: a lookup for the dresses on the screen, and the way back to them, which the session's map does not have. It also says when a press has changed nothing, as nobody would hear of its end otherwise |
| `src/chatbot/list-agent.ts` | builds an AgentFootprint agent with the two tools |
| `src/chatbot/list-assistant.ts` | carries the talk on, and stops where only the person can answer |
| `src/chatbot/claude.ts`, `purse.ts` | the model, and what it has cost |
| `src/chatbot/key.ts` | keeps `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `OPENAI_API_KEY` out of the error texts, on the page and in the terminal. All modes use it |
| `src/web/clicks.ts`, `record.ts` | note a person's press, and show who has done what |
| `src/web/own-page.ts` | tells the shop's own page from all other pages, and lets none of them show the shop in a frame. All modes use it |
| `src/web/question.ts` | gives each question a name of its own, so that a yes comes in once, and only while that question is open. All modes use it |
| `src/web/placed.ts` | says on the page that an order is placed, when the reply after a yes does not name it. All modes use it |

No test of this mode needs a key. `test/one-list.test.ts` and `test/clicks.test.ts` play the model. `test/purse.test.ts`,
`test/question.test.ts` and `test/placed.test.ts` start the real server too, with a stand-in for Claude's service.
`test/own-page.test.ts` and `test/key.test.ts` start it without one, as nothing of theirs reaches Claude. `test/page.test.ts`
uses the page in Google Chrome. Where there is no Chrome it is skipped, but not on GitHub.
