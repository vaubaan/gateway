/**
 * Who waits for a request (ADR bounded-wait-for-a-decision): a `vaubaan__request` given a
 * `timeout_seconds` sleeps here between two reads of the store, and every act that moves a
 * request out of `open` wakes it through `requestAnswered` (the same call that tells the generic
 * addresses), so a grant reaches the agent at once in this process. A wait never trusts the wake
 * alone: it reads the store again on waking and at each heartbeat, which covers a decision taken by
 * another process and an expiry no act announced (`effectiveState`).
 *
 * single-process only: the waiters live in memory; another process's decision is seen at the
 * next heartbeat of the wait.
 */

export interface RequestWatch {
  /**
   * Resolves `true` when `requestId` is announced answered before `ms`, `false` when the
   * delay ran out or `signal` aborted. Never rejects.
   */
  sleep(requestId: string, ms: number, signal?: AbortSignal): Promise<boolean>;
  /** Wakes every wait on `requestId`. */
  answered(requestId: string): void;
  /** How many waits are asleep (tests). */
  readonly size: number;
}

export function createRequestWatch(): RequestWatch {
  const waiters = new Map<string, Set<() => void>>();
  let size = 0;

  return {
    sleep(requestId, ms, signal) {
      return new Promise<boolean>((settle) => {
        if (signal?.aborted) return settle(false);
        let done = false;
        const set = waiters.get(requestId) ?? new Set<() => void>();
        waiters.set(requestId, set);
        const finish = (woken: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          set.delete(wake);
          if (set.size === 0) waiters.delete(requestId);
          size -= 1;
          settle(woken);
        };
        const wake = () => finish(true);
        const onAbort = () => finish(false);
        const timer = setTimeout(() => finish(false), Math.max(0, ms));
        // A sleeping wait never keeps the process alive on its own.
        timer.unref?.();
        signal?.addEventListener('abort', onAbort, { once: true });
        set.add(wake);
        size += 1;
      });
    },
    answered(requestId) {
      for (const wake of [...(waiters.get(requestId) ?? [])]) wake();
    },
    get size() {
      return size;
    },
  };
}
