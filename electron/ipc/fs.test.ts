import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, Path, Schema } from "effect";
import { PathAccess } from "../native/path-access";
import { createFsIpc } from "./fs";
import type { HandleIpc } from "./handle";

const nodePath = Effect.runSync(
  Path.Path.useSync((service) => service).pipe(Effect.provide(NodePath.layer)),
);

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members the handlers use
const sender = { webContents: { id: 1 } } as unknown as BrowserWindow;

function setup(root: string) {
  const handlers = new Map<string, (rawArgs: unknown[]) => unknown>();
  const handleIpc: HandleIpc = (channel, args, handler) => {
    const decode = Schema.decodeUnknownSync(args);
    handlers.set(channel, (rawArgs) => handler(sender, ...decode(rawArgs)));
  };
  const sent: { channel: string; paths: string[] }[] = [];
  const fsIpc = createFsIpc(
    new PathAccess(nodePath, () => [root]),
    (channel, payload) => {
      const { paths } = Schema.decodeUnknownSync(
        Schema.Struct({ paths: Schema.Array(Schema.String) }),
      )(payload);
      sent.push({ channel, paths: [...paths] });
    },
  );
  fsIpc.register(handleIpc);
  const invoke = (channel: string, ...rawArgs: unknown[]) =>
    Promise.resolve(handlers.get(channel)?.(rawArgs));
  return { fsIpc, invoke, sent };
}

async function waitFor(condition: () => boolean) {
  for (let attempt = 0; !condition(); attempt++) {
    if (attempt > 100) assert.fail("Timed out waiting for a file event");
    await delay(50);
  }
}

test(
  "file watches batch changes within the delay and stop with their page",
  { timeout: 15_000 },
  async (context) => {
    const directory = await mkdtemp(path.join(tmpdir(), "sf-fs-ipc-"));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const { fsIpc, invoke, sent } = setup(directory);
    const watchId = await invoke("fs:watch", directory, { delayMs: 200 });
    assert.equal(typeof watchId, "number");

    // Write until the watcher reports, so it is ready before the real check.
    const probe = path.join(directory, "probe.txt");
    for (let attempt = 0; sent.length === 0; attempt++) {
      if (attempt > 30) assert.fail("The watch never reported a change");
      await writeFile(probe, String(attempt));
      await delay(300);
    }
    sent.length = 0;

    const first = path.join(directory, "first.txt");
    const second = path.join(directory, "second.txt");
    await writeFile(first, "1");
    await writeFile(second, "2");
    await waitFor(() => sent.length > 0);
    await delay(300);
    assert.deepEqual(
      sent.map(({ channel, paths }) => [channel, paths.toSorted()]),
      [[`fs:watch:${String(watchId)}`, [first, second]]],
    );

    fsIpc.cleanupForContents(1);
    sent.length = 0;
    await writeFile(path.join(directory, "late.txt"), "late");
    await delay(500);
    assert.equal(sent.length, 0);
    // The watch is gone, so unwatching it again does nothing.
    assert.equal(await invoke("fs:unwatch", watchId), undefined);
  },
);
