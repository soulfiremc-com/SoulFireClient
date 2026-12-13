import { useTranslation } from "react-i18next";
import { toIntlLocale } from "@/lib/intl-locale.ts";
import { ProviderApiError } from "@/lib/provider-request.ts";

import { Schema } from "effect";
/** Network and malformed responses can follow an accepted purchase. */
/**
 * Whether a failed purchase may still have created an order. Checks before
 * the purchase request send nothing, so their failures are never uncertain.
 * Unknown errors stay uncertain, because they can come from anywhere.
 */
export function isUncertainPurchase(cause: unknown): boolean {
  return Schema.is(ProviderApiError)(cause) ? cause.sent === true : true;
}

export function useAmountFormat() {
  const { i18n } = useTranslation();
  return (value: number) =>
    value.toLocaleString(toIntlLocale(i18n.language), {
      maximumFractionDigits: 8,
    });
}

export function subtractAmount(balance: number, total: number): number {
  return Number((balance - total).toFixed(8));
}
