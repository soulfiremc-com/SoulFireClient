import { create, type JsonValue } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Effect } from "effect";
import { useMemo, useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import {
  createSettingsRegistry,
  SettingsRegistryContext,
} from "@/components/providers/settings-registry-context";
import { ClientSettingsPageComponent } from "@/components/settings-page";
import {
  demoInstanceSettings,
  demoInstanceSettingsDefinitions,
} from "@/demo-data";
import {
  SettingsDefinitionSchema,
  SettingsEntryIdentifierSchema,
  SettingsPageEntryScopeType,
  StringSetting_InputType,
} from "@/generated/soulfire/common_pb";
import { callbackSignal } from "@/lib/callback-signal";
import { translateLabel } from "@/stories-support/translate-label";
import { DemoReadOnlyError } from "@/lib/instance-mutations";
import type { BaseSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { assert } from "chai";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";

const STORY_LIST_KEY = "story-list";

function SettingsFormExample({
  pageId,
  compact,
  persisted,
  failSave,
  disabled,
  onSave,
  focusKey,
  invalidCombo,
  emptyCombo,
  urlInput,
  stringList,
}: {
  pageId: string;
  compact: boolean;
  persisted: boolean;
  failSave: boolean;
  disabled: boolean;
  onSave: (
    namespace: string,
    key: string,
    value: JsonValue,
  ) => Effect.Effect<void>;
  focusKey?: string;
  invalidCombo?: boolean;
  emptyCombo?: boolean;
  /** Makes the API base URL a URL input. */
  urlInput?: boolean;
  /** Adds a string list setting to the page. */
  stringList?: boolean;
}) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [config, setConfig] = useState<BaseSettings>({
    settings: invalidCombo
      ? { bot: { "protocol-version": "removed-version" } }
      : {},
  });
  const definitions = useMemo(() => {
    const result = structuredClone(demoInstanceSettingsDefinitions);
    if (stringList) {
      result.push(
        create(SettingsDefinitionSchema, {
          id: { namespace: pageId, key: STORY_LIST_KEY },
          scope: SettingsPageEntryScopeType.INSTANCE,
          type: {
            case: "stringList",
            value: { uiName: "Allowed hosts", def: ["alpha.example"] },
          },
        }),
      );
    }
    for (const definition of result) {
      if (definition.type.value) definition.type.value.disabled = disabled;
      if (emptyCombo && definition.type.case === "combo")
        definition.type.value.options = [];
      if (
        urlInput &&
        definition.type.case === "string" &&
        definition.id?.key === "api-base-url"
      )
        definition.type.value.inputType = StringSetting_InputType.URL;
    }
    return result;
  }, [disabled, emptyCombo, urlInput, stringList, pageId]);
  const registry = useMemo(
    () => createSettingsRegistry(definitions),
    [definitions],
  );
  const demoPage = demoInstanceSettings.find((entry) => entry.id === pageId);
  assert.exists(
    demoPage,
    "Expected demoInstanceSettings.find((entry) => entry.id === pageId) to exist",
  );
  const page = stringList
    ? {
        ...demoPage,
        entries: [
          create(SettingsEntryIdentifierSchema, {
            namespace: pageId,
            key: STORY_LIST_KEY,
          }),
          ...demoPage.entries,
        ],
      }
    : demoPage;
  return (
    <QueryClientProvider client={queryClient}>
      <SettingsRegistryContext value={registry}>
        <div className={cn("w-full", compact ? "max-w-sm" : "max-w-5xl")}>
          <ClientSettingsPageComponent
            data={page}
            definitions={definitions}
            allPages={demoInstanceSettings}
            config={config}
            mutationTarget={{ type: "instance", instanceId: "settings-story" }}
            persisted={persisted}
            focusSetting={
              focusKey ? { namespace: pageId, key: focusKey } : undefined
            }
            updateConfigEntry={(namespace, key, value) =>
              Effect.gen(function* () {
                yield* onSave(namespace, key, value);
                // Like the app without a server, the demo stores nothing.
                if (!persisted) return yield* DemoReadOnlyError.make({});
                if (failSave)
                  return yield* Effect.fail(
                    new ConnectError(
                      "The server is unavailable",
                      Code.Unavailable,
                    ),
                  );
                setConfig((current) => ({
                  settings: {
                    ...current.settings,
                    [namespace]: {
                      ...current.settings[namespace],
                      [key]: value,
                    },
                  },
                }));
                return undefined;
              })
            }
            linkToPage={(target, label) => (
              <a href={`#${target.id}`}>{label}</a>
            )}
          />
        </div>
      </SettingsRegistryContext>
    </QueryClientProvider>
  );
}

const meta = {
  title: "Settings/Page",
  component: SettingsFormExample,
  args: {
    pageId: "pathfinding",
    compact: false,
    persisted: true,
    failSave: false,
    disabled: false,
    onSave: fn(() => Effect.void),
  },
} satisfies Meta<typeof SettingsFormExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pathfinding: Story = {
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const toggle = canvas.getByRole("switch", {
      name: "Avoid Harmful Entities",
    });
    yield* perform(() => expect(toggle).toBeChecked());
    // Clicking the visible label must operate the switch too.
    yield* perform(() =>
      userEvent.click(canvas.getByText("Avoid Harmful Entities")),
    );
    yield* perform(() => expect(toggle).not.toBeChecked());
    yield* perform(() =>
      expect(args.onSave).toHaveBeenLastCalledWith(
        "pathfinding",
        "avoid-harmful-entities",
        false,
      ),
    );
    const row = toggle.closest('[data-slot="field"]')?.parentElement;
    assert.exists(row, "Expected the setting field to have a row");
    const changedDot = row.querySelector('[data-slot="setting-changed-dot"]');
    assert.exists(
      changedDot,
      "Expected the setting label to have a changed marker",
    );
    yield* perform(() => expect(changedDot).toBeVisible());
    yield* perform(() =>
      userEvent.click(
        within(row).getByRole("button", { name: "Reset to default" }),
      ),
    );
    yield* perform(() => expect(toggle).toBeChecked());
    yield* perform(() => expect(changedDot).not.toBeVisible());
    yield* perform(() =>
      expect(args.onSave).toHaveBeenLastCalledWith(
        "pathfinding",
        "avoid-harmful-entities",
        true,
      ),
    );
  }),
};

