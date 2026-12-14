import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { Effect, Exit, Fiber, FileSystem } from "effect";
import { effectTest } from "@/tests/effect-test";
import { downloadToFileEffect } from "./integrated-server-download";

// The caller's signal for downloads that the test never cancels this way.
const neverAborted = new AbortController().signal;

/** A local HTTP server that closes with the test scope. */
const serve = (
  handler: (request: IncomingMessage, response: ServerResponse) => void,
) =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => createServer(handler)),
      (listening) =>
        Effect.sync(() => {
          listening.closeAllConnections();
          listening.close();
        }),
    );
    server.listen(0, "127.0.0.1");
    yield* Effect.promise(() => once(server, "listening"));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  });

const tempDestination = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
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
      const events = new EventEmitter();
      const responseClosed = once(events, "closed");
      const url = yield* serve((_request, response) => {
        response.writeHead(200, { "Content-Length": 10_000 });
        response.write(Buffer.alloc(100));
        response.on("close", () => {
          events.emit("closed");
        });
      });
      const exit = yield* Effect.exit(
        downloadToFileEffect(url, destination, controller.signal, () => {
          controller.abort();
        }),
      );
      assert.ok(Exit.isFailure(exit));
      yield* Effect.promise(() => responseClosed);
      const partialFileExists = yield* fs.exists(destination);
      assert.equal(partialFileExists, false);
    });
  },
  { layer: NodeFileSystem.layer, timeout: 10_000 },
);

effectTest(
  "a completed download retains its file after its scope closes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const destination = yield* tempDestination;
      const url = yield* serve((_request, response) => {
        response.end("server archive");
      });
      yield* downloadToFileEffect(url, destination, neverAborted, () => {});
      const contents = yield* fs.readFileString(destination);
      assert.equal(contents, "server archive");
    }),
  { layer: NodeFileSystem.layer },
);

effectTest(
  "interrupting the download fiber waits for file and response cleanup",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const destination = yield* tempDestination;
      const events = new EventEmitter();
      const responseClosed = once(events, "closed");
      const progress = once(events, "progress");
      const url = yield* serve((_request, response) => {
        response.writeHead(200, { "Content-Length": 10_000 });
        response.write(Buffer.alloc(100));
        response.on("close", () => {
          events.emit("closed");
        });
      });
      const fiber = yield* Effect.forkChild(
        downloadToFileEffect(url, destination, neverAborted, () => {
          events.emit("progress");
        }),
      );
      yield* Effect.promise(() => progress);
      yield* Fiber.interrupt(fiber);
      yield* Effect.promise(() => responseClosed);
      const partialFileExists = yield* fs.exists(destination);
      assert.equal(partialFileExists, false);
    }),
  { layer: NodeFileSystem.layer },
);
