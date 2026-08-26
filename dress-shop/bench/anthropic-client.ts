/**
 * The provider factory the bench uses for every PAID run.
 *
 * Why this file exists rather than calling `anthropic({...})` directly: the
 * framework resolves `@anthropic-ai/sdk` by NODE RESOLUTION FROM ITS OWN
 * LOCATION, and this repo consumes the framework as a `file:` link to a sibling
 * checkout. So the SDK has to be installed in THAT checkout, not this one —
 * an invisible cross-repo dependency that breaks the bench whenever the sibling
 * repo's node_modules is reinstalled without the optional peer. It broke here.
 *
 * The fix is to stop depending on where the framework happens to look: this
 * repo declares `@anthropic-ai/sdk` itself, constructs the client, and hands it
 * over. Nothing about the request path changes — the framework skips its own
 * import and uses the client it was given. The bench now depends only on its
 * OWN package.json, which is the property a reproducible instrument needs.
 *
 * (`_client` is the framework's documented injection point. It is marked
 * internal there; using it is a deliberate, recorded choice — the alternative
 * was editing a sibling repository from inside a benchmark run.)
 */
import Anthropic from '@anthropic-ai/sdk';
import { anthropic } from 'agentfootprint/providers';
import type { LLMProvider } from 'agentfootprint/providers';

export interface BenchProviderOptions {
  readonly model: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

/** An Anthropic-backed provider whose SDK client is resolved by THIS package. */
export function benchProvider(opts: BenchProviderOptions): LLMProvider {
  const client = new Anthropic({
    apiKey: process.env['ANTHROPIC_API_KEY'] ?? '',
    timeout: opts.timeoutMs ?? 120_000,
    maxRetries: opts.maxRetries ?? 3,
  });
  return anthropic({
    defaultModel: opts.model,
    timeout: opts.timeoutMs ?? 120_000,
    maxRetries: opts.maxRetries ?? 3,
    // The framework's injection point; typed against its structural client shape.
    _client: client as unknown as Parameters<typeof anthropic>[0] extends { _client?: infer C } ? C : never,
  });
}