let pendingSave = callbackSignal();

export const TranslatedSave: Story = {
  args: {
    onSave: fn<() => Effect.Effect<void>>(() => {
      pendingSave = callbackSignal();
      return pendingSave.await;
    }),
  },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const toggle = canvas.getByRole("switch", {
      name: "Avoid Harmful Entities",
    });
    yield* perform(() => userEvent.click(toggle));
    const saving = yield* perform(() => canvas.findByText("Saving..."));
    translateLabel(saving, "Speichern...");
    pendingSave.resolve(undefined);
    yield* perform(() => canvas.findByText("Saved"));
    yield* perform(() => expect(canvas.queryByText("Speichern...")).toBeNull());
    yield* perform(() => expect(toggle).not.toBeChecked());
    yield* perform(() => expect(args.onSave).toHaveBeenCalledOnce());
  }),
};

export const AI: Story = {
  args: { pageId: "ai" },
  play: storyPlay(function* ({ canvas, userEvent }) {
    const key = canvas.getByLabelText("API Key");
    const row = key.closest('[data-slot="field"]')?.parentElement;
    assert.exists(row, "Expected the setting field to have a row");
    // An empty password default must not leave a blank status row behind.
    yield* perform(() =>
      expect(row.querySelector('[data-slot="setting-status"]')).toBeNull(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Filter this page" })),
    );
    yield* perform(() =>
      userEvent.type(canvas.getByRole("searchbox"), "retries"),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("textbox", { name: "API Max Retries" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(canvas.queryByLabelText("API Key")).not.toBeInTheDocument(),
    );
    yield* perform(() => userEvent.clear(canvas.getByRole("searchbox")));
    yield* perform(() =>
      userEvent.type(canvas.getByRole("searchbox"), "harmful"),
    );
    yield* perform(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "No settings on this page",
      ),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("link", { name: /Pathfinding Settings/u }),
      ).toBeVisible(),
    );
  }),
};

export const RowsOnWideScreens: Story = {
  args: { pageId: "ai" },
  play: storyPlay(function* ({ canvas }) {
    const label = canvas.getByText("API Base URL").getBoundingClientRect();
    const input = canvas.getByLabelText("API Base URL").getBoundingClientRect();
    const description = canvas
      .getByText("API server base URL, can also be changed to other providers")
      .getBoundingClientRect();
    // The help text sits below the label, and the control sits beside both.
    yield* perform(() =>
      expect(description.top).toBeGreaterThanOrEqual(label.bottom),
    );
    yield* perform(() => expect(input.left).toBeGreaterThan(description.right));
    yield* perform(() => expect(input.top).toBeLessThan(description.bottom));
  }),
};

export const MinMaxPair: Story = {
  args: { pageId: "bot" },
  play: storyPlay(function* ({ canvas }) {
    const min = canvas
      .getByRole("textbox", { name: "Min Join Delay (ms)" })
      .getBoundingClientRect();
    const max = canvas
      .getByRole("textbox", { name: "Max Join Delay (ms)" })
      .getBoundingClientRect();
    yield* perform(() => expect(max.top).toBe(min.top));
    yield* perform(() => expect(max.left).toBeGreaterThan(min.right));
  }),
};

export const AdvancedSettings: Story = {
  args: { pageId: "bot" },
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      expect(
        canvas.queryByRole("switch", { name: "Resolve SRV" }),
      ).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: /Advanced/u })),
    );
    yield* perform(() =>
      expect(canvas.getByRole("switch", { name: "Resolve SRV" })).toBeVisible(),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Filter this page" })),
    );
    yield* perform(() =>
      userEvent.type(canvas.getByRole("searchbox"), "read timeout"),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("textbox", { name: "Read Timeout" }),
      ).toBeVisible(),
    );
  }),
};

