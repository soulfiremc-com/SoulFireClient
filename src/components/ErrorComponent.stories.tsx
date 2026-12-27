import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { translateLabel } from "@/stories-support/translate-label";
import { useState } from "react";
import { expect } from "storybook/test";
import { callbackSignal } from "@/lib/callback-signal";
import { perform, storyPlay } from "@/stories-support/effect-play";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { LiveFeed } from "./instance-overview/live-feed";
import { ErrorComponent } from "./error-component";

const meta = {
  title: "Navigation/Page recovery",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const error = new Error("Page did not load");

function RecoverablePage() {
  const [ready, setReady] = useState(false);
  return ready ? (
    <LiveFeed instanceId="recovery-story" canWatch />
  ) : (
    <ErrorComponent
      error={error}
      reset={() => {
        setReady(true);
      }}
    />
  );
}

let retry = callbackSignal();

export const TranslatedRetry: Story = {
  render: () => {
    retry = callbackSignal();
    let firstLoad = true;
    const router = createRouter({
      history: createMemoryHistory(),
      routeTree: createRootRoute({
        loader: () => {
          if (!firstLoad) return retry.await.pipe(runStoryEffect);
          firstLoad = false;
          return undefined;
        },
        component: RecoverablePage,
      }),
    });
    return (
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
  },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const reload = yield* perform(() =>
      canvas.findByRole("button", { name: "Reload page" }),
    );
    translateLabel(reload, "Neu laden");
    yield* perform(() => userEvent.click(reload));
    yield* perform(() =>
      expect(canvas.getByRole("button", { name: "Neu laden" })).toBeDisabled(),
    );
    retry.resolve(undefined);
    const pause = yield* perform(() =>
      canvas.findByRole("button", { name: "Pause" }),
    );
    translateLabel(pause, "Pausieren");
    yield* perform(() => userEvent.click(pause));
    const resume = canvas.getByRole("button", {
      name: "Resume",
      pressed: true,
    });
    translateLabel(resume, "Fortsetzen");
    yield* perform(() => userEvent.click(resume));
    yield* perform(() =>
      expect(
        canvas.getByRole("button", { name: "Pause", pressed: false }),
      ).toBeEnabled(),
    );
  }),
};
