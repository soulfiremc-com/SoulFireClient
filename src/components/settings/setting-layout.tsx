import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field.tsx";
import { cn } from "@/lib/utils.tsx";

/*
 * Settings layout rules, shared by server-driven settings pages, project
 * settings, and user settings:
 *
 * - SettingsContent sets the one content width (max-w-3xl) and is the
 *   `settings` size container.
 * - When that container is at least 42rem wide, each setting is a row: the
 *   label and help text on the left, the control in a fixed 20rem column on
 *   the right. Narrower containers stack the control below the help text.
 * - Fields outside SettingsContent, for example in dialogs, always stack,
 *   because the container query only matches inside it.
 * - Wide controls, such as lists and text areas, always stack.
 * - Help text always sits directly below the label, never below the control.
 */

/** Places the label column and the control column side by side. */
const ROW_LAYOUT =
  "@2xl/settings:grid @2xl/settings:grid-cols-[minmax(0,1fr)_20rem] @2xl/settings:items-start @2xl/settings:gap-x-10";

/** The width rule and size container for all settings content. */
export function SettingsContent(props: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="settings-content"
      className={cn(
        "@container/settings flex w-full max-w-3xl min-w-0 flex-col gap-8",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}

/**
 * A group of settings under a small section label. Rows are separated by
 * dividers. Without a title, only the rows render.
 */
export function SettingsSection(props: {
  id?: string | undefined;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  const headingId = props.id ? `${props.id}-heading` : undefined;
  return (
    <section
      id={props.id}
      aria-labelledby={props.title ? headingId : undefined}
      // Without a header, a top divider still marks where the rows start.
      className={cn("flex scroll-mt-4 flex-col", !props.title && "border-t")}
    >
      {props.title && (
        <div className="flex flex-col gap-1 border-b pb-3">
          <h2
            id={headingId}
            className="font-mono text-xs tracking-wider text-muted-foreground uppercase"
          >
            {props.title}
          </h2>
          {props.description && (
            <p className="text-sm text-muted-foreground">{props.description}</p>
          )}
        </div>
      )}
      <SettingsRows>{props.children}</SettingsRows>
    </section>
  );
}

/**
 * A sticky list of the page's sections, beside the settings content on wide
 * screens. Hidden on narrow screens, where the sections follow each other.
 */
export function SettingsIndex(props: {
  entries: readonly { id: string; title: ReactNode; target: string }[];
}) {
  const { t } = useTranslation("common");
  return (
    <nav
      aria-label={t("settingsPage.onThisPage")}
      className="sticky top-4 hidden w-48 shrink-0 flex-col gap-3 xl:flex"
    >
      <p className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
        {t("settingsPage.onThisPage")}
      </p>
      <ul className="flex flex-col border-l">
        {props.entries.map((entry) => (
          <li key={entry.id}>
            <a
              href={`#${entry.target}`}
              className="-ml-px block border-l border-transparent py-1 pl-3 text-sm text-muted-foreground hover:border-foreground hover:text-foreground"
              onClick={(event) => {
                // The router owns the URL, so scroll without changing it.
                event.preventDefault();
                document
                  .querySelector(`#${CSS.escape(entry.target)}`)
                  ?.scrollIntoView({ block: "start" });
              }}
            >
              {entry.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A list of setting rows, separated by dividers. */
export function SettingsRows(props: { children: ReactNode }) {
  return (
    <div
      data-slot="settings-rows"
      className="flex flex-col divide-y *:py-5 *:first:pt-4 *:last:pb-0"
    >
      {props.children}
    </div>
  );
}

/**
 * How a setting places its control:
 * - `row`: beside the help text in wide settings content, below it otherwise.
 * - `stacked`: always below the help text, for lists and text areas.
 * - `paired`: one half of a pair, such as a minimum and a maximum. Use it
 *   inside SettingsPair, which lines up both labels and both controls.
 */
export type SettingLayoutVariant = "row" | "stacked" | "paired";

/** Lines up the label and control rows of both halves of a pair. */
const PAIRED_LAYOUT =
  "@md/settings:row-span-2 @md/settings:grid @md/settings:grid-rows-subgrid";

/** A label and help text with a control. See the layout rules above. */
export function SettingInputLayout(props: {
  title: ReactNode;
  children: ReactNode;
  invalid?: boolean;
  disabled?: boolean;
  busy?: boolean;
  variant?: SettingLayoutVariant | undefined;
}) {
  return (
    <Field
      className={cn(
        "min-w-0",
        (props.variant ?? "row") === "row" && ROW_LAYOUT,
        props.variant === "paired" && PAIRED_LAYOUT,
      )}
      data-invalid={props.invalid}
      data-disabled={props.disabled}
      aria-busy={props.busy}
    >
      {props.title}
      <div className="flex min-w-0 flex-col gap-2">{props.children}</div>
    </Field>
  );
}

/** Two settings that belong together, side by side when there is room. */
export function SettingsPair(props: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-6 gap-y-5 @md/settings:grid-cols-2 @md/settings:gap-y-2">
      {props.children}
    </div>
  );
}

/** A label and help text with a switch, which sits in the control column. */
export function SettingSwitchLayout(props: {
  title: ReactNode;
  control: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Field
      orientation="horizontal"
      className={cn("min-w-0", ROW_LAYOUT)}
      data-disabled={props.disabled}
    >
      {props.title}
      <div className="flex shrink-0">{props.control}</div>
    </Field>
  );
}

/** A small dot that shows when the surrounding setting differs from its default. */
function ChangedDot() {
  return (
    <span
      aria-hidden="true"
      data-slot="setting-changed-dot"
      className="hidden size-1.5 shrink-0 rounded-full bg-primary group-data-[changed=true]/setting:inline-block"
    />
  );
}

export function SettingLabelText(props: { children: ReactNode }) {
  return (
    <>
      {props.children}
      <ChangedDot />
    </>
  );
}

export function ComponentTitle(props: {
  title: ReactNode;
  description: ReactNode;
  inputId?: string;
  descriptionId?: string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {props.inputId ? (
        <FieldLabel htmlFor={props.inputId} className="items-center">
          <SettingLabelText>{props.title}</SettingLabelText>
        </FieldLabel>
      ) : (
        <p className="flex items-center gap-2 text-sm font-medium">
          <SettingLabelText>{props.title}</SettingLabelText>
        </p>
      )}
      {props.description && (
        <FieldDescription id={props.descriptionId}>
          {props.description}
        </FieldDescription>
      )}
    </div>
  );
}
