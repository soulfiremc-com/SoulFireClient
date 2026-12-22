import { callbackSignal } from "../../src/lib/callback-signal.ts";
import assert from "node:assert/strict";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Path,
  Stream,
} from "effect";
import { HttpServer, HttpServerResponse } from "effect/http";
import { effectTest } from "@/tests/effect-test";
import { downloadToFileEffect } from "./integrated-server-download";

// The caller's signal for downloads that the test never cancels this way.
const neverAborted = new AbortController().signal;

/** Serves every request of the test's HTTP server with the response and gives its URL. */
const serve = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.gen(function* () {
    yield* response.pipe(Effect.succeed, HttpServer.serveEffect());
    return yield* HttpServer.addressFormattedWith(Effect.succeed);
  });

/**
 * A response that promises 10,000 bytes, sends 100 and then hangs. The
 * Deferred completes when the server closes it.
 */
const hangingResponse = (closed: Deferred.Deferred<undefined>) =>
  HttpServerResponse.stream(
    Stream.make(new Uint8Array(100)).pipe(
      Stream.concat(Stream.never),
      Stream.ensuring(Deferred.succeed(closed, undefined)),
    ),
    { contentLength: 10_000 },
  );

const tempDestination = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    prefix: "soulfire-download-test-",
  });
  return path.join(directory, "java.download");
});

effectTest(
  "cancelling an in-flight download closes the response and removes the partial file",
  () => {
    // The download takes the caller's signal, which the test aborts itself.
    const controller = new AbortController();
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const destination = yield* tempDestination;
      const responseClosed = yield* Deferred.make<undefined>();
      const url = yield* responseClosed.pipe(hangingResponse, serve);
      const exit = yield* Effect.exit(
        downloadToFileEffect(url, destination, controller.signal, () => {
          controller.abort();
        }),
      );
      assert.ok(Exit.isFailure(exit));
      yield* Deferred.await(responseClosed);
      const partialFileExists = yield* fs.exists(destination);
      assert.equal(partialFileExists, false);
    });
  },
  { layer: NodeHttpServer.layerTest, timeout: 10_000 },
);

effectTest(
  "a completed download retains its file after its scope closes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const destination = yield* tempDestination;
      const url = yield* serve(HttpServerResponse.text("server archive"));
      yield* downloadToFileEffect(url, destination, neverAborted, () => {});
      const contents = yield* fs.readFileString(destination);
      assert.equal(contents, "server archive");
    }),
  { layer: NodeHttpServer.layerTest },
);

effectTest(
  "interrupting the download fiber waits for file and response cleanup",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const destination = yield* tempDestination;
      const responseClosed = yield* Deferred.make<undefined>();
      const progress = callbackSignal();
      const url = yield* responseClosed.pipe(hangingResponse, serve);
      const fiber = yield* Effect.forkChild(
        downloadToFileEffect(url, destination, neverAborted, () => {
          progress.resolve(undefined);
        }),
      );
      yield* progress.await;
      yield* Fiber.interrupt(fiber);
      yield* Deferred.await(responseClosed);
      const partialFileExists = yield* fs.exists(destination);
      assert.equal(partialFileExists, false);
    }),
  { layer: NodeHttpServer.layerTest },
);

effectTest(
  "resumes a truncated download with a matching validator",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dest = yield* tempDestination;
      let attempts = 0;
      const download = ((_url, init) => {
        attempts++;
        if (attempts === 1)
          return Promise.resolve(
            new Response("abc", {
              headers: { "content-length": "6", etag: '"v1"' },
            }),
          );
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("range"), "bytes=3-");
        assert.equal(headers.get("if-range"), '"v1"');
        return Promise.resolve(
          new Response("def", {
            status: 206,
            headers: { "content-range": "bytes 3-5/6", etag: '"v1"' },
          }),
        );
      }) as typeof fetch;
      yield* downloadToFileEffect(
        "https://example.com/archive",
        dest,
        neverAborted,
        () => {},
        download,
      );
      const contents = yield* fs.readFileString(dest);
      assert.equal(contents, "abcdef");
      assert.equal(attempts, 2);
    }),
  { layer: NodeHttpServer.layerTest },
);

effectTest(
  "restarts instead of appending when the asset changes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dest = yield* tempDestination;
      let attempts = 0;
      const download = (() => {
        attempts++;
        return Promise.resolve(
          attempts === 1
            ? new Response("old", {
                headers: { "content-length": "9", etag: '"old"' },
              })
            : new Response("replacement"),
        );
      }) as typeof fetch;
      yield* downloadToFileEffect(
        "https://example.com/archive",
        dest,
        neverAborted,
        () => {},
        download,
      );
      const contents = yield* fs.readFileString(dest);
      assert.equal(contents, "replacement");
      assert.equal(attempts, 2);
    }),
  { layer: NodeHttpServer.layerTest },
);

effectTest(
  "does not retry a missing release",
  () =>
    Effect.gen(function* () {
      const dest = yield* tempDestination;
      let attempts = 0;
      const download = (() => {
        attempts++;
        return Promise.resolve(new Response(null, { status: 404 }));
      }) as typeof fetch;
      const exit = yield* Effect.exit(
        downloadToFileEffect(
          "https://example.com/archive",
          dest,
          neverAborted,
          () => {},
          download,
        ),
      );
      assert.ok(Exit.isFailure(exit));
      assert.equal(attempts, 1);
    }),
  { layer: NodeHttpServer.layerTest },
);
