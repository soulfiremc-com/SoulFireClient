import { Schema } from "effect";
import { SAVED_API_KEY_NAMES } from "../../src/lib/saved-api-key-names";
import { runMainProcessEffect } from "../native/integrated-server-process";
import type { SecretStore } from "../native/secret-store";
import type { HandleIpc } from "./handle";

const SecretName = Schema.Literals(SAVED_API_KEY_NAMES);
const SecretNameArgs = Schema.Tuple([SecretName]);
const SetSecretArgs = Schema.Tuple([
  SecretName,
  Schema.String.check(Schema.isMaxLength(8192)),
]);

/** Encrypted storage for the provider API keys the renderer saves. */
export function registerSecretsIpc(
  handleIpc: HandleIpc,
  store: SecretStore,
): void {
  handleIpc("secrets:get", SecretNameArgs, (_window, name) =>
    runMainProcessEffect(store.get(name)),
  );
  handleIpc("secrets:set", SetSecretArgs, (_window, name, value) =>
    runMainProcessEffect(store.set(name, value)),
  );
  handleIpc("secrets:delete", SecretNameArgs, (_window, name) => {
    store.delete(name);
  });
}
