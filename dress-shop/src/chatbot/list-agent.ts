/** An AgentFootprint agent with the two tools of the one list. One job: build it. */
import { Agent, defineTool, type Watcher } from 'agentfootprint';
import type { LLMProvider } from 'agentfootprint/providers';
import type { AgentTools } from 'foottrailjs/tools';
import { MODEL } from './claude.js';

const ROLE =
  'You are the assistant of a small dress store. You act in the live shop, beside the person who uses it. ' +
  'When they ask about dresses, go and look for them yourself, from every page of the shop: nothing in the cart is lost by that. ' +
  'Keep replies short, and say only what has really happened.';

export function agentOnList({ system, tools, turn }: AgentTools, provider: LLMProvider, watcher: Watcher): Agent {
  const asTool = ({ name, description, inputSchema }: AgentTools['tools'][number]) =>
    defineTool<object>({
      name,
      description,
      inputSchema,
      async execute(input, { toolCallId, signal }) {
        // The call has one name, in the agent's record and on the list.
        const [answer] = await turn([{ name, input, id: toolCallId }], signal);
        return JSON.parse(JSON.stringify(answer)); // only what the model may read, as data
      },
    });
  // A talk may grow long. The budget only says when to warn, and cuts nothing.
  return Agent.create({ provider, model: MODEL, name: 'dress-shop-one-list', contextBudget: { messages: 200_000 } })
    .system(`${ROLE}\n\n${system}`)
    .tools(tools.map(asTool))
    .maxIterations(24)
    .watch(watcher)
    .build();
}
