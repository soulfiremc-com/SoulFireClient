import { createRpcClient } from "@/lib/rpc";
import { Effect } from "effect";
import { LoginService } from "@/generated/soulfire/login_pb";
import { createAddressOnlyTransport } from "@/lib/web-rpc.ts";

function loginClient(address: string) {
  return createRpcClient(LoginService, createAddressOnlyTransport(address));
}

/** Asks the server to email a sign-in code and returns the flow token. */
export const requestEmailCode = Effect.fn("requestEmailCode")(function* (
  address: string,
  email: string,
) {
  const response = yield* loginClient(address).login(
    { email },
    { timeoutMs: 15_000 },
  );
  return response.authFlowToken;
});

/** Returns the API token, or null when the server rejected the code. */
export const verifyEmailCode = Effect.fn("verifyEmailCode")(function* (
  address: string,
  flowToken: string,
  code: string,
) {
  const response = yield* loginClient(address).emailCode(
    { code, authFlowToken: flowToken },
    { timeoutMs: 15_000 },
  );
  return response.next.case === "success" ? response.next.value.token : null;
});
