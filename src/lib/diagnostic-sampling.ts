import type { PostHogConfig } from "posthog-js";

// Draw once per SDK initialization so related clicks stay together.
// Pageviews, explicit outcomes and exceptions bypass this sample.
export function diagnosticSampling(draw: number) {
  const sampled = draw < 0.1;
  return {
    autocapture: sampled,
    capture_pageleave: false,
    capture_performance: {
      web_vitals: sampled,
      web_vitals_attribution: sampled,
    },
    session_recording: { sampleRate: 0.05 },
  } satisfies Partial<PostHogConfig>;
}
