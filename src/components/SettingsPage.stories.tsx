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
import type { SettingWriteError } from "@/components/setting-atoms";
import { DemoReadOnlyError } from "@/lib/instance-mutations";
import type { BaseSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { assertDefined } from "@/lib/assert-defined";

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
  onSave: (namespace: string, key: string, value: JsonValue) => void;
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
  const demoPage = assertDefined(
    demoInstanceSettings.find((entry) => entry.id === pageId),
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
              Effect.suspend((): Effect.Effect<void, SettingWriteError> => {
                onSave(namespace, key, value);
                // Like the app without a server, the demo stores nothing.
                if (!persisted) return Effect.fail(DemoReadOnlyError.make({}));
                if (failSave)
                  return Effect.fail(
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
                return Effect.void;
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
    onSave: fn<() => void>(),
  },
} satisfies Meta<typeof SettingsFormExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pathfinding: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const toggle = canvas.getByRole("switch", {
      name: "Avoid Harmful Entities",
    });
    await expect(toggle).toBeChecked();
    // Clicking the visible label must operate the switch too.
    await userEvent.click(canvas.getByText("Avoid Harmful Entities"));
    await expect(toggle).not.toBeChecked();
    await expect(args.onSave).toHaveBeenLastCalledWith(
      "pathfinding",
      "avoid-harmful-entities",
      false,
    );
    const row = assertDefined(
      toggle.closest('[data-slot="field"]')?.parentElement,
      "Expected the setting field to have a row",
    );
    const changedDot = assertDefined(
      row.querySelector('[data-slot="setting-changed-dot"]'),
      "Expected the setting label to have a changed marker",
    );
    await expect(changedDot).toBeVisible();
    await userEvent.click(
      within(row).getByRole("button", { name: "Reset to default" }),
    );
    await expect(toggle).toBeChecked();
    await expect(changedDot).not.toBeVisible();
    await expect(args.onSave).toHaveBeenLastCalledWith(
      "pathfinding",
      "avoid-harmful-entities",
      true,
    );
  },
};

export const AI: Story = {
  args: { pageId: "ai" },
  play: async ({ canvas, userEvent }) => {
    const key = canvas.getByLabelText("API Key");
    const row = assertDefined(
      key.closest('[data-slot="field"]')?.parentElement,
      "Expected the setting field to have a row",
    );
    // An empty password default must not leave a blank status row behind.
    await expect(row.querySelector('[data-slot="setting-status"]')).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter this page" }),
    );
    await userEvent.type(canvas.getByRole("searchbox"), "retries");
    await expect(
      canvas.getByRole("textbox", { name: "API Max Retries" }),
    ).toBeVisible();
    await expect(canvas.queryByLabelText("API Key")).not.toBeInTheDocument();
    await userEvent.clear(canvas.getByRole("searchbox"));
    await userEvent.type(canvas.getByRole("searchbox"), "harmful");
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "No settings on this page",
    );
    await expect(
      canvas.getByRole("link", { name: /Pathfinding Settings/u }),
    ).toBeVisible();
  },
};

export const RowsOnWideScreens: Story = {
  args: { pageId: "ai" },
  play: async ({ canvas }) => {
    const label = canvas.getByText("API Base URL").getBoundingClientRect();
    const input = canvas.getByLabelText("API Base URL").getBoundingClientRect();
    const description = canvas
      .getByText("API server base URL, can also be changed to other providers")
      .getBoundingClientRect();
    // The help text sits below the label, and the control sits beside both.
    await expect(description.top).toBeGreaterThanOrEqual(label.bottom);
    await expect(input.left).toBeGreaterThan(description.right);
    await expect(input.top).toBeLessThan(description.bottom);
  },
};

export const MinMaxPair: Story = {
  args: { pageId: "bot" },
  play: async ({ canvas }) => {
    const min = canvas
      .getByRole("textbox", { name: "Min Join Delay (ms)" })
      .getBoundingClientRect();
    const max = canvas
      .getByRole("textbox", { name: "Max Join Delay (ms)" })
      .getBoundingClientRect();
    await expect(max.top).toBe(min.top);
    await expect(max.left).toBeGreaterThan(min.right);
  },
};

