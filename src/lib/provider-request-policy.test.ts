import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";
import {
  executeProviderRequestUntil,
  executeProviderRequestEffect,
  type ProviderRequest,
  validateProviderRequest,
} from "./provider-request-policy.ts";
import { assertDefined } from "@/lib/assert-defined";

const request: ProviderRequest = {
  url: "https://proxy.webshare.io/api/v2/proxy/list/?mode=direct",
  method: "GET",
  headers: { Authorization: "Token private-key" },
};

test("provider requests reject arbitrary destinations, redirects and unexpected capabilities", () => {
  for (const url of [
    "http://proxy.webshare.io/api/v2/proxy/list/",
    "https://proxy.webshare.io.evil.test/api/v2/proxy/list/",
    "https://proxy.webshare.io:8443/api/v2/proxy/list/",
    "https://user:secret@proxy.webshare.io/api/v2/proxy/list/",
    "https://proxy.webshare.io/api/v2/proxy/list/#secret",
    "https://proxy.webshare.io/api/v2/register/",
    "https://127.0.0.1/admin",
    "file:///etc/passwd",
  ])
    assert.throws(() => {
      validateProviderRequest({ ...request, url });
    });
  assert.throws(() => {
    validateProviderRequest({ ...request, method: "POST" });
  });
  assert.throws(() => {
    validateProviderRequest({ ...request, body: "unexpected" });
  });
  assert.throws(() => {
    validateProviderRequest({
      ...request,
      headers: { Cookie: "session=secret" },
    });
  });
  assert.throws(() => {
    validateProviderRequest({
      ...request,
      headers: { Authorization: "Token key\r\nHost: evil.test" },
    });
  });
});

test("provider requests allow only documented purchase endpoints", () => {
  for (const path of ["calc", "make"])
    validateProviderRequest({
      url: `https://proxy-seller.com/personal/api/v2/key/order/${path}`,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"paymentId":"balance"}',
    });
  assert.throws(() => {
    validateProviderRequest({
      url: "https://proxy-seller.com/personal/api/v2/key/proxy/replace",
      method: "POST",
    });
  });
});

test("HTTP requests omit ambient credentials and disallow redirects", async () => {
  let received: RequestInit | undefined;
  const fetcher: typeof fetch = async (_url, options) => {
    received = options;
    return new Response('{"results":[]}', { status: 200 });
  };
  assert.deepEqual(
    await Effect.runPromise(executeProviderRequestEffect(request, fetcher)),
    {
      status: 200,
      body: '{"results":[]}',
    },
  );
  assert.equal(received?.credentials, "omit");
  assert.equal(received.redirect, "error");
  assert.equal(received.referrerPolicy, "no-referrer");
  assert.equal(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
    (received.headers as Record<string, string> | undefined)?.["Authorization"],
    "Token private-key",
  );
});

const rejectingFetcher: typeof fetch = async () => {
  throw new Error("Request https://provider.test/?password=secret failed");
};

test("network errors do not expose credential-bearing URLs", async () => {
  await assert.rejects(
    Effect.runPromise(executeProviderRequestEffect(request, rejectingFetcher)),
    {
      message: "Provider connection failed",
    },
  );
});

test("requests do not reach the network for invalid endpoints", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return new Response();
  };
  await assert.rejects(
    Effect.runPromise(
      executeProviderRequestEffect(
        { ...request, url: "https://evil.test" },
        fetcher,
      ),
    ),
  );
  assert.equal(calls, 0);
});

test("provider deadlines abort the HTTP request and hide transport details", async () => {
  const scope = Scope.makeUnsafe();
  const clock = await Effect.runPromise(
    TestClock.make().pipe(Effect.provideService(Scope.Scope, scope)),
  );
  let requestSignal: AbortSignal | undefined;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fetcher: typeof fetch = (_url, options) =>
    new Promise((_resolve, reject) => {
      requestSignal = assertDefined(
        options?.signal,
        "Expected the request to have a signal",
      );
      requestSignal.addEventListener(
        "abort",
        () => {
          reject(new Error("secret URL and token"));
        },
        { once: true },
      );
      started();
    });
  const fiber = Effect.runFork(
    executeProviderRequestEffect(request, fetcher).pipe(
      Effect.provideService(Clock.Clock, clock),
    ),
  );
  try {
    await ready;
    await Effect.runPromise(clock.adjust("30 seconds"));
    await assert.rejects(fiber.pipe(Fiber.join, Effect.runPromise), {
      message: "Provider connection failed",
    });
    assert.equal(requestSignal?.aborted, true);
  } finally {
    await fiber.pipe(Fiber.interrupt, Effect.runPromise);
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
});

test("caller cancellation aborts a provider HTTP request", async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | undefined;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fetcher: typeof fetch = (_url, options) =>
    new Promise((_resolve, reject) => {
      requestSignal = assertDefined(
        options?.signal,
        "Expected the request to have a signal",
      );
      requestSignal.addEventListener(
        "abort",
        () => {
          reject(new Error("private credentials"));
        },
        { once: true },
      );
      started();
    });
  const pending = Effect.runPromise(
    executeProviderRequestUntil(request, fetcher, controller.signal),
  );
  await ready;
  controller.abort();
  await assert.rejects(pending, { message: "Provider connection failed" });
  assert.equal(requestSignal?.aborted, true);
});

test("AltsMC requests allow only its documented customer API", () => {
  for (const [path, method] of [
    ["/v1/me", "GET"],
    ["/v1/products", "GET"],
    ["/v1/orders?client_reference=soulfire-1", "GET"],
    ["/v1/orders/EVsgxTdmxsVd", "GET"],
    ["/v1/orders/EVsgxTdmxsVd/delivery?limit=100", "GET"],
    ["/v1/quotes", "POST"],
    ["/v1/orders", "POST"],
  ] as const)
    validateProviderRequest({
      url: `https://altsmc.com${path}`,
      method,
      headers: { "X-API-Key": "key", "Idempotency-Key": "uuid" },
    });
  for (const [path, method] of [
    ["/v1/quotes", "GET"],
    ["/v1/orders/EVsgxTdmxsVd", "POST"],
    ["/v1/orders/a/b/delivery", "GET"],
    ["/api/v1/me", "GET"],
    ["/v1/admin", "GET"],
  ] as const)
    assert.throws(() => {
      validateProviderRequest({ url: `https://altsmc.com${path}`, method });
    });
});

test("provider responses keep the Retry-After header", async () => {
  const response = await Effect.runPromise(
    executeProviderRequestEffect(
      { url: "https://altsmc.com/v1/me", method: "GET" },
      async () =>
        new Response("{}", { status: 429, headers: { "Retry-After": "5" } }),
    ),
  );
  assert.deepEqual(response, { status: 429, body: "{}", retryAfter: "5" });
});

test("an abort while the body downloads stops the transfer", async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | undefined;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fetcher: typeof fetch = async (_url, options) => {
    requestSignal = options?.signal ?? undefined;
    started();
    // The body never ends, so only the abort settles the request.
    return new Response(new ReadableStream());
  };
  const pending = Effect.runPromise(
    executeProviderRequestUntil(request, fetcher, controller.signal),
  );
  await ready;
  controller.abort();
  await assert.rejects(pending, { message: "Provider connection failed" });
  assert.equal(requestSignal?.aborted, true);
});
