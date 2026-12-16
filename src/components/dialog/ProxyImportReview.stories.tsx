import { Effect } from "effect";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Code, ConnectError } from "@connectrpc/connect";
import { expect, fn, within } from "storybook/test";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { ProxyImportReview } from "./proxy-import-review";
import { runStoryEffect } from "@/stories-support/run-story-effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const meta = {
  title: "Proxies/Import review",
  component: ProxyImportReview,
  args: {
    text: "socks5://localhost:1080\nhttps://localhost:1080",
    type: "uri",
    onBack: fn<() => void>(),
    onImport: fn(),
  },
} satisfies Meta<typeof ProxyImportReview>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ImportValidLinesAndSkipRejected: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const body = within(canvasElement.ownerDocument.body);
    const submit = yield* perform(() =>
      body.findByRole("button", {
        name: "Import 1 proxy",
      }),
    );
    yield* perform(() =>
      expect(body.getByRole("alert")).toHaveTextContent(
        "1 line could not be parsed and will be skipped: line 2.",
      ),
    );
    yield* perform(() => expect(submit).toBeEnabled());
    yield* perform(() => userEvent.click(submit));
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [{ type: 2, address: "inet://localhost:1080" }],
        1,
        0,
      ),
    );
  }),
};

export const SkipProxiesAlreadyInProject: Story = {
  args: {
    text: "socks5://localhost:1080\nsocks5://localhost:1080\nsocks5://localhost:1081",
    existingProxies: [
      { type: ProxyProto_Type.SOCKS5, address: "inet://localhost:1080" },
    ],
  },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const body = within(canvasElement.ownerDocument.body);
    const alreadyInProject = yield* perform(() =>
      body.findByText(/1 proxy is already in this project/u),
    );
    yield* perform(() => expect(alreadyInProject).toBeInTheDocument());
    yield* perform(() =>
      userEvent.click(body.getByRole("button", { name: "Import 2 proxies" })),
    );
    // A repeated line stays when the project has only one copy of it.
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [
          { type: 2, address: "inet://localhost:1080" },
          { type: 2, address: "inet://localhost:1081" },
        ],
        0,
        1,
      ),
    );
  }),
};

export const CorrectRejectedLines: Story = {
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const body = within(canvasElement.ownerDocument.body);
    yield* perform(() => body.findByRole("button", { name: "Import 1 proxy" }));
    const input = body.getByRole("textbox", { name: "Proxy list" });
    yield* perform(() => userEvent.clear(input));
    yield* perform(() =>
      userEvent.type(
        input,
        "socks5://user:secret@localhost:1080{enter}socks5://localhost:1081",
      ),
    );
    yield* perform(() =>
      expect(body.queryByRole("alert")).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(body.getByRole("button", { name: "Import 2 proxies" })),
    );
    yield* perform(() =>
      expect(args.onImport).toHaveBeenCalledWith(
        [
          {
            type: 2,
            address: "inet://localhost:1080",
            username: "user",
            password: "secret",
          },
          { type: 2, address: "inet://localhost:1081" },
        ],
        0,
        0,
      ),
    );
  }),
};

export const FailedImportPreservesDraft: Story = {
  args: {
    text: "socks5://localhost:1080",
    onImport: fn(() =>
      runStoryEffect(
        Effect.fail(new ConnectError("Denied", Code.PermissionDenied)),
      ),
    ),
  },
  play: storyPlay(function* ({ args, canvasElement, userEvent }) {
    const body = within(canvasElement.ownerDocument.body);
    const submit = yield* perform(() =>
      body.findByRole("button", { name: "Import 1 proxy" }),
    );
    yield* perform(() => userEvent.click(submit));
    const alert = yield* perform(() => body.findByRole("alert"));
    yield* perform(() =>
      expect(alert).toHaveTextContent("You do not have permission"),
    );
    yield* perform(() =>
      expect(body.getByRole("textbox", { name: "Proxy list" })).toHaveValue(
        args.text,
      ),
    );
    yield* perform(() => expect(submit).toBeEnabled());
  }),
};
