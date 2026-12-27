import assert from "node:assert/strict";
import { test } from "bun:test";
import { getFailureFix } from "./fleet-status-meta";

test("the recovery link targets the setting that can correct each problem", () => {
  for (const [kind, focusKey] of [
    ["version", "protocol-version"],
    ["unreachable", "address"],
    ["throttled", "join-delay"],
  ] as const) {
    const fix = getFailureFix(kind, "project");
    assert.equal(fix?.link.to, "/instance/$instance/settings/$pageId");
    assert.deepEqual(fix.link.params, { instance: "project", pageId: "bot" });
    assert.deepEqual(fix.link.search, {
      focusNamespace: "bot",
      focusKey,
      guide: "connection",
    });
  }
});

test("account repair has a route back to the project and a server denial offers no workaround", () => {
  const fix = getFailureFix("onlineAuth", "project");
  assert.equal(fix?.link.to, "/instance/$instance/accounts");
  assert.deepEqual(fix.link.params, { instance: "project" });
  assert.deepEqual(fix.link.search, { guide: "connection" });
  assert.equal(getFailureFix("blocked", "project"), null);
  assert.equal(getFailureFix("other", "project"), null);
});
