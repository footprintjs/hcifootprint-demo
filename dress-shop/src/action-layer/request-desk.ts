/**
 * THE DESK — the adapter-side map from requestId to the live handle.
 *
 * Settling a request (answer / decline / withdraw) is HANDLE-owned in the
 * library: possession of the handle is the capability, the same law as
 * surface retirement. A browser only ever holds the requestId from a
 * snapshot, so the WEB adapter — not the library — keeps this map and
 * routes an HTTP settle back to the one handle it belongs to.
 *
 * Refusals come back as VALUES here ({ ok: false, refused }) instead of
 * throws, because over HTTP a refusal is a 200 with a teaching sentence —
 * the offered-set law's refusal is content the page must SHOW, not an
 * error to swallow.
 */
import type { ActionRuntime, InputRequestHandle, InputRequestSnapshot } from 'hcifootprint';

export type SettleDoor = 'answer' | 'decline' | 'withdraw';

export type SettleOutcome =
  | { readonly ok: true; readonly snapshot: InputRequestSnapshot }
  | { readonly ok: false; readonly refused: string };

export class ShopRequestDesk {
  readonly #runtime: ActionRuntime;
  readonly #handles = new Map<string, InputRequestHandle>();

  constructor(runtime: ActionRuntime) {
    this.#runtime = runtime;
  }

  /** Every request the adapter opens passes through here once. */
  track(handle: InputRequestHandle): InputRequestHandle {
    this.#handles.set(handle.ref.requestId, handle);
    return handle;
  }

  /** The still-open requests, oldest first — what the page polls. */
  list(): readonly InputRequestSnapshot[] {
    return this.#runtime.openRequests();
  }

  settle(input: {
    readonly id: string;
    readonly door: SettleDoor;
    readonly value?: string;
    readonly reason?: string;
  }): SettleOutcome {
    const handle = this.#handles.get(input.id);
    if (handle === undefined) {
      return {
        ok: false,
        refused: `request '${input.id}' is not on this desk — it was never opened here, or the session was reset.`,
      };
    }
    try {
      const snapshot =
        input.door === 'answer'
          ? handle.answer(String(input.value ?? ''), 'user')
          : input.door === 'decline'
            ? handle.decline('user', input.reason)
            : handle.withdraw(input.reason);
      return { ok: true, snapshot };
    } catch (refusal) {
      // The library's teaching sentence, verbatim — for an unoffered answer
      // the request is STILL OPEN, and the page shows exactly these words.
      return {
        ok: false,
        refused: refusal instanceof Error ? refusal.message : String(refusal),
      };
    }
  }
}
