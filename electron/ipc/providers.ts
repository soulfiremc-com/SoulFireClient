import { Schema } from "effect";
import {
  executeProviderRequest,
  validateProviderRequest,
} from "../../src/lib/provider-request-policy";
import type { HandleIpc } from "./handle";

const RequestId = Schema.Finite.check(Schema.isInt()).check(
  Schema.isGreaterThanOrEqualTo(0),
);

/**
 * Tracks running provider requests per window, so a renderer can cancel the
 * requests it started and no others.
 */
export class ProviderRequests {
  private readonly pending = new Map<string, AbortController>();

  start(owner: number, id: number): { signal: AbortSignal; done: () => void } {
    const key = `${owner}:${id}`;
    this.pending.get(key)?.abort();
    const controller = new AbortController();
    this.pending.set(key, controller);
    return {
      signal: controller.signal,
      done: () => {
        if (this.pending.get(key) === controller) this.pending.delete(key);
      },
    };
  }

  abort(owner: number, id: number): void {
    this.pending.get(`${owner}:${id}`)?.abort();
  }

  get size(): number {
    return this.pending.size;
  }
}

/** Provider requests run in the main process to avoid browser CORS limits. */
export function registerProvidersIpc(
  handleIpc: HandleIpc,
  fetcher: (input: string, init?: RequestInit) => Promise<Response>,
): void {
  const requests = new ProviderRequests();
  handleIpc(
    "providers:request",
    Schema.Tuple([Schema.Unknown, RequestId]),
    async (window, request, id) => {
      validateProviderRequest(request);
      const { signal, done } = requests.start(window.webContents.id, id);
      try {
        return await executeProviderRequest(request, fetcher, signal);
      } finally {
        done();
      }
    },
  );
  handleIpc("providers:abort", Schema.Tuple([RequestId]), (window, id) => {
    requests.abort(window.webContents.id, id);
  });
}