export const AdvancedSettings: Story = {
  args: { pageId: "bot" },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.queryByRole("switch", { name: "Resolve SRV" }),
    ).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: /Advanced/u }));
    await expect(
      canvas.getByRole("switch", { name: "Resolve SRV" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter this page" }),
    );
    await userEvent.type(canvas.getByRole("searchbox"), "read timeout");
    await expect(
      canvas.getByRole("textbox", { name: "Read Timeout" }),
    ).toBeVisible();
  },
};

export const FocusedAdvancedSetting: Story = {
  args: { pageId: "bot", focusKey: "read-timeout" },
  play: async ({ args, canvas, userEvent }) => {
    const control = canvas.getByRole("textbox", { name: "Read Timeout" });
    await expect(control).toBeVisible();
    await waitFor(() => expect(control).toHaveFocus());
    await expect(
      canvas.getByRole("group", { name: "Read Timeout" }),
    ).toHaveAttribute("data-setting-focused", "true");
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter this page" }),
    );
    await expect(
      canvas.getByRole("searchbox", { name: "Filter this page" }),
    ).toHaveFocus();
  },
};

export const OptionalPageFilter: Story = {
  play: async ({ canvas, userEvent }) => {
    // The page opens without a filter field, and every setting is shown.
    await expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument();
    await expect(canvas.getByText("Changes save automatically.")).toBeVisible();
    const open = canvas.getByRole("button", { name: "Filter this page" });
    await userEvent.click(open);
    const input = canvas.getByRole("searchbox", { name: "Filter this page" });
    await expect(input).toHaveFocus();
    // Descriptions match as well as names.
    await userEvent.type(input, "hostile mobs");
    await expect(
      canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("switch", { name: "Disable Pruning" }),
    ).not.toBeInTheDocument();
    // Escape clears the text first and keeps the field open.
    await userEvent.keyboard("{Escape}");
    await expect(input).toHaveValue("");
    await expect(input).toBeVisible();
    await expect(
      canvas.getByRole("switch", { name: "Disable Pruning" }),
    ).toBeVisible();
    await userEvent.type(input, "harmful");
    // Closing the filter also clears it, so no setting stays hidden.
    await userEvent.click(
      canvas.getByRole("button", { name: "Clear and close filter" }),
    );
    await expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("switch", { name: "Disable Pruning" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Filter this page" }),
      ).toHaveFocus(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter this page" }),
    );
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByRole("searchbox")).not.toBeInTheDocument();
  },
};

export const Compact: Story = {
  args: { pageId: "ai", compact: true },
  play: async ({ canvas, canvasElement }) => {
    const label = canvas.getByText("API Base URL").getBoundingClientRect();
    const input = canvas.getByLabelText("API Base URL").getBoundingClientRect();
    await expect(input.top).toBeGreaterThan(label.bottom);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(
      canvasElement.clientWidth,
    );
  },
};

export const SaveFailure: Story = {
  args: { failSave: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
    );
    await expect(canvas.getByText("Not saved")).toBeVisible();
    await expect(
      canvas.getByRole("switch", { name: "Avoid Harmful Entities" }),
    ).toBeChecked();
  },
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ args, canvas, userEvent }) => {
    const toggle = canvas.getByRole("switch", {
      name: "Avoid Harmful Entities",
    });
    await expect(toggle).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(canvas.getByText("Avoid Harmful Entities"));
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

export const Demo: Story = {
  args: { persisted: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("The demo does not save changes."),
    ).toBeVisible();
    await expect(
      canvas.queryByText("Changes save automatically."),
    ).not.toBeInTheDocument();
  },
};

