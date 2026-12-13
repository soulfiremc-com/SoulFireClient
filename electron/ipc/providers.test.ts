import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderRequests } from "./providers";

test("a window cancels only its own provider requests", () => {
  const requests = new ProviderRequests();
  const own = requests.start(1, 7);
  const other = requests.start(2, 7);
  requests.abort(1, 7);
  assert.equal(own.signal.aborted, true);
  assert.equal(other.signal.aborted, false);
  own.done();
  other.done();
  assert.equal(requests.size, 0);
  // Aborting a finished request does nothing.
  requests.abort(2, 7);
  assert.equal(other.signal.aborted, false);
});