export const FocusedAdvancedSetting: Story = {
  args: { pageId: "bot", focusKey: "read-timeout" },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const control = canvas.getByRole("textbox", { name: "Read Timeout" });
    yield* perform(() => expect(control).toBeVisible());
    yield* perform(() => waitFor(() => expect(control).toHaveFocus()));
    yield* perform(() =>
      expect(
        canvas.getByRole("group", { name: "Read Timeout" }),
      ).toHaveAttribute("data-setting-focused", "true"),
    );
    yield* perform(() => expect(args.onSave).not.toHaveBeenCalled());
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Filter this page" })),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("searchbox", { name: "Filter this page" }),
      ).toHaveFocus(),
    );
  }),
};

export const OptionalPageFilter: Story = {
  play: storyPlay(function* ({ canvas, userEvent }) {
    // The page opens without a filter field, and every setting is shown.
    yield* perform(() =>
      expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(canvas.getByText("Changes save automatically.")).toBeVisible(),
    );
    const open = canvas.getByRole("button", { name: "Filter this page" });
    yield* perform(() => userEvent.click(open));
    const input = canvas.getByRole("searchbox", { name: "Filter this page" });
    yield* perform(() => expect(input).toHaveFocus());
    // Descriptions match as well as names.
    yield* perform(() => userEvent.type(input, "hostile mobs"));
    yield* perform(() =>
      expect(
        canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByRole("switch", { name: "Disable Pruning" }),
      ).not.toBeInTheDocument(),
    );
    // Escape clears the text first and keeps the field open.
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() => expect(input).toHaveValue(""));
    yield* perform(() => expect(input).toBeVisible());
    yield* perform(() =>
      expect(
        canvas.getByRole("switch", { name: "Disable Pruning" }),
      ).toBeVisible(),
    );
    yield* perform(() => userEvent.type(input, "harmful"));
    // Closing the filter also clears it, so no setting stays hidden.
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("button", { name: "Clear and close filter" }),
      ),
    );
    yield* perform(() =>
      expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument(),
    );
    yield* perform(() =>
      expect(
        canvas.getByRole("switch", { name: "Disable Pruning" }),
      ).toBeVisible(),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          canvas.getByRole("button", { name: "Filter this page" }),
        ).toHaveFocus(),
      ),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: "Filter this page" })),
    );
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() =>
      expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument(),
    );
  }),
};