export const DemoKeepsChoices: Story = {
  args: { pageId: "bot", persisted: false },
  play: async ({ args, canvas, userEvent, canvasElement }) => {
    await userEvent.click(canvas.getByRole("button", { name: /Advanced/u }));
    const toggle = canvas.getByRole("switch", { name: "Resolve SRV" });
    await expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await expect(args.onSave).toHaveBeenCalledWith("bot", "resolve-srv", false);
    await waitFor(() => expect(toggle).not.toBeChecked());

    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    await userEvent.click(combo);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("option", { name: "1.20.2" }));
    await waitFor(() => expect(combo).toHaveTextContent("1.20.2"));
    await waitFor(() =>
      expect(
        body.queryByRole("dialog", { hidden: true }),
      ).not.toBeInTheDocument(),
    );
  },
};

export const LongOptionList: Story = {
  args: { pageId: "bot" },
  play: async ({ args, canvas, userEvent, canvasElement }) => {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    await userEvent.click(combo);
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findAllByRole("option")).toHaveLength(50);
    // The popup animates in, so wait until the hint is visible.
    await waitFor(() =>
      expect(body.getByText(/more options\. Type to narrow/u)).toBeVisible(),
    );

    await userEvent.type(body.getByPlaceholderText("Search value..."), "1.20");
    await waitFor(() =>
      expect(
        body.getAllByRole("option").map((option) => option.textContent),
      ).toEqual(["1.20.5-1.20.6", "1.20.3-1.20.4", "1.20.2", "1.20-1.20.1"]),
    );
    await userEvent.click(body.getByRole("option", { name: "1.20.2" }));
    await expect(args.onSave).toHaveBeenCalledWith(
      "bot",
      "protocol-version",
      expect.any(String),
    );
    await waitFor(() => expect(combo).toHaveTextContent("1.20.2"));
    await waitFor(() =>
      expect(
        body.queryByRole("dialog", { hidden: true }),
      ).not.toBeInTheDocument(),
    );
  },
};

export const UnknownSavedOption: Story = {
  args: { pageId: "bot", invalidCombo: true, failSave: true },
  play: async ({ args, canvas, userEvent, canvasElement }) => {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    await expect(combo).toHaveTextContent("Select an option");
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.click(combo);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("option", { name: /1.21.11/u }),
    );
    await expect(args.onSave).toHaveBeenCalledTimes(1);
    await expect(args.onSave).toHaveBeenCalledWith(
      "bot",
      "protocol-version",
      "RELEASE|774",
    );
    await expect(combo).toHaveTextContent("Select an option");
    await waitFor(() =>
      expect(
        body.queryByRole("dialog", { hidden: true }),
      ).not.toBeInTheDocument(),
    );
  },
};

export const EmptyOptions: Story = {
  args: { pageId: "bot", emptyCombo: true },
  play: async ({ args, canvas }) => {
    const combo = canvas.getByRole("combobox", { name: "Protocol Version" });
    await expect(combo).toBeDisabled();
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

export const InvalidUrlIsNotSaved: Story = {
  args: { pageId: "ai", urlInput: true },
  play: async ({ args, canvas, userEvent }) => {
    const input = canvas.getByLabelText("API Base URL");
    await userEvent.clear(input);
    await userEvent.type(input, "https:");
    await expect(canvas.getByText("Enter a valid URL.")).toBeVisible();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    // Wait past the save delay, then leave the field.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    });
    await userEvent.tab();
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "https://api.example.com/v1");
    await userEvent.tab();
    await expect(args.onSave).toHaveBeenLastCalledWith(
      "ai",
      "api-base-url",
      "https://api.example.com/v1",
    );
  },
};

export const FailedListSaveKeepsTypedEntry: Story = {
  args: { pageId: "ai", stringList: true, failSave: true },
  play: async ({ args, canvas, userEvent }) => {
    const entry = canvas.getByRole("textbox", {
      name: "Allowed hosts entry 1",
    });
    await userEvent.clear(entry);
    await userEvent.type(entry, "beta.example");
    // The save fails after the typing pause while the entry keeps focus.
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith("ai", STORY_LIST_KEY, [
        "beta.example",
      ]),
    );
    await waitFor(() => expect(canvas.getByText("Not saved")).toBeVisible());
    await expect(entry).toHaveFocus();
    await expect(entry).toHaveValue("beta.example");
  },
};
