import type { PostHogConfig } from "posthog-js";

// PostHog starts during module evaluation, before the app runtime is ready.
// Draw once per SDK initialization so related clicks stay together.
// Pageviews, explicit outcomes and exceptions bypass this sample.
export function diagnosticSampling(random: () => number = Math.random) {
  const sampled = random() < 0.1;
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
