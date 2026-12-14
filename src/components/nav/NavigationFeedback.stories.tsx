import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { Deferred } from "effect";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { NavigationFeedback } from "@/components/nav/navigation-feedback.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar.tsx";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

/** Holds the slow page loader until the story releases it. */
let slowPage = Deferred.makeUnsafe<undefined>();

function MobileSheetProbe() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <Button
      variant="outline"
      onClick={() => {
        setOpenMobile(true);
      }}
    >
      {openMobile ? "Sheet open" : "Sheet closed"}
    </Button>
  );
}

function renderShell() {
  const rootRoute = createRootRoute({
    component: () => (
      <SidebarProvider defaultOpen={false}>
        <SidebarInset>
          <NavigationFeedback />
          <nav className="flex gap-2 p-4">
            <MobileSheetProbe />
            <Link to="/">Home</Link>
            {/* The story router is not the registered app router. */}
            {/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story router is not the registered app router */}
            <Link to={"/slow" as never}>Slow page</Link>
          </nav>
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    ),
  });
  const routeTree = rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <p>Home page</p>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/slow",
      loader: () => {
        slowPage = Deferred.makeUnsafe<undefined>();
        return slowPage.pipe(Deferred.await, runStoryEffect);
      },
      component: () => <p>Slow page content</p>,
    }),
  ]);
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree,
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the story builds its own fixtures and route tree
  return <RouterProvider router={router as never} />;
}

const meta = {
  title: "Navigation/Navigation feedback",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const PendingNavigation: Story = {
  render: () => renderShell(),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() => canvas.findByText("Home page"));
    yield* perform(() => expect(canvas.queryByText("Loading page")).toBeNull());

    // A link in the open mobile sheet starts a navigation.
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Sheet closed" })),
    );
    yield* perform(() => canvas.findByRole("button", { name: "Sheet open" }));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("link", { name: "Slow page" })),
    );

    // The sheet closes and the loading status shows while the old page stays.
    yield* perform(() => canvas.findByRole("button", { name: "Sheet closed" }));
    const loading = yield* perform(() => canvas.findByText("Loading page"));
    yield* perform(() => expect(loading).toBeInTheDocument());
    yield* perform(() => expect(canvas.getByText("Home page")).toBeVisible());

    yield* Deferred.succeed(slowPage, undefined);
    yield* perform(() => canvas.findByText("Slow page content"));
    yield* perform(() =>
      waitFor(() => expect(canvas.queryByText("Loading page")).toBeNull()),
    );
  }),
};

export const SamePageLinkClosesMobileSheet: Story = {
  render: () => renderShell(),
  play: storyPlay(function* ({ canvasElement }) {
    const canvas = within(canvasElement);
    yield* perform(() => canvas.findByText("Home page"));
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Sheet closed" })),
    );
    yield* perform(() => canvas.findByRole("button", { name: "Sheet open" }));

    // Picking the page that is already open still dismisses the sheet.
    yield* perform(() =>
      userEvent.click(canvas.getByRole("link", { name: "Home" })),
    );
    yield* perform(() => canvas.findByRole("button", { name: "Sheet closed" }));
  }),
};
