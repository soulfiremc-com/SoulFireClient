import { runAppPromise } from "@/lib/runtime";
import { Effect, Option, Schema, SchemaIssue } from "effect";
import { t } from "i18next";
import type { StandardSchemaV1 } from "effect/StandardSchema";

// The validation catalogs preserve the former locale wording. See public/licenses/zod-validation-messages.txt.
function message(key: string) {
  return t(`validation:${key}`);
}

function inputKind(input: unknown) {
  if (input === null) return "null";
  if (Array.isArray(input)) return "array";
  if (typeof input === "number" && Number.isNaN(input)) return "nan";
  if (typeof input === "number" && !Number.isFinite(input)) return "infinity";
  return typeof input;
}

const leafHook: SchemaIssue.LeafHook = (issue) => {
  if (issue._tag === "MissingKey" && !issue.annotations?.messageMissingKey) {
    return message("string.undefined");
  }
  if (issue._tag === "InvalidType" && !issue.ast.annotations?.["message"]) {
    const expected =
      issue.ast._tag === "String"
        ? "string"
        : issue.ast._tag === "Number"
          ? "number"
          : issue.ast._tag === "Objects"
            ? "object"
            : undefined;
    if (expected) return message(`${expected}.${inputKind(issue.input)}`);
  }
  return SchemaIssue.defaultLeafHook(issue);
};

// Schema.Finite rejects NaN and infinite numbers with an English message.
const checkHook: SchemaIssue.CheckHook = (issue) =>
  issue.filter.annotations?.representation?.id === "effect/schema/isFinite"
    ? message(`number.${inputKind(issue.input)}`)
    : SchemaIssue.defaultCheckHook(issue);

/** Format native Schema issues for forms using the current application language. */
export function toFormSchema<S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
) {
  const standard = Schema.toStandardSchemaV1(schema, {
    leafHook,
    checkHook,
    parseOptions: { reportInput: true },
  });
  const validate = standard["~standard"].validate;
  const localize = (
    result: StandardSchemaV1.Result<S["Type"]>,
  ): StandardSchemaV1.Result<S["Type"]> => {
    if (!result.issues) return result;
    return {
      issues: result.issues.map((issue) => ({
        ...issue,
        message: issue.message.startsWith("validation:")
          ? message(issue.message.slice(11))
          : issue.message,
      })),
    };
  };
  return Object.assign(standard, {
    "~standard": {
      ...standard["~standard"],
      validate: (value: unknown) => {
        const result = validate(value);
        return result instanceof Promise
          ? runAppPromise(
              Effect.promise(() => result).pipe(Effect.map(localize)),
            )
          : localize(result);
      },
    },
  });
}

export const formNumber = Schema.Finite.annotateKey({
  messageMissingKey: "validation:number.undefined",
});

export const emailSchema = Schema.String.check(
  Schema.isPattern(
    /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u,
    { message: "validation:email" },
  ),
);

export const urlSchema = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value) || message("url")),
);

const decodeJwtHeader = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      typ: Schema.optionalKey(Schema.Literal("JWT")),
      alg: Schema.Unknown,
    }),
  ),
);

export const jwtSchema = Schema.String.check(
  Schema.makeFilter((value) =>
    Option.getOrElse(
      Option.liftThrowable(() => {
        const parts = value.split(".");
        if (parts.length !== 3 || !parts[0]) return message("jwt");
        const header = decodeJwtHeader(atob(parts[0]));
        return (Option.isSome(header) && !!header.value.alg) || message("jwt");
      })(),
      () => message("jwt"),
    ),
  ),
);
