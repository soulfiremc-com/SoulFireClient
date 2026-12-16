import assert from "node:assert/strict";
import { test } from "node:test";
import { Result, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import {
  executeProviderRequestUntil,
  executeProviderRequestEffect,
  type ProviderRequest,
  validateProviderRequest,
} from "./provider-request-policy.ts";
import { deferred, untilAborted } from "@/tests/deferred";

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
    "not a URL",
  ])
    assert.ok(Result.isFailure(validateProviderRequest({ ...request, url })));
  assert.ok(
    Result.isFailure(validateProviderRequest({ ...request, method: "POST" })),
  );
  assert.ok(
    Result.isFailure(
      validateProviderRequest({ ...request, body: "unexpected" }),
    ),
  );
  assert.ok(
    Result.isFailure(
      validateProviderRequest({
        ...request,
        headers: { Cookie: "session=secret" },
      }),
    ),
  );
  assert.ok(
    Result.isFailure(
      validateProviderRequest({
        ...request,
        headers: { Authorization: "Token key\r\nHost: evil.test" },
      }),
    ),
  );
  for (const headers of [
    null,
    ["Token private-key"],
    "Authorization",
    { Accept: 123 },
  ])
    assert.ok(
      Result.isFailure(validateProviderRequest({ ...request, headers })),
    );
  assert.ok(
    Result.isSuccess(
      validateProviderRequest({ ...request, headers: undefined }),
    ),
  );
});

test("provider requests allow only documented purchase endpoints", () => {
  for (const path of ["calc", "make"])
    assert.ok(
      Result.isSuccess(
        validateProviderRequest({
          url: `https://proxy-seller.com/personal/api/v2/key/order/${path}`,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: '{"paymentId":"balance"}',
        }),
      ),
    );
  assert.ok(
    Result.isFailure(
      validateProviderRequest({
        url: "https://proxy-seller.com/personal/api/v2/key/proxy/replace",
        method: "POST",
      }),
    ),
  );
});

effectTest(
  "HTTP requests omit ambient credentials and disallow redirects",
  () =>
    Effect.gen(function* () {
      let received: RequestInit | undefined;
      const fetcher: typeof fetch = (_url, options) =>
        runTestPromise(
          Effect.sync(() => {
            received = options;
            return new Response('{"results":[]}', { status: 200 });
          }),
        );
      const response = yield* executeProviderRequestEffect(request, fetcher);
      assert.deepEqual(response, {
        status: 200,
        body: '{"results":[]}',
      });
      assert.equal(received?.credentials, "omit");
      assert.equal(received.redirect, "error");
      assert.equal(received.referrerPolicy, "no-referrer");
      assert.equal(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
        (received.headers as Record<string, string> | undefined)?.[
          "Authorization"
        ],
        "Token private-key",
      );
    }),
);

const rejectingFetcher: typeof fetch = () =>
  FixtureError.make({
    message: "Request https://provider.test/?password=secret failed",
  }).pipe(Effect.fail, runTestPromise);

effectTest("network errors do not expose credential-bearing URLs", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      executeProviderRequestEffect(request, rejectingFetcher),
    );
    assert.equal(error.message, "Provider connection failed");
  }),
);

effectTest("requests do not reach the network for invalid endpoints", () =>
  Effect.gen(function* () {
    let calls = 0;
    const fetcher: typeof fetch = () =>
      runTestPromise(
        Effect.sync(() => {
          calls++;
          return new Response();
        }),
      );
    yield* Effect.flip(
      executeProviderRequestEffect(
        { ...request, url: "https://evil.test" },
        fetcher,
      ),
    );
    assert.equal(calls, 0);
  }),
);