export const Compact: Story = {
  args: { pageId: "ai", compact: true },
  play: storyPlay(function* ({ canvas, canvasElement }) {
    const label = canvas.getByText("API Base URL").getBoundingClientRect();
    const input = canvas.getByLabelText("API Base URL").getBoundingClientRect();
    yield* perform(() => expect(input.top).toBeGreaterThan(label.bottom));
    yield* perform(() =>
      expect(canvasElement.scrollWidth).toBeLessThanOrEqual(
        canvasElement.clientWidth,
      ),
    );
  }),
};

export const SaveFailure: Story = {
  args: { failSave: true },
  play: storyPlay(function* ({ canvas, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
      ),
    );
    yield* perform(() => expect(canvas.getByText("Not saved")).toBeVisible());
    yield* perform(() =>
      expect(
        canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
      ).toBeChecked(),
    );
  }),
};

export const Disabled: Story = {
  args: { disabled: true },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const toggle = canvas.getByRole("switch", {
      name: "Avoid Harmful Entities",
    });
    yield* perform(() =>
      expect(toggle).toHaveAttribute("aria-disabled", "true"),
    );
    yield* perform(() =>
      userEvent.click(canvas.getByText("Avoid Harmful Entities")),
    );
    yield* perform(() => expect(args.onSave).not.toHaveBeenCalled());
  }),
};

export const Demo: Story = {
  args: { persisted: false },
  play: storyPlay(function* ({ canvas }) {
    yield* perform(() =>
      expect(canvas.getByText("The demo does not save changes.")).toBeVisible(),
    );
    yield* perform(() =>
      expect(
        canvas.queryByText("Changes save automatically."),
      ).not.toBeInTheDocument(),
    );
  }),
};

export const DemoKeepsChoices: Story = {
  args: { pageId: "bot", persisted: false },
  play: storyPlay(function* ({ args, canvas, userEvent, canvasElement }) {
    yield* perform(() =>
      userEvent.click(canvas.getByRole("button", { name: /Advanced/u })),
    );
    const toggle = canvas.getByRole("switch", { name: "Resolve SRV" });
    yield* perform(() => expect(toggle).toBeChecked());
    yield* perform(() => userEvent.click(toggle));
    yield* perform(() =>
      expect(args.onSave).toHaveBeenCalledWith("bot", "resolve-srv", false),
    );
    yield* perform(() => waitFor(() => expect(toggle).not.toBeChecked()));

    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    yield* perform(() => userEvent.click(combo));
    const body = within(canvasElement.ownerDocument.body);
    const version1202 = yield* perform(() =>
      body.findByRole("option", { name: "1.20.2" }),
    );
    yield* perform(() => userEvent.click(version1202));
    yield* perform(() =>
      waitFor(() => expect(combo).toHaveTextContent("1.20.2")),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.queryByRole("dialog", { hidden: true }),
        ).not.toBeInTheDocument(),
      ),
    );
  }),
};

