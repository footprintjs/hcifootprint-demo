/** Claude's service on this computer, for tests with the real server. It plays its answers one after the other, and costs nothing. */
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Block = { type: 'text'; text: string } | { type: 'tool_use'; name: string; input: object };
/** In place of an answer. The shop does not ask again after this one, as it would after a broken line. */
export const NO_CREDIT = { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low.' } } as const;
type Answer = Block | typeof NO_CREDIT;

const USAGE = { input_tokens: 1, output_tokens: 1 };

function whole(block: Block, count: number) {
  const content = block.type === 'text' ? block : { ...block, id: `toolu_${count}` };
  return { id: `msg_${count}`, type: 'message', role: 'assistant', model: 'stand-in', content: [content], stop_reason: block.type === 'text' ? 'end_turn' : 'tool_use', stop_sequence: null, usage: USAGE };
}
/** The same in pieces, as the service sends it to who asks for a stream. */
function inPieces({ content: [block], stop_reason, ...message }: ReturnType<typeof whole>): string {
  const [begun, delta] =
    block!.type === 'text'
      ? [{ type: 'text', text: '' }, { type: 'text_delta', text: block!.text }]
      : [{ ...block, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(block!.input) }];
  return [
    { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
    { type: 'content_block_start', index: 0, content_block: begun },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: USAGE },
    { type: 'message_stop' },
  ].map((piece) => `event: ${piece.type}\ndata: ${JSON.stringify(piece)}\n\n`).join('');
}

/** @param answers One can also be made when it is asked for, so that something happens before it. */
export async function openStandIn(answers: readonly (Answer | (() => Promise<Answer>))[]) {
  let count = 0;
  const service = createServer(async (req, res) => {
    let asked = '';
    for await (const part of req) asked += part;
    const next = answers[count++]!;
    const block = typeof next === 'function' ? await next() : next;
    if (block.type === 'error') {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify(block));
      return;
    }
    const answer = whole(block, count);
    const wantsPieces = (JSON.parse(asked) as { stream?: boolean }).stream === true;
    res.writeHead(200, { 'content-type': wantsPieces ? 'text/event-stream' : 'application/json' });
    res.end(wantsPieces ? inPieces(answer) : JSON.stringify(answer));
  }).listen(0, '127.0.0.1');
  await once(service, 'listening');
  return {
    url: `http://127.0.0.1:${(service.address() as AddressInfo).port}`,
    /** How often it was asked. */
    count: () => count,
    close: () => void service.close(),
  };
}
