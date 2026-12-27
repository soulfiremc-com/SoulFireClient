import { IntegratedConfigureMenu } from "@/components/launcher/integrated-configure-menu.tsx";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  CheckIcon,
  CircleAlertIcon,
  CodeXmlIcon,
  GaugeIcon,
  LoaderCircleIcon,
  type LucideIcon,
  PlayIcon,
  ServerIcon,
} from "lucide-react";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  StartupRecovery,
  StartupProgress,
} from "@/components/launcher/startup-status.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Credenza,
  CredenzaContent,
  CredenzaTitle,
} from "@/components/ui/credenza.tsx";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group.tsx";
import type { BotFailureKind } from "@/lib/bot-fleet.ts";
import type {
  LauncherFailure,
  LauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import {
  buildWelcomePlan,
  defaultAccounts,
  defaultBotCount,
  getWelcomeSteps,
  MAX_WELCOME_BOTS,
  parseMinecraftAddress,
  parseWelcomeBotCount,
  type WelcomeAccounts,
  type WelcomeGoal,
  type WelcomePlan,
  type WelcomeStep,
} from "@/lib/welcome.ts";
import type { WelcomeSetupStage } from "@/lib/welcome-setup.ts";

export type WelcomeServerState =
  | {
      status: "starting";
      stage: LauncherStartupStage;
      operation?: LauncherFailure["operation"] | undefined;
    }
  | { status: "ready" }
  | { status: "failed"; failure: LauncherFailure };

export type WelcomeFinishState =
  | { status: "idle" }
  /** The user finished the questions before the server was ready. */
  | { status: "queued" }
  | { status: "running"; stage: WelcomeSetupStage }
  | { status: "failed"; stage: WelcomeSetupStage; canOpenProject: boolean }
  /** Setup is done and the first bot is joining the Minecraft server. */
  | { status: "connecting" }
  /** The first bot could not join. The fix opens the matching page. */
  | {
      status: "connectFailed";
      kind: BotFailureKind;
      message: string;
      fixLabelKey: string | null;
    };

const GOALS: readonly { id: WelcomeGoal; icon: LucideIcon }[] = [
  { id: "automate", icon: BotIcon },
  { id: "test", icon: GaugeIcon },
  { id: "build", icon: CodeXmlIcon },
];

const LOCAL_MINECRAFT_ADDRESS = "127.0.0.1:25565";

export function WelcomeFlow({
  server,
  finish,
  serverOutput,
  onFinish,
  onRetryServer,
  onUseOtherServer,
  onSkip,
  onOpenProject,
  onFixFailure,
  onStepComplete,
}: {
  server: WelcomeServerState;
  finish: WelcomeFinishState;
  /** The local server's output, shown when it fails to start. */
  serverOutput?: ReactNode;
  onFinish: (plan: WelcomePlan) => void;
  onRetryServer: () => void;
  onUseOtherServer: () => void;
  onSkip: (step: WelcomeStep) => void;
  /** Opens the project that a failed setup already created. */
  onOpenProject: () => void;
  /** Opens the page that fixes the first bot's connection failure. */
  onFixFailure: () => void;
  onStepComplete?: (step: WelcomeStep, goal: WelcomeGoal) => void;
}) {
  const { t } = useTranslation("login");
  const [goal, setGoal] = useState<WelcomeGoal | null>(null);
  const [step, setStep] = useState<WelcomeStep>("goal");
  const [address, setAddress] = useState("");
  const [accounts, setAccounts] = useState<WelcomeAccounts>("offline");
  const [botCount, setBotCount] = useState("1");
  const [showErrors, setShowErrors] = useState(false);
  const stepTitle = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  useLayoutEffect(() => {
    // The server step focuses the address input when it mounts.
    if (previousStep.current !== step && step !== "server") {
      stepTitle.current?.focus();
    }
    previousStep.current = step;
  }, [step]);

  const steps = getWelcomeSteps(goal);
  const index = steps.indexOf(step);
  const busy =
    finish.status === "running" ||
    finish.status === "queued" ||
    finish.status === "connecting";
  const connectFailed = finish.status === "connectFailed" && step === "review";

  const stepValid =
    step === "server"
      ? parseMinecraftAddress(address) !== null
      : step === "accounts"
        ? accounts === "microsoft" || parseWelcomeBotCount(botCount) !== null
        : goal !== null;

  const next = () => {
    if (!stepValid || goal === null) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    onStepComplete?.(step, goal);
    const following = steps[index + 1];
    if (following) setStep(following);
  };

  const plan =
    goal === null
      ? null
      : buildWelcomePlan({
          goal,
          address,
          accounts,
          botCount: parseWelcomeBotCount(botCount) ?? 1,
        });

  return (
    <div className="grid w-full gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] lg:gap-12">
      <section
        aria-labelledby="welcome-step-title"
        className="flex w-full max-w-2xl min-w-0 flex-col gap-6"
      >
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground tabular-nums">
            {goal === null
              ? t("welcome.firstStep")
              : t("welcome.stepCount", {
                  current: index + 1,
                  total: steps.length,
                })}
          </p>
          <h1
            ref={stepTitle}
            id="welcome-step-title"
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl"
          >
            {step === "review" && plan
              ? t(`welcome.review.title.${reviewKind(plan)}`)
              : t(`welcome.${step}.title`)}
          </h1>
          {step === "goal" && (
            <p className="max-w-prose text-muted-foreground">
              {t("welcome.goal.description")}
            </p>
          )}
        </div>

        <form
          className="flex flex-col gap-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (step === "review") {
              if (plan && !busy) onFinish(plan);
              return;
            }
            next();
          }}
        >
          {step === "goal" && (
            <RadioGroup
              aria-labelledby="welcome-step-title"
              value={goal ?? ""}
              onValueChange={(value) => {
                const picked = GOALS.find((item) => item.id === value)?.id;
                if (!picked) return;
                setGoal(picked);
                setAccounts(defaultAccounts(picked));
                setBotCount(String(defaultBotCount(picked)));
              }}
            >
              {GOALS.map((item) => (
                <FieldLabel key={item.id} htmlFor={`welcome-goal-${item.id}`}>
                  <Field orientation="horizontal">
                    <item.icon
                      aria-hidden="true"
                      className="mt-0.5 size-5 shrink-0 text-muted-foreground"
                    />
                    <FieldContent>
                      <FieldTitle>
                        {t(`welcome.goal.${item.id}.title`)}
                      </FieldTitle>
                      <FieldDescription>
                        {t(`welcome.goal.${item.id}.description`)}
                      </FieldDescription>
                    </FieldContent>
                    <RadioGroupItem
                      id={`welcome-goal-${item.id}`}
                      value={item.id}
                    />
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          )}

          {step === "server" && goal !== null && (
            <ServerStep
              goal={goal}
              address={address}
              showErrors={showErrors}
              onChange={setAddress}
            />
          )}

          {step === "accounts" && (
            <AccountsStep
              accounts={accounts}
              botCount={botCount}
              showErrors={showErrors}
              onAccountsChange={setAccounts}
              onBotCountChange={setBotCount}
            />
          )}

          {step === "review" && plan && (
            <ReviewStep plan={plan} server={server} finish={finish} />
          )}

          <div className="flex flex-wrap items-center gap-3">
            {index > 0 && !connectFailed && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  const previous = steps[index - 1];
                  if (previous) {
                    setShowErrors(false);
                    setStep(previous);
                  }
                }}
              >
                <ArrowLeftIcon data-icon="inline-start" />
                {t("welcome.back")}
              </Button>
            )}
            {connectFailed ? (
              <>
                {finish.fixLabelKey && (
                  <Button type="button" size="lg" onClick={onFixFailure}>
                    {t(`instance:${finish.fixLabelKey}`)}
                  </Button>
                )}
                <Button
                  type="button"
                  size="lg"
                  variant={finish.fixLabelKey ? "outline" : "default"}
                  onClick={onOpenProject}
                >
                  {t("welcome.review.openProject")}
                </Button>
              </>
            ) : step === "review" && plan ? (
              <Button
                type="submit"
                size="lg"
                disabled={busy || server.status === "failed"}
              >
                {busy ? (
                  <LoaderCircleIcon
                    data-icon="inline-start"
                    className="motion-safe:animate-spin"
                  />
                ) : (
                  <PlayIcon data-icon="inline-start" />
                )}
                <span>
                  {finish.status === "failed"
                    ? t("welcome.review.retry")
                    : plan.botCount > 0
                      ? t("welcome.review.startBots", { count: plan.botCount })
                      : t("welcome.review.createProject")}
                </span>
              </Button>
            ) : (
              <Button
                type="submit"
                size="lg"
                disabled={step === "goal" && goal === null}
              >
                {t("welcome.continue")}
                <ArrowRightIcon data-icon="inline-end" />
              </Button>
            )}
            {finish.status === "failed" && finish.canOpenProject && (
              <Button type="button" variant="outline" onClick={onOpenProject}>
                {t("welcome.review.openProject")}
              </Button>
            )}
          </div>
        </form>
      </section>

      <ServerRail
        server={server}
        output={serverOutput}
        onRetry={onRetryServer}
        onUseOtherServer={onUseOtherServer}
        onSkip={() => {
          onSkip(step);
        }}
      />
    </div>
  );
}

