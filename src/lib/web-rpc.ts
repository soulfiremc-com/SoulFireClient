import type { Interceptor, Transport } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Console, Effect, Result, Schema } from "effect";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { type ExternalCallError, externalCall } from "@/lib/external-call.ts";
import i18n from "@/lib/i18n.ts";
import { analyticsConsent, isPostHogConfigured } from "@/lib/posthog.ts";
import { resetQuerySession } from "@/lib/query-session.ts";
import { SF_SERVER_TYPES, type SFServerType } from "@/lib/types.ts";
import { isDemo } from "@/lib/utils.tsx";
import { isOneOf } from "@/lib/is-one-of";
import { clearCommandHistory } from "@/lib/command-history.ts";

const LOCAL_STORAGE_SERVER_TYPE_KEY = "server-type";
const LOCAL_STORAGE_SERVER_ADDRESS_KEY = "server-address";
const LOCAL_STORAGE_SERVER_TOKEN_KEY = "server-token";
const LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY =
  "server-impersonation-token";
// Tokens that older clients wrote, including the token login form draft.
// Sign-in and sign-out remove them, so an upgraded install does not keep
// credentials that nothing reads any more.
const LEGACY_TOKEN_KEYS = [
  "form-server-token",
  "server-webdav-token",
  "form-mobile-integrated-server-token",
];

function removeLegacyTokens() {
  for (const key of LEGACY_TOKEN_KEYS) localStorage.removeItem(key);
}

const AUTHENTICATION_KEYS = [
  LOCAL_STORAGE_SERVER_TYPE_KEY,
  LOCAL_STORAGE_SERVER_ADDRESS_KEY,
  LOCAL_STORAGE_SERVER_TOKEN_KEY,
  LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY,
];

let sessionTransport:
  | { address: string; token: string; transport: Transport }
  | undefined;

function updateAuthentication(update: () => void) {
  const previous = AUTHENTICATION_KEYS.map((key) => localStorage.getItem(key));
  update();
  if (
    AUTHENTICATION_KEYS.some(
      (key, index) => localStorage.getItem(key) !== previous[index],
    )
  ) {
    sessionTransport = undefined;
    resetQuerySession();
  }
}

function sessionIsAuthenticated() {
  if (isDemo()) return true;

  return (
    localStorage.getItem(LOCAL_STORAGE_SERVER_TYPE_KEY) !== null &&
    localStorage.getItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY) !== null &&
    localStorage.getItem(LOCAL_STORAGE_SERVER_TOKEN_KEY) !== null
  );
}

export const setAuthentication = (
  type: SFServerType,
  address: string,
  token: string,
) => {
  updateAuthentication(() => {
    localStorage.setItem(LOCAL_STORAGE_SERVER_TYPE_KEY, type);
    localStorage.setItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY, address);
    localStorage.setItem(LOCAL_STORAGE_SERVER_TOKEN_KEY, token);
  });
  removeLegacyTokens();
};

export const getServerType = () =>
  Result.getOrElse(
    readSession(() => {
      const serverType = localStorage.getItem(LOCAL_STORAGE_SERVER_TYPE_KEY);
      return isOneOf(serverType, SF_SERVER_TYPES) ? serverType : null;
    }),
    () => null,
  );

export const getServerAddress = () =>
  localStorage.getItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY);

export const logOut = () => {
  if (isPostHogConfigured && isAuthenticated()) {
    analyticsConsent.resetIdentity();
  }
  updateAuthentication(() => {
    localStorage.removeItem(LOCAL_STORAGE_SERVER_TYPE_KEY);
    localStorage.removeItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY);
    localStorage.removeItem(LOCAL_STORAGE_SERVER_TOKEN_KEY);
    localStorage.removeItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY);
  });
  // Signing out must not leave a token or the typed commands, which can hold
  // secrets, for the next person to reuse.
  removeLegacyTokens();
  clearCommandHistory();
};

/**
 * Stops the local server, then signs out. Sign-out happens even when the
 * server does not stop, so a failed stop cannot keep the user signed in.
 * Returns the stop error so the caller can tell the user.
 */
const stopLocalServer = Effect.suspend(() =>
  isDesktopApp()
    ? externalCall(() => desktop.integratedServer.kill())
    : Effect.void,
);

