import assert from "node:assert/strict";
import type { BrowserWindow } from "electron";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";
import { effectTest } from "@/tests/effect-test";
import { PathAccess } from "../native/path-access";
import { createFsIpc } from "./fs";
import type { HandleIpc } from "./handle";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members the handlers use
const sender = { webContents: { id: 1 } } as unknown as BrowserWindow;

const decodePaths = Schema.decodeUnknownEffect(
  Schema.Struct({ paths: Schema.Array(Schema.String) }),
);

function setup(nodePath: Path.Path, root: string) {
  const handlers = new Map<
    string,
    (rawArgs: unknown[]) => Effect.Effect<unknown, Schema.SchemaError>
  >();
  const handleIpc: HandleIpc = (channel, args, handler) => {
    const decode = Schema.decodeUnknownEffect(args);
    handlers.set(channel, (rawArgs) =>
      decode(rawArgs).pipe(
        Effect.flatMap((decoded) =>
          Effect.promise(() => Promise.resolve(handler(sender, ...decoded))),
        ),
      ),
    );
  };
  // The page receives these payloads. The test decodes them when it checks them.
  const sent: { channel: string; payload: unknown }[] = [];
  const fsIpc = createFsIpc(
    new PathAccess(nodePath, () => [root]),
    (channel, payload) => {
      sent.push({ channel, payload });
    },
  );
  fsIpc.register(handleIpc);
  const invoke = (channel: string, ...rawArgs: unknown[]) =>
    Effect.suspend(() => handlers.get(channel)?.(rawArgs) ?? Effect.undefined);
  return { fsIpc, invoke, sent };
}

const waitFor = Effect.fn("waitFor")(function* (condition: () => boolean) {
  for (let attempt = 0; !condition(); attempt++) {
    if (attempt > 100) assert.fail("Timed out waiting for a file event");
    yield* Effect.sleep("50 millis");
  }
});

effectTest(
  "file watches batch changes within the delay and stop with their page",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "sf-fs-ipc-",
      });
      const { fsIpc, invoke, sent } = setup(path, directory);
      const watchId = yield* invoke("fs:watch", directory, { delayMs: 200 });
      assert.equal(typeof watchId, "number");

      // Write until the watcher reports, so it is ready before the real check.
      const probe = path.join(directory, "probe.txt");
      for (let attempt = 0; sent.length === 0; attempt++) {
        if (attempt > 30) assert.fail("The watch never reported a change");
        yield* fs.writeFileString(probe, String(attempt));
        yield* Effect.sleep("300 millis");
      }
      sent.length = 0;

      const first = path.join(directory, "first.txt");
      const second = path.join(directory, "second.txt");
      yield* fs.writeFileString(first, "1");
      yield* fs.writeFileString(second, "2");
      yield* waitFor(() => sent.length > 0);
      yield* Effect.sleep("300 millis");
      const batches = yield* Effect.forEach(
        sent,
        ({ channel, payload }) =>
          decodePaths(payload).pipe(
            Effect.map(({ paths }) => [channel, paths.toSorted()]),
          ),
        { concurrency: 1 },
      );
      assert.deepEqual(batches, [
        [`fs:watch:${String(watchId)}`, [first, second]],
      ]);

      fsIpc.cleanupForContents(1);
      sent.length = 0;
      yield* fs.writeFileString(path.join(directory, "late.txt"), "late");
      yield* Effect.sleep("500 millis");
      assert.equal(sent.length, 0);
      // The watch is gone, so unwatching it again does nothing.
      const unwatched = yield* invoke("fs:unwatch", watchId);
      assert.equal(unwatched, undefined);
    }),
  {
    layer: Layer.mergeAll(NodeFileSystem.layer, NodePath.layer),
    timeout: 15_000,
  },
);