function reviewKind(plan: WelcomePlan) {
  if (plan.goal === "build") return "build";
  return plan.botCount > 0 ? "bots" : "project";
}

function ServerStep({
  goal,
  address,
  showErrors,
  onChange,
}: {
  goal: WelcomeGoal;
  address: string;
  showErrors: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("login");
  const id = useId();
  const invalid = showErrors && parseMinecraftAddress(address) === null;
  return (
    <FieldGroup>
      <Field data-invalid={invalid}>
        <FieldLabel htmlFor={id}>{t("welcome.server.label")}</FieldLabel>
        <Input
          id={id}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          inputMode="url"
          className="h-11 font-mono"
          placeholder={t("welcome.server.placeholder")}
          value={address}
          aria-invalid={invalid}
          aria-describedby={`${id}-description`}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        {invalid ? (
          <FieldError id={`${id}-description`}>
            {t("welcome.server.invalid")}
          </FieldError>
        ) : (
          <FieldDescription id={`${id}-description`}>
            {t("welcome.server.description")}
          </FieldDescription>
        )}
        <Button
          type="button"
          variant="link"
          size="inline"
          className="w-fit"
          onClick={() => {
            onChange(LOCAL_MINECRAFT_ADDRESS);
          }}
        >
          {t("welcome.server.thisComputer")}
        </Button>
      </Field>
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <CircleAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
        />
        {t(`welcome.server.rules.${goal === "test" ? "test" : "automate"}`)}
      </p>
    </FieldGroup>
  );
}

function AccountsStep({
  accounts,
  botCount,
  showErrors,
  onAccountsChange,
  onBotCountChange,
}: {
  accounts: WelcomeAccounts;
  botCount: string;
  showErrors: boolean;
  onAccountsChange: (value: WelcomeAccounts) => void;
  onBotCountChange: (value: string) => void;
}) {
  const { t } = useTranslation("login");
  const countId = useId();
  const invalid = showErrors && parseWelcomeBotCount(botCount) === null;
  return (
    <FieldGroup>
      <RadioGroup
        aria-labelledby="welcome-step-title"
        value={accounts}
        onValueChange={(value) => {
          onAccountsChange(value === "microsoft" ? "microsoft" : "offline");
        }}
      >
        {(["offline", "microsoft"] as const).map((kind) => (
          <FieldLabel key={kind} htmlFor={`welcome-accounts-${kind}`}>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldTitle>{t(`welcome.accounts.${kind}.title`)}</FieldTitle>
                <FieldDescription>
                  {t(`welcome.accounts.${kind}.description`)}
                </FieldDescription>
              </FieldContent>
              <RadioGroupItem id={`welcome-accounts-${kind}`} value={kind} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {accounts === "offline" && (
        <Field className="w-40" data-invalid={invalid}>
          <FieldLabel htmlFor={countId}>
            {t("welcome.accounts.count")}
          </FieldLabel>
          <Input
            id={countId}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_WELCOME_BOTS}
            step={1}
            value={botCount}
            aria-invalid={invalid}
            onChange={(event) => {
              onBotCountChange(event.target.value);
            }}
          />
          {invalid && (
            <FieldError>
              {t("welcome.accounts.countInvalid", { max: MAX_WELCOME_BOTS })}
            </FieldError>
          )}
        </Field>
      )}
    </FieldGroup>
  );
}

function ReviewStep({
  plan,
  server,
  finish,
}: {
  plan: WelcomePlan;
  server: WelcomeServerState;
  finish: WelcomeFinishState;
}) {
  const { t } = useTranslation("login");
  return (
    <div className="flex flex-col gap-6">
      {plan.goal === "build" ? (
        <p className="max-w-prose text-muted-foreground">
          {t("welcome.review.buildDescription")}
        </p>
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t("welcome.review.goal")}</dt>
          <dd>{t(`welcome.goal.${plan.goal}.title`)}</dd>
          <dt className="text-muted-foreground">
            {t("welcome.review.server")}
          </dt>
          <dd className="truncate font-mono select-text">{plan.address}</dd>
          <dt className="text-muted-foreground">
            {t("welcome.review.accounts")}
          </dt>
          <dd>
            {plan.accounts === "offline"
              ? t("welcome.review.offlineAccounts", { count: plan.botCount })
              : t("welcome.review.microsoftAccounts")}
          </dd>
        </dl>
      )}
      {finish.status === "queued" && server.status === "starting" && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Alert renders a div, and the status role announces this update
        <Alert role="status">
          <LoaderCircleIcon className="motion-safe:animate-spin" />
          <AlertTitle>{t("welcome.review.queued.title")}</AlertTitle>
          <AlertDescription>
            {t("welcome.review.queued.description")}
          </AlertDescription>
        </Alert>
      )}
      {finish.status === "running" && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Alert renders a div, and the status role announces this update
        <Alert role="status">
          <LoaderCircleIcon className="motion-safe:animate-spin" />
          <AlertTitle>
            {t(`welcome.setup.${finish.stage}`, { count: plan.botCount })}
          </AlertTitle>
        </Alert>
      )}
      {finish.status === "connecting" && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Alert renders a div, and the status role announces this update
        <Alert role="status">
          <LoaderCircleIcon className="motion-safe:animate-spin" />
          <AlertTitle>{t("welcome.connect.title")}</AlertTitle>
          <AlertDescription>
            {t("welcome.connect.description", { address: plan.address })}
          </AlertDescription>
        </Alert>
      )}
      {finish.status === "connectFailed" && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>
            {t(`instance:fleet.kind.${finish.kind}.title`)}
          </AlertTitle>
          <AlertDescription>
            <div className="flex flex-col gap-2">
              {t(`instance:fleet.kind.${finish.kind}.description`)}
              {finish.message && (
                <span className="font-mono text-xs wrap-break-word select-text">
                  {finish.message}
                </span>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}
      {finish.status === "failed" && (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{t(`welcome.setup.error.${finish.stage}`)}</AlertTitle>
          <AlertDescription>
            {t("welcome.setup.error.description")}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function ServerRail({
  server,
  output,
  onRetry,
  onUseOtherServer,
  onSkip,
}: {
  server: WelcomeServerState;
  output?: ReactNode;
  onRetry: () => void;
  onUseOtherServer: () => void;
  onSkip: () => void;
}) {
  const { t } = useTranslation("login");
  const [configuring, setConfiguring] = useState(false);
  return (
    <aside
      aria-labelledby="welcome-server-title"
      className="flex min-w-0 flex-col gap-4 md:border-l md:pl-6"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="welcome-server-title"
          className="flex items-center gap-2 text-sm font-medium"
        >
          <ServerIcon aria-hidden="true" className="size-4" />
          {server.status === "failed"
            ? t("integrated.title")
            : server.status === "ready"
              ? t("welcome.rail.readyTitle")
              : t("welcome.rail.title")}
        </h2>
        {server.status !== "failed" && (
          <p className="text-sm text-muted-foreground">
            {server.status === "ready"
              ? t("welcome.rail.readyDescription")
              : t("welcome.rail.description")}
          </p>
        )}
      </div>
      <div aria-live="polite" className="empty:hidden">
        {server.status === "starting" && (
          <StartupProgress stage={server.stage} operation={server.operation} />
        )}
        {server.status === "ready" && (
          <p className="flex items-center gap-2 text-sm">
            <CheckIcon
              aria-hidden="true"
              className="size-4 text-success-emphasis"
            />
            {t("welcome.rail.running")}
          </p>
        )}
      </div>
      {server.status === "failed" && (
        <div className="flex flex-col gap-3">
          <StartupRecovery
            failure={server.failure}
            onRetry={onRetry}
            onConfigure={() => {
              setConfiguring(true);
            }}
            onUseOtherServer={onUseOtherServer}
          />
          <Credenza open={configuring} onOpenChange={setConfiguring}>
            <CredenzaContent className="max-h-[calc(100dvh-5rem)] overflow-y-auto p-0 sm:max-w-lg">
              <CredenzaTitle className="sr-only">
                {t("integrated.changeSettings")}
              </CredenzaTitle>
              <IntegratedConfigureMenu
                onBack={() => {
                  setConfiguring(false);
                }}
                onStart={() => {
                  setConfiguring(false);
                  onRetry();
                }}
              />
            </CredenzaContent>
          </Credenza>
          {output}
        </div>
      )}
      <div className="border-t pt-4 text-sm">
        <Button
          variant="link"
          size="inline"
          className="w-fit text-muted-foreground"
          onClick={onSkip}
        >
          {t("welcome.skip")}
        </Button>
      </div>
    </aside>
  );
}