export const disconnectSession = Effect.fn("disconnectSession")(function* (
  stopServer: Effect.Effect<unknown, ExternalCallError> = stopLocalServer,
) {
  const stopError = yield* stopServer.pipe(
    Effect.as(null),
    Effect.catch((error) => Console.error(error).pipe(Effect.as(error))),
    Effect.ensuring(Effect.sync(logOut)),
  );
  return { stopError };
});

export const startImpersonation = (token: string) => {
  if (isPostHogConfigured) {
    analyticsConsent.resetIdentity();
  }
  updateAuthentication(() => {
    localStorage.setItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY, token);
  });
};

export const stopImpersonation = () => {
  if (isPostHogConfigured) {
    analyticsConsent.resetIdentity();
  }
  updateAuthentication(() => {
    localStorage.removeItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY);
  });
};

export const isImpersonating = () =>
  localStorage.getItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY) !== null;

/**
 * Returns the transport for the signed-in session. Polling queries call this
 * on every fetch, so the transport is reused until the address or the token
 * changes.
 */
function sessionConnection(): Transport | null | undefined {
  if (isDemo()) {
    return null;
  }

  const address = localStorage.getItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY);
  const sessionToken = localStorage.getItem(LOCAL_STORAGE_SERVER_TOKEN_KEY);

  if (!address || !sessionToken) {
    return undefined;
  }

  const token =
    localStorage.getItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY) ??
    sessionToken;
  if (
    sessionTransport?.address === address &&
    sessionTransport.token === token
  ) {
    return sessionTransport.transport;
  }

  const authInterceptor: Interceptor = (next) => (request) => {
    request.header.set("Authorization", `Bearer ${token}`);
    return next(request);
  };

  const transport = createGrpcWebTransport({
    baseUrl: address,
    interceptors: [authInterceptor],
  });
  sessionTransport = { address, token, transport };
  return transport;
}

export class ServerTransportError extends TaggedFailure<
  ServerTransportError,
  { readonly brand: unique symbol }
>()("ServerTransportError", {
  message: Schema.String,
}) {}

function readSession<A>(read: () => A) {
  return Result.try({
    try: read,
    catch: (cause) =>
      ServerTransportError.make({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });
}

export const readAuthentication = () => readSession(sessionIsAuthenticated);

// Synchronous UI snapshots must never grant access if storage is unavailable.
export const isAuthenticated = () =>
  Result.getOrElse(readAuthentication(), () => false);

export function readPacedPresentation() {
  return readSession(
    () => localStorage.getItem("soulfire.pov.presentation") === "paced",
  );
}

// Demo sessions use null. Missing credentials must never select demo data.
export function readTransport(): Result.Result<
  Transport | null,
  ServerTransportError
> {
  const result = readSession(sessionConnection);
  if (Result.isFailure(result)) return Result.fail(result.failure);
  return result.success === undefined
    ? Result.fail(
        ServerTransportError.make({
          message: i18n.t("common:error.noAddressOrToken"),
        }),
      )
    : Result.succeed(result.success);
}

export const currentTransport = Effect.suspend(() =>
  Effect.fromResult(readTransport()),
);

/**
 * Sends a request through the transport of the signed-in session. Demo mode
 * has no server, so it returns the demo value instead.
 */
export function fromSignedInServer<A, E>(
  request: (transport: Transport) => Effect.Effect<A, E>,
  demo: () => A,
): Effect.Effect<A, E | ServerTransportError> {
  return currentTransport.pipe(
    Effect.flatMap((transport) =>
      transport === null ? Effect.sync(demo) : request(transport),
    ),
  );
}

export const createAddressOnlyTransport = (address: string): Transport =>
  createGrpcWebTransport({
    baseUrl: address,
  });

export function povInputUrl() {
  const address = localStorage.getItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY);
  if (!address) {
    return Result.fail(new Error("POV requires a server address."));
  }
  return Result.try({
    try: () => {
      const url = new URL(`${address.replace(/\/$/u, "")}/pov/input`);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return url.toString();
    },
    catch: (cause) =>
      cause instanceof Error ? cause : new Error(String(cause)),
  });
}

export function getCastSource(instanceId: string) {
  if (isDemo()) return null;
  const address = localStorage.getItem(LOCAL_STORAGE_SERVER_ADDRESS_KEY);
  const token =
    localStorage.getItem(LOCAL_STORAGE_SERVER_IMPERSONATION_TOKEN_KEY) ??
    localStorage.getItem(LOCAL_STORAGE_SERVER_TOKEN_KEY);
  return address && token ? { address, token, instanceId } : null;
}
