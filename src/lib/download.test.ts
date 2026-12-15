import assert from "node:assert/strict";

import {
  createTextBlob,
  decodeTextDownload,
  DownloadHttpError,
} from "./download.ts";

import { Cause, Effect, Schema } from "effect";
import { stringifyJson } from "./json.ts";
import { effectTest } from "@/tests/effect-test";

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

effectTest("text exports encode non-ASCII credentials as UTF-8", () =>
  Effect.gen(function* () {
    const text = "127.0.0.1:1080:用户:pässβ🔑\n[::1]:1080:qa:東京";
    const blob = createTextBlob(text);
    const buffer = yield* Effect.tryPromise({
      try: () => blob.arrayBuffer(),
      catch: (cause) =>
        new Cause.UnknownError(cause, "Failed to read arrayBuffer in test"),
    });
    const bytes = new Uint8Array(buffer);

    assert.deepEqual(bytes, new TextEncoder().encode(text));
    assert.equal(new TextDecoder("utf-8", { fatal: true }).decode(bytes), text);
  }),
);

effectTest("JSON profile exports preserve Unicode when read back", () =>
  Effect.gen(function* () {
    const profile = {
      settings: { messages: ["München", "東京", "🎮"] },
      proxies: [{ username: "qa@β", password: "päss🔑" }],
    };
    const blob = createTextBlob(stringifyJson(profile), "application/json");

    assert.equal(blob.type.split(";")[0], "application/json");
    const text = yield* Effect.tryPromise({
      try: () => blob.text(),
      catch: (cause) =>
        new Cause.UnknownError(cause, "Failed to read text in test"),
    });
    const decoded = yield* decodeJson(text);
    assert.deepEqual(decoded, profile);
  }),
);

effectTest(
  "HTTP error responses cannot import their bodies as proxy lists",
  () =>
    Effect.gen(function* () {
      const data = new TextEncoder().encode("127.0.0.1:1080");
      for (const statusCode of [301, 302, 403, 404, 500]) {
        const error = yield* Effect.flip(
          decodeTextDownload({ statusCode, data }),
        );
        assert.ok(Schema.is(DownloadHttpError)(error));
        assert.equal(error.statusCode, statusCode);
      }
      const value = yield* decodeTextDownload({ statusCode: 200, data });
      assert.equal(value, "127.0.0.1:1080");
    }),
);

effectTest(
  "successful text downloads preserve Unicode and permit empty content",
  () =>
    Effect.gen(function* () {
      for (const [statusCode, text] of [
        [200, "München\n東京\n"],
        [204, ""],
      ] as const) {
        const decoded = yield* decodeTextDownload({
          statusCode,
          data: new TextEncoder().encode(text),
        });
        assert.equal(decoded, text);
      }
    }),
);
