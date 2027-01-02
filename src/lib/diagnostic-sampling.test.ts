import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticSampling } from "./diagnostic-sampling";

test("clicks and web vitals share a ten percent sample independent of replay", () => {
  for (const draw of [0.099, 0.1]) {
    const config = diagnosticSampling(() => draw);
    assert.equal(config.autocapture, draw < 0.1);
    assert.equal(config.capture_performance.web_vitals, draw < 0.1);
    assert.equal(config.capture_pageleave, false);
    assert.equal(config.session_recording.sampleRate, 0.05);
  }
});
