import { runTestPromise } from "@/tests/run-test-promise";
import { expect, mock, spyOn } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Exit, Layer } from "effect";
import { type AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { UserRole } from "@/generated/soulfire/common_pb";
import {
  UserDeleteResponseSchema,
  UserListResponse_UserSchema,
  UserService,
} from "@/generated/soulfire/user_pb";
import { effectTest } from "@/tests/effect-test";

// i18n.ts and posthog.ts need Vite build-time globals. This matches the mocks
// in web-rpc.test.ts, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { appRuntime, ServerTransport } = await import("@/lib/atom-runtime.ts");
const { manageUserAtom, userBatchAtom } =
  await import("./user-action-atoms.ts");

function makeRegistry(transport: Transport) {
  return AtomRegistry.make({
    initialValues: [
      [
        appRuntime.layer,
        Layer.succeed(ServerTransport, { current: Effect.succeed(transport) }),
      ],
    ],
  });
}

const settled = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) =>
  Effect.exit(
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
  );

const lastToast = () => toast.getToasts().at(-1);

effectTest(
  "a partly failed batch keeps the failed users and shows a warning",
  () =>
    Effect.gen(function* () {
      const logged = spyOn(console, "error").mockReturnValue(undefined);
      const transport = createRouterTransport((router) => {
        router.service(UserService, {
          deleteUser: (request) => {
            if (request.id === "rejected")
              return runTestPromise(
                Effect.fail(new ConnectError("denied", Code.PermissionDenied)),
              );
            return create(UserDeleteResponseSchema);
          },
        });
      });
      const registry = makeRegistry(transport);
      const queryClient = new QueryClient();
      let refreshed = 0;
      queryClient.invalidateQueries = () => {
        refreshed += 1;
        return Promise.resolve();
      };
      const users = ["removed", "rejected"].map((id) =>
        create(UserListResponse_UserSchema, { id }),
      );
      const atom = userBatchAtom("remove");
      registry.mount(atom);
      registry.set(atom, { queryClient, usersQueryKey: ["users"], users });

      const exit = yield* settled(registry, atom);

      expect(exit).toEqual(Exit.succeed(new Set(["removed"])));
      expect(refreshed).toBe(1);
      const shown = lastToast();
      expect(shown && "type" in shown ? shown.type : undefined).toBe("warning");
      expect(shown && "title" in shown ? shown.title : undefined).toBe(
        "admin:users.removeToast.partial",
      );
      expect(logged).toHaveBeenCalledTimes(1);
      logged.mockRestore();
    }),
);

effectTest(
  "a username conflict keeps the user dialog open with the conflict toast",
  () =>
    Effect.gen(function* () {
      const logged = spyOn(console, "error").mockReturnValue(undefined);
      const transport = createRouterTransport((router) => {
        router.service(UserService, {
          createUser: () =>
            runTestPromise(
              Effect.fail(new ConnectError("taken", Code.AlreadyExists)),
            ),
        });
      });
      const registry = makeRegistry(transport);
      let saved = false;
      const atom = manageUserAtom({ mode: "add" });
      registry.mount(atom);
      registry.set(atom, {
        queryClient: new QueryClient(),
        usersQueryKey: ["users"],
        values: {
          username: "taken",
          email: "taken@example.com",
          role: UserRole.USER,
        },
        onSaved: () => {
          saved = true;
        },
      });

      const exit = yield* settled(registry, atom);

      expect(Exit.isFailure(exit)).toBe(true);
      expect(saved).toBe(false);
      const shown = lastToast();
      expect(shown && "title" in shown ? shown.title : undefined).toBe(
        "admin:users.profileConflict",
      );
      // A conflict is an expected answer, so it is not logged as an error.
      expect(logged).not.toHaveBeenCalled();
      logged.mockRestore();
    }),
);