export const LongOptionList: Story = {
  args: { pageId: "bot" },
  play: storyPlay(function* ({ args, canvas, userEvent, canvasElement }) {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    yield* perform(() => userEvent.click(combo));
    const body = within(canvasElement.ownerDocument.body);
    const options = yield* perform(() => body.findAllByRole("option"));
    yield* perform(() => expect(options).toHaveLength(50));
    // The popup animates in, so wait until the hint is visible.
    yield* perform(() =>
      waitFor(() =>
        expect(body.getByText(/more options\. Type to narrow/u)).toBeVisible(),
      ),
    );

    yield* perform(() =>
      userEvent.type(body.getByPlaceholderText("Search value..."), "1.20"),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.getAllByRole("option").map((option) => option.textContent),
        ).toEqual(["1.20.5-1.20.6", "1.20.3-1.20.4", "1.20.2", "1.20-1.20.1"]),
      ),
    );
    yield* perform(() =>
      userEvent.click(body.getByRole("option", { name: "1.20.2" })),
    );
    yield* perform(() =>
      expect(args.onSave).toHaveBeenCalledWith(
        "bot",
        "protocol-version",
        expect.any(String),
      ),
    );
    yield* perform(() =>
      waitFor(() => expect(combo).toHaveTextContent("1.20.2")),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.queryByRole("dialog", { hidden: true }),
        ).not.toBeInTheDocument(),
      ),
    );
  }),
};

export const UnknownSavedOption: Story = {
  args: { pageId: "bot", invalidCombo: true, failSave: true },
  play: storyPlay(function* ({ args, canvas, userEvent, canvasElement }) {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    yield* perform(() => expect(combo).toHaveTextContent("Select an option"));
    yield* perform(() => expect(args.onSave).not.toHaveBeenCalled());
    yield* perform(() => userEvent.click(combo));
    const body = within(canvasElement.ownerDocument.body);
    const version12111 = yield* perform(() =>
      body.findByRole("option", { name: /1.21.11/u }),
    );
    yield* perform(() => userEvent.click(version12111));
    yield* perform(() => expect(args.onSave).toHaveBeenCalledTimes(1));
    yield* perform(() =>
      expect(args.onSave).toHaveBeenCalledWith(
        "bot",
        "protocol-version",
        "RELEASE|774",
      ),
    );
    yield* perform(() => expect(combo).toHaveTextContent("Select an option"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          body.queryByRole("dialog", { hidden: true }),
        ).not.toBeInTheDocument(),
      ),
    );
  }),
};

export const EmptyOptions: Story = {
  args: { pageId: "bot", emptyCombo: true },
  play: storyPlay(function* ({ args, canvas }) {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    yield* perform(() => expect(combo).toBeDisabled());
    yield* perform(() => expect(args.onSave).not.toHaveBeenCalled());
  }),
};

export const InvalidUrlIsNotSaved: Story = {
  args: { pageId: "ai", urlInput: true },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const input = canvas.getByLabelText("API Base URL");
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "https:"));
    yield* perform(() =>
      expect(canvas.getByText("Enter a valid URL.")).toBeVisible(),
    );
    yield* perform(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    // Wait past the save delay, then leave the field.
    yield* Effect.sleep("600 millis");
    yield* perform(() => userEvent.tab());
    yield* perform(() => expect(args.onSave).not.toHaveBeenCalled());
    yield* perform(() => userEvent.clear(input));
    yield* perform(() => userEvent.type(input, "https://api.example.com/v1"));
    yield* perform(() => userEvent.tab());
    yield* perform(() =>
      expect(args.onSave).toHaveBeenLastCalledWith(
        "ai",
        "api-base-url",
        "https://api.example.com/v1",
      ),
    );
  }),
};

export const FailedListSaveKeepsTypedEntry: Story = {
  args: { pageId: "ai", stringList: true, failSave: true },
  play: storyPlay(function* ({ args, canvas, userEvent }) {
    const entry = canvas.getByRole("textbox", {
      name: "Allowed hosts entry 1",
    });
    yield* perform(() => userEvent.clear(entry));
    yield* perform(() => userEvent.type(entry, "beta.example"));
    // The save fails after the typing pause while the entry keeps focus.
    yield* perform(() =>
      waitFor(() =>
        expect(args.onSave).toHaveBeenCalledWith("ai", STORY_LIST_KEY, [
          "beta.example",
        ]),
      ),
    );
    yield* perform(() =>
      waitFor(() => expect(canvas.getByText("Not saved")).toBeVisible()),
    );
    yield* perform(() => expect(entry).toHaveFocus());
    yield* perform(() => expect(entry).toHaveValue("beta.example"));
  }),
};
