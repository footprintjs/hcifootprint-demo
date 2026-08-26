/**
 * The token ruler's determinism properties. No network: these test the cache
 * contract, which is what makes the representation-cost tables reproducible
 * offline from the committed artifact.
 */
import { describe, expect, it } from 'vitest';
import { TOKENIZER_MODEL, cacheKey, tokenCounter } from './tokenizer.js';
import { flatCatalogRepresentation } from './representation-cost.js';
import { DRESS_SHOP_DECLARATION } from '../src/agent-layer/graph.js';

describe('the token cache is content-addressed', () => {
  it('keys on the model AND the text — same text, different model, different key', () => {
    expect(cacheKey('m1', 'hello')).toBe(cacheKey('m1', 'hello'));
    expect(cacheKey('m1', 'hello')).not.toBe(cacheKey('m2', 'hello'));
    expect(cacheKey('m1', 'hello')).not.toBe(cacheKey('m1', 'hello!'));
  });

  it('re-counts a measured representation from the cache alone — no request', async () => {
    // This asserts a property of the STUDY RECORD, not just of the code: the
    // committed token-cache covers the texts the published tables were measured
    // from, so anyone can re-derive them with no key and no network. If the
    // cache is ever cleared this fails, which is the correct alarm.
    const counter = tokenCounter(TOKENIZER_MODEL);
    const measured = flatCatalogRepresentation(DRESS_SHOP_DECLARATION).text;
    expect(await counter.count(measured)).toBeGreaterThan(0);
    expect(counter.stats()).toEqual({ hits: 1, misses: 0 });
  });

  it('refuses to guess: a cold count with no key throws by name', async () => {
    const key = process.env['ANTHROPIC_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];
    try {
      const counter = tokenCounter(TOKENIZER_MODEL);
      await expect(counter.count(`uncached-${Date.now()}-${Math.random()}`)).rejects.toThrow(/never estimated/);
    } finally {
      if (key !== undefined) process.env['ANTHROPIC_API_KEY'] = key;
    }
  });
});