effectTest(
  "provider deadlines abort the HTTP request and hide transport details",
  () =>
    Effect.gen(function* () {
      let requestSignal: AbortSignal | undefined;
      const ready = deferred();
      const fetcher: typeof fetch = (_url, options) =>
        runTestPromise(
          Effect.suspend(() => {
            const signal = options?.signal;
            assert.ok(signal != null, "Expected the request to have a signal");
            requestSignal = signal;
            ready.resolve();
            return Effect.promise(() => untilAborted(signal)).pipe(
              Effect.andThen(
                Effect.fail(
                  FixtureError.make({ message: "secret URL and token" }),
                ),
              ),
            );
          }),
        );
      const fiber = yield* Effect.forkChild(
        executeProviderRequestEffect(request, fetcher),
      );
      yield* ready.await;
      yield* TestClock.adjust("30 seconds");
      const error = yield* fiber.pipe(Fiber.join, Effect.flip);
      assert.equal(error.message, "Provider connection failed");
      assert.equal(requestSignal?.aborted, true);
    }),
  { testServices: true },
);

effectTest("caller cancellation aborts a provider HTTP request", () => {
  // The caller's signal is the input under test, so the test owns it.
  const controller = new AbortController();
  return Effect.gen(function* () {
    let requestSignal: AbortSignal | undefined;
    const ready = deferred();
    const fetcher: typeof fetch = (_url, options) =>
      runTestPromise(
        Effect.suspend(() => {
          const signal = options?.signal;
          assert.ok(signal != null, "Expected the request to have a signal");
          requestSignal = signal;
          ready.resolve();
          return Effect.promise(() => untilAborted(signal)).pipe(
            Effect.andThen(
              Effect.fail(
                FixtureError.make({ message: "private credentials" }),
              ),
            ),
          );
        }),
      );
    const pending = yield* Effect.forkChild(
      executeProviderRequestUntil(request, fetcher, controller.signal),
    );
    yield* ready.await;
    controller.abort();
    const error = yield* pending.pipe(Fiber.join, Effect.flip);
    assert.equal(error.message, "Provider connection failed");
    assert.equal(requestSignal?.aborted, true);
  });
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
    assert.ok(
      Result.isSuccess(
        validateProviderRequest({
          url: `https://altsmc.com${path}`,
          method,
          headers: { "X-API-Key": "key", "Idempotency-Key": "uuid" },
        }),
      ),
    );
  for (const [path, method] of [
    ["/v1/quotes", "GET"],
    ["/v1/orders/EVsgxTdmxsVd", "POST"],
    ["/v1/orders/a/b/delivery", "GET"],
    ["/api/v1/me", "GET"],
    ["/v1/admin", "GET"],
  ] as const)
    assert.ok(
      Result.isFailure(
        validateProviderRequest({ url: `https://altsmc.com${path}`, method }),
      ),
    );
});

effectTest("provider responses keep the Retry-After header", () =>
  Effect.gen(function* () {
    const response = yield* executeProviderRequestEffect(
      { url: "https://altsmc.com/v1/me", method: "GET" },
      () =>
        runTestPromise(
          Effect.sync(
            () =>
              new Response("{}", {
                status: 429,
                headers: { "Retry-After": "5" },
              }),
          ),
        ),
    );
    assert.deepEqual(response, { status: 429, body: "{}", retryAfter: "5" });
  }),
);

effectTest("an abort while the body downloads stops the transfer", () => {
  // The caller's signal is the input under test, so the test owns it.
  const controller = new AbortController();
  return Effect.gen(function* () {
    let requestSignal: AbortSignal | undefined;
    const ready = deferred();
    const fetcher: typeof fetch = (_url, options) =>
      runTestPromise(
        Effect.sync(() => {
          requestSignal = options?.signal ?? undefined;
          ready.resolve();
          // The body never ends, so only the abort settles the request.
          return new Response(new ReadableStream());
        }),
      );
    const pending = yield* Effect.forkChild(
      executeProviderRequestUntil(request, fetcher, controller.signal),
    );
    yield* ready.await;
    controller.abort();
    const error = yield* pending.pipe(Fiber.join, Effect.flip);
    assert.equal(error.message, "Provider connection failed");
    assert.equal(requestSignal?.aborted, true);
  });
});
