import { useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslation } from "react-i18next";
import { useAmountFormat } from "@/components/providers/flows/flow-helpers.tsx";
import { Notice } from "@/components/providers/provider-ui.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { ravealtsStockAtom } from "@/lib/provider-catalog-atoms.ts";

const skeletonSlots = ["first", "second"];

/** Live Ravealts stock. Purchases happen on ravealts.com. */
export function RavealtsStock() {
  const { t } = useTranslation("instance");
  const format = useAmountFormat();
  const result = useAtomValue(ravealtsStockAtom);
  const products = result.pipe(AsyncResult.value, Option.getOrNull);
  return (
    <section
      aria-label={t("providers.liveCatalog")}
      className="flex flex-col gap-2"
    >
      <h4 className="text-xs font-medium text-foreground/70">
        {t("providers.liveCatalog")}
      </h4>
      {AsyncResult.isFailure(result) && (
        <Notice tone="error">{t("providers.errors.network")}</Notice>
      )}
      {!products && !AsyncResult.isFailure(result) && (
        <div className="flex flex-col gap-2">
          {skeletonSlots.map((slot) => (
            <Skeleton key={slot} className="h-10 w-full" />
          ))}
        </div>
      )}
      {products?.length === 0 && <Notice>{t("providers.noProducts")}</Notice>}
      {products?.map((entry) => (
        <div
          key={entry.id}
          className="flex flex-col gap-1 rounded-lg border border-border bg-card p-2.5 text-sm"
        >
          <span className="min-w-0 truncate font-medium">{entry.name}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{entry.category}</Badge>
            <Badge variant={entry.stockCount ? "secondary" : "outline"}>
              {entry.stockCount
                ? t("providers.inStock", { count: entry.stockCount })
                : t(
                    entry.restockSoon
                      ? "providers.ravealts.restockSoon"
                      : "providers.outOfStock",
                  )}
            </Badge>
            <span className="text-xs text-foreground/70 tabular-nums">
              {t("providers.ravealts.price", { price: format(entry.price) })}
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}
