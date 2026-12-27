import { BOT_DISPLAY_STATES, type BotDisplayState } from "./bot-fleet";
import { Schema, Result } from "effect";
import {
  createParser,
  createStandardSchemaV1,
  parseAsArrayOf,
  parseAsInteger,
  parseAsString,
  parseAsStringLiteral,
} from "nuqs/server";

import { dataTableConfig } from "@/config/data-table";
import {
  AUDIT_LOG_TYPES,
  formatLocalDay,
  parseLocalDay,
} from "@/lib/audit-log";
import { stringifyJson } from "@/lib/json.ts";

import type { ExtendedColumnSort } from "@/types/data-table";

const sortingItemSchema = Schema.Struct({
  id: Schema.String,
  desc: Schema.Boolean,
});
const decodeSortingState = Schema.decodeUnknownResult(
  Schema.fromJsonString(sortingItemSchema.pipe(Schema.Array, Schema.mutable)),
  { errors: "all" },
);

export const getSortingStateParser = <TData>(
  columnIds?: string[] | Set<string>,
) => {
  const validKeys = columnIds
    ? columnIds instanceof Set
      ? columnIds
      : new Set(columnIds)
    : null;

  return createParser({
    parse: (value) => {
      const result = decodeSortingState(value);

      if (!Result.isSuccess(result)) return null;

      if (validKeys && result.success.some((item) => !validKeys.has(item.id))) {
        return null;
      }

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the schema above validates ids against the column ids of TData
      return result.success as ExtendedColumnSort<TData>[];
    },
    serialize: (value) => stringifyJson(value),
    eq: (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.id === b[index]?.id && item.desc === b[index].desc,
      ),
  });
};

/**
 * Search params definition for data table routes.
 * Used with TanStack Router's validateSearch for type-safe URL state.
 */
export const dataTableSearchParams = {
  page: parseAsInteger,
  perPage: parseAsInteger,
  sort: parseAsString,
  filters: parseAsString,
  joinOperator: parseAsStringLiteral(dataTableConfig.joinOperators),
};

/**
 * Standard Schema validator for data table search params.
 * Use this with TanStack Router's validateSearch option.
 *
 * @example
 * export const Route = createFileRoute('/my-route')({
 *   validateSearch: dataTableValidateSearch,
 *   component: MyComponent,
 * })
 */
export const dataTableValidateSearch = createStandardSchemaV1(
  dataTableSearchParams,
  {
    partialOutput: true,
  },
);

/** One part of an exact setting link. Matches parseSettingFocusSearch limits. */
const settingFocusPart = createParser({
  parse: (value) => (value.length > 0 && value.length <= 256 ? value : null),
  serialize: (value: string) => value,
});

/**
 * Table routes that the first-bot guide links to. "guide" offers a way back to
 * the guide, "providers" opens the provider dialog, and "connection" returns to the project. The focus params
 * open one field in the page's settings section without changing table state.
 */
export const guidedTableValidateSearch = createStandardSchemaV1(
  {
    ...dataTableSearchParams,
    guide: parseAsStringLiteral(["setup", "providers", "connection"]),
    focusNamespace: settingFocusPart,
    focusKey: settingFocusPart,
  },
  { partialOutput: true },
);

/**
 * Search params definition for simple search input routes.
 */
export const simpleSearchParams = {
  search: parseAsString,
};

const botFilters = {
  ...simpleSearchParams,
  status: parseAsStringLiteral(BOT_DISPLAY_STATES),
};

/** Restore the same filtered list when the detail page returns. */
export function botListFilters(
  search: string,
  status: BotDisplayState | null | undefined,
) {
  return { ...(search && { search }), ...(status && { status }) };
}

export const botDetailValidateSearch = createStandardSchemaV1(botFilters, {
  partialOutput: true,
});

export const botListValidateSearch = createStandardSchemaV1(
  {
    ...botFilters,
    bot: parseAsString,
  },
  { partialOutput: true },
);

/** A calendar day in the URL as YYYY-MM-DD, read in local time. */
const parseAsLocalDay = createParser({
  parse: parseLocalDay,
  serialize: formatLocalDay,
  eq: (a, b) => a.getTime() === b.getTime(),
});

/** Typed parsers for the audit log filters. The page reads them with nuqs. */
export const auditLogFilterParsers = {
  type: parseAsArrayOf(parseAsStringLiteral(AUDIT_LOG_TYPES)).withDefault([]),
  from: parseAsLocalDay,
  to: parseAsLocalDay,
};

/**
 * Search params of the audit log: filters and the selected entry. The router
 * validates raw strings, because the standard schema serializes its input
 * before it parses it. The page parses the typed values with
 * auditLogFilterParsers.
 */
export const auditLogValidateSearch = createStandardSchemaV1(
  {
    user: parseAsString,
    type: parseAsString,
    from: parseAsString,
    to: parseAsString,
    entry: parseAsString,
  },
  { partialOutput: true },
);
