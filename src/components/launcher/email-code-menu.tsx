import { REGEXP_ONLY_DIGITS } from "input-otp";
import {
  ArrowLeftIcon,
  LoaderCircleIcon,
  MailIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useAtomSet } from "@effect/atom-react";
import type { ConnectError } from "@connectrpc/connect";
import { Clock, Console, Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  requestEmailCode,
  verifyEmailCode,
} from "@/components/launcher/email-login.ts";
import type {
  AuthFlowData,
  LoginFunction,
} from "@/components/launcher/launcher-types.ts";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import {
  getLoginErrorMessage,
  getRejectedCodeMessage,
} from "@/lib/connection-errors.ts";
import { ExternalCallError, externalCall } from "@/lib/external-call.ts";

type Status = "idle" | "verifying" | "sending";
type CodeError =
  | { kind: "code"; reason: ReturnType<typeof getRejectedCodeMessage> }
  | { kind: "connection"; reason: ReturnType<typeof getLoginErrorMessage> };

interface EmailCodeStep {
  readonly request: Effect.Effect<
    CodeError | null,
    ConnectError | ExternalCallError
  >;
  readonly settle: (error: CodeError | null) => void;
}

/**
 * Runs one verify or resend step. A new step replaces the running one, and
 * leaving the screen interrupts it, so a late reply cannot sign the user in
 * or show an error on another screen.
 */
const makeEmailCodeAtom = () =>
  Atom.fn(
    Effect.fn("emailCodeStep")(function* ({ request, settle }: EmailCodeStep) {
      const nextError = yield* request.pipe(
        Effect.catch((error) =>
          Console.error(error).pipe(
            Effect.as<CodeError>({
              kind: "connection",
              reason: getLoginErrorMessage(
                Schema.is(ExternalCallError)(error) ? error.cause : error,
                "email",
              ),
            }),
          ),
        ),
      );
      yield* Effect.sync(() => {
        settle(nextError);
      });
    }),
  );

export function EmailCodeMenu(props: {
  authFlowData: AuthFlowData;
  onBack: () => void;
  onCodeSent: (data: AuthFlowData) => void;
  redirectWithCredentials: LoginFunction;
}) {
  const { t } = useTranslation("login");
  const { address, email, flowToken, sentAt } = props.authFlowData;
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [codeError, setCodeError] = useState<CodeError | null>(null);
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [stepAtom] = useState(makeEmailCodeAtom);
  const runStep = useAtomSet(stepAtom);

  const run = (nextStatus: Status, request: EmailCodeStep["request"]) => {
    setStatus(nextStatus);
    setCodeError(null);
    runStep({
      request,
      settle: (nextError) => {
        setStatus("idle");
        setCodeError(nextError);
        // Clear a rejected code, so the next six digits submit again.
        if (nextError !== null) setCode("");
      },
    });
  };

  const verify = (value: string) => {
    run(
      "verifying",
      Effect.gen(function* () {
        const token = yield* verifyEmailCode(address, flowToken, value);
        if (token !== null) {
          yield* externalCall(() =>
            props.redirectWithCredentials("dedicated", address, token),
          );
          return null;
        }
        const now = yield* Clock.currentTimeMillis;
        return {
          kind: "code",
          reason: getRejectedCodeMessage(sentAt, now),
        } as const;
      }),
    );
  };

  const resend = () => {
    run(
      "sending",
      Effect.gen(function* () {
        const nextFlowToken = yield* requestEmailCode(address, email);
        const now = yield* Clock.currentTimeMillis;
        yield* Effect.sync(() => {
          setCode("");
          props.onCodeSent({
            address,
            email,
            flowToken: nextFlowToken,
            sentAt: now,
          });
          toast.success(t("emailCode.resent", { email }));
        });
        return null;
      }),
    );
  };

  const busy = status !== "idle";

  return (
    <Card>
      <CardHeader>
        <CardTitle size="lg">{t("connect.dedicated.title")}</CardTitle>
        <CardDescription>
          <Trans
            t={t}
            i18nKey="emailCode.description"
            values={{ email }}
            components={{ bold: <strong className="font-bold" /> }}
          />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4">
        <InputOTP
          disabled={busy}
          autoFocus
          maxLength={6}
          pattern={REGEXP_ONLY_DIGITS}
          value={code}
          onChange={(value) => {
            setCode(value);
            if (value.length === 6) verify(value);
          }}
        >
          <InputOTPGroup>
            <InputOTPSlot index={0} />
            <InputOTPSlot index={1} />
            <InputOTPSlot index={2} />
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            <InputOTPSlot index={3} />
            <InputOTPSlot index={4} />
            <InputOTPSlot index={5} />
          </InputOTPGroup>
        </InputOTP>
        <div aria-live="polite" className="w-full">
          {status === "verifying" && (
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <LoaderCircleIcon
                aria-hidden="true"
                className="size-4 animate-spin"
              />
              {t("emailCode.checking")}
            </p>
          )}
          {codeError !== null && (
            <Alert role="alert">
              <TriangleAlertIcon />
              <AlertDescription>
                {codeError.kind === "code"
                  ? t(`emailCode.${codeError.reason}`)
                  : t(`connection.${codeError.reason}`)}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </CardContent>
      <CardFooter className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={props.onBack}>
          <ArrowLeftIcon data-icon="inline-start" />
          {t("emailCode.back")}
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          aria-busy={status === "sending"}
          onClick={() => {
            resend();
          }}
        >
          {status === "sending" ? (
            <LoaderCircleIcon
              className="animate-spin"
              data-icon="inline-start"
            />
          ) : (
            <MailIcon data-icon="inline-start" />
          )}
          <span>{t("emailCode.resend")}</span>
        </Button>
      </CardFooter>
    </Card>
  );
}
