import { beforeAll, expect } from "bun:test";
import { FieldApi, FormApi } from "@tanstack/react-form";
import type { StandardSchemaV1 } from "effect/StandardSchema";
import { Effect, Result, Schema } from "effect";
import { changeLanguage, init } from "i18next";
import en from "../../locales/en-US/validation.json";
import de from "../../locales/de-DE/validation.json";
import fr from "../../locales/fr-FR/validation.json";
import pirate from "../../locales/en-PT/validation.json";
import {
  emailSchema,
  formNumber,
  jwtSchema,
  toFormSchema,
} from "./form-validation";
import { emailFormSchema, tokenFormSchema } from "./login-validation";
import { createInstanceNameSchema } from "./instance-name";
import { createUsernameSchema, userEmailSchema } from "./user-profile";
import { stringifyJson } from "./json";
import { effectTest, runTestPromise } from "@/tests/effect-test";

beforeAll(() =>
  runTestPromise(
    Effect.promise(() =>
      init({
        lng: "en-US",
        fallbackLng: "en-US",
        load: "currentOnly",
        resources: {
          "en-US": { validation: en },
          "de-DE": { validation: de },
          "fr-FR": { validation: fr },
          "en-PT": { validation: pirate },
        },
      }),
    ),
  ),
);

const useLanguage = (language: string) =>
  Effect.promise(() => changeLanguage(language));

/** Validates a value. The result may come synchronously or as a Promise. */
const validate = <O>(schema: StandardSchemaV1<unknown, O>, value: unknown) =>
  Effect.suspend(() => {
    const result = schema["~standard"].validate(value);
    return result instanceof Promise
      ? Effect.promise(() => result)
      : Effect.succeed(result);
  });

effectTest(
  "existing validators follow language changes and retain paths for every invalid field",
  () =>
    Effect.gen(function* () {
      const validator = toFormSchema(emailFormSchema);
      for (const [locale, messages] of [
        ["de-DE", de],
        ["fr-FR", fr],
        ["en-US", en],
      ] as const) {
        yield* useLanguage(locale);
        const result = yield* validate(validator, {
          address: "invalid",
          email: "invalid",
        });
        expect(result).toEqual({
          issues: [
            { path: ["address"], message: messages.url },
            { path: ["email"], message: messages.email },
          ],
        });
      }
    }),
);

effectTest(
  "generic type errors, missing fields, bounds, and locale fallbacks preserve their wording",
  () =>
    Effect.gen(function* () {
      yield* useLanguage("de-DE");
      const invalidFields = yield* validate(
        toFormSchema(
          Schema.Struct({ name: Schema.String, amount: formNumber }),
        ),
        { name: null, amount: Infinity },
      );
      expect(invalidFields).toEqual({
        issues: [
          { path: ["name"], message: de.string.null },
          { path: ["amount"], message: de.number.infinity },
        ],
      });
      const missing = yield* validate(
        toFormSchema(Schema.Struct({ name: Schema.String })),
        {},
      );
      expect(missing).toEqual({
        issues: [{ path: ["name"], message: de.string.undefined }],
      });
      const tooLong = yield* validate(
        toFormSchema(userEmailSchema),
        `${"a".repeat(250)}@example.com`,
      );
      expect(tooLong).toEqual({
        issues: [{ path: [], message: de.emailTooLong }],
      });
      yield* useLanguage("en-PT");
      const pirateEmail = yield* validate(toFormSchema(emailSchema), "invalid");
      expect(pirateEmail).toEqual({
        issues: [{ path: [], message: en.email }],
      });
      yield* useLanguage("missing-locale");
      const fallbackEmail = yield* validate(
        toFormSchema(emailSchema),
        "invalid",
      );
      expect(fallbackEmail).toEqual({
        issues: [{ path: [], message: en.email }],
      });
    }),
);

effectTest(
  "decoded submissions retain trimming and existing JWT header acceptance",
  () =>
    Effect.gen(function* () {
      const token = `${btoa(stringifyJson({ alg: "HS256", typ: "JWT" }))}.payload.signature`;
      const input = {
        address: " https://server.example/ ",
        token: ` ${token} `,
      };
      const decoded = yield* validate(toFormSchema(tokenFormSchema), input);
      expect(decoded).toEqual({
        value: { address: "https://server.example/", token },
      });
      for (const header of [{}, { alg: "HS256", typ: "other" }, null]) {
        const rejected = yield* validate(
          toFormSchema(jwtSchema),
          `${btoa(stringifyJson(header))}.payload.signature`,
        );
        expect(rejected.issues).toBeDefined();
      }
      const instance = createInstanceNameSchema({
        required: "required",
        max: "max",
        singleLine: "single line",
      });
      expect(Schema.decodeResult(instance)("  Farm  ")).toEqual(
        Result.succeed("Farm"),
      );
      const username = createUsernameSchema({
        min: "minimum",
        max: "maximum",
        pattern: "pattern",
      });
      const shortName = yield* validate(toFormSchema(username), "ab");
      expect(shortName.issues?.[0]?.message).toBe("minimum");
      const blankName = yield* validate(toFormSchema(instance), " \n ");
      expect(blankName.issues?.[0]?.message).toBe("required");
    }),
);

effectTest(
  "TanStack Form blocks invalid submissions and retains translated field errors",
  () =>
    Effect.gen(function* () {
      yield* useLanguage("de-DE");
      const submitted: string[] = [];
      const form = new FormApi({
        defaultValues: { email: "invalid" },
        validators: {
          onSubmit: toFormSchema(Schema.Struct({ email: emailSchema })),
        },
        onSubmit: ({ value }) => {
          submitted.push(value.email);
        },
      });
      yield* Effect.acquireRelease(
        Effect.sync(() => form.mount()),
        (unmount) => Effect.sync(unmount),
      );
      const field = new FieldApi({ form, name: "email" });
      yield* Effect.acquireRelease(
        Effect.sync(() => field.mount()),
        (unmountField) => Effect.sync(unmountField),
      );
      yield* Effect.promise(() => form.handleSubmit());
      expect(submitted).toEqual([]);
      expect(form.state.errorMap.onSubmit).toMatchObject({
        email: [{ message: de.email }],
      });
      field.handleChange("user@example.com");
      yield* Effect.promise(() => form.handleSubmit());
      expect(submitted).toEqual(["user@example.com"]);
    }),
);

effectTest(
  "server addresses must use HTTP or HTTPS without embedded credentials",
  () =>
    Effect.gen(function* () {
      yield* useLanguage("en-US");
      const validator = toFormSchema(emailFormSchema);
      for (const address of [
        "ftp://example.com",
        "https://user:pw@example.com",
      ]) {
        const rejected = yield* validate(validator, {
          address,
          email: "user@example.com",
        });
        expect(rejected).toEqual({
          issues: [{ path: ["address"], message: en.serverUrl }],
        });
      }
      const accepted = yield* validate(validator, {
        address: " https://example.com/soulfire ",
        email: "user@example.com",
      });
      expect(accepted).toEqual({
        value: {
          address: "https://example.com/soulfire",
          email: "user@example.com",
        },
      });
    }),
);
