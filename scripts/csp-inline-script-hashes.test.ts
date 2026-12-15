import assert from "node:assert/strict";
import { Effect } from "effect";
import { Digest } from "effect/crypto";
import { Base64 } from "effect/encoding";
import { effectTest } from "../src/tests/effect-test.ts";
import { hashInlineScriptsInCsp } from "./csp-inline-script-hashes";

const themeScript =
  "\n      document.documentElement.classList.add('dark');\n    ";

const html = `<!doctype html>
<html>
  <head>
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' https://tc.soulfiremc.com; style-src 'self' 'unsafe-inline'; object-src 'none';"
    />
    <script>${themeScript}</script>
    <script type="module" crossorigin src="./assets/index.js"></script>
  </head>
</html>`;

effectTest(
  "inline scripts are allowed by hash instead of 'unsafe-inline'",
  () =>
    Effect.gen(function* () {
      const digest = yield* Digest.Digest;
      const bytes = yield* digest.digest(
        Digest.sha256,
        new TextEncoder().encode(themeScript),
      );
      const hash = Base64.encode(bytes);
      const result = hashInlineScriptsInCsp(html);
      const policy = /content="([^"]*)"/u.exec(result)?.[1];
      assert.equal(
        policy,
        `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://tc.soulfiremc.com 'sha256-${hash}'; style-src 'self' 'unsafe-inline'; object-src 'none';`,
      );
      assert.ok(result.includes(`<script>${themeScript}</script>`));
    }),
  { layer: Digest.layerWebCrypto },
);
