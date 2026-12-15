import {
  ArrowLeftIcon,
  ArrowRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  HistoryIcon,
  KeyRoundIcon,
  PackageIcon,
  RefreshCwIcon,
  ShoppingCartIcon,
  WalletIcon,
} from "lucide-react";
import { useAtom } from "@effect/atom-react";
import { Effect, Result, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/external-link.tsx";
import type { AccountImport } from "@/components/providers/flows/fernan-flow.tsx";
import { UncertainNotice } from "@/components/providers/flows/fernan-flow.tsx";
import {
  isUncertainPurchase,
  subtractAmount,
  useAmountFormat,
} from "@/components/providers/flows/flow-helpers.tsx";
import {
  BusyIcon,
  ChoiceCard,
  FlowAside,
  Notice,
  ProviderFrame,
  type ProviderFlowProps,
  SecretField,
  ShopLink,
  StatTile,
  Stepper,
  SummaryRows,
} from "@/components/providers/provider-ui.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { RadioGroup } from "@/components/ui/radio-group.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";
import { useProviderTask } from "@/hooks/use-provider-task.ts";
import { useSavedApiKey } from "@/hooks/use-saved-api-key.ts";
import { isOneOf } from "@/lib/is-one-of.ts";
import {
  downloadNicealtsCookies,
  fetchNicealtsAccount,
  guessNicealtsFormat,
  NICEALTS_API_KEY_DOCS_URL,
  NICEALTS_IMPORT_FORMATS,
  NICEALTS_PURCHASE_COOLDOWN_MS,
  NicealtsApiError,
  nicealtsAccounts,
  nicealtsProduct,
  purchaseNicealtsAccount,
  type NicealtsPurchase,
} from "@/lib/nicealts.ts";
import { nicealtsCatalogAtom } from "@/lib/provider-catalog-atoms.ts";
import { ProviderApiError } from "@/lib/provider-request.ts";

type Stage = "connect" | "choose" | "review" | "import";
const STAGES = ["connect", "choose", "review", "import"] as const;
const skeletonSlots = ["first", "second", "third"];
const API_ERRORS: Partial<Record<number, string>> = {
  402: "balance",
  403: "forbidden",
  404: "outOfStock",
};

// Refunded purchases no longer work. Cookie purchases download as a zip file.
function importable(entry: NicealtsPurchase) {
  const product = nicealtsProduct(entry.productId);
  return (
    !entry.refunded &&
    product !== undefined &&
    (product.cookie || entry.items.length > 0)
  );
}

/** Delivered accounts, from a purchase or from the purchase history. */
interface Delivery {
  id: string;
  productId: string;
  // Cookie orders fill items with the downloaded cookie files.
  cookie: boolean;
  items: readonly string[];
}

export function NicealtsFlow({
  provider,
  canWrite,
  onBack,
  onBusyChange,
  onClose,
  onImport,
}: ProviderFlowProps<AccountImport>) {
  const { t } = useTranslation("instance");
  const format = useAmountFormat();
  const { busy, error, setError, run } = useProviderTask({
    onBusyChange,
    describeError: (cause) => {
      if (Schema.is(NicealtsApiError)(cause)) {
        if (cause.status === 429)
          return t("providers.nicealts.errors.rateLimited", {
            count: cause.retryAfterSeconds ?? 60,
          });
        const key = API_ERRORS[cause.status];
        return key
          ? t(`providers.nicealts.errors.${key}`)
          : t("providers.errors.rejected");
      }
      return Schema.is(ProviderApiError)(cause)
        ? t(`providers.errors.${cause.reason}`)
        : t("providers.errors.network");
    },
  });
  const [stage, setStage] = useState<Stage>("connect");
  const [mode, setMode] = useState("buy");
  const [key, setKey] = useState("");
  // A key typed before the saved one loads wins.
  const savedKey = useSavedApiKey("nicealts", (saved) => {
    setKey((current) => current || saved);
  });
  const [catalogResult, setOffers] = useAtom(nicealtsCatalogAtom);
  const offers = catalogResult.pipe(AsyncResult.value, Option.getOrNull);
  const catalogFailed = AsyncResult.isFailure(catalogResult);
  const [balance, setBalance] = useState<number | null>(null);
  const [history, setHistory] = useState<NicealtsPurchase[]>([]);
  const [selected, setSelected] = useState("");
  const [historyId, setHistoryId] = useState("");
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [importFormat, setImportFormat] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [justBought, setJustBought] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);
  const endCooldownLater = useDelayedCall();

  const offer = offers?.find((entry) => entry.product.id === selected);
  const price = offer?.price ?? null;
  const insufficient = price !== null && balance !== null && balance < price;
  const productName = (productId: string) =>
    nicealtsProduct(productId)
      ? t(`providers.nicealts.products.${productId}`)
      : productId;
  const credits = (value: number) =>
    t("providers.nicealts.credits", { balance: format(value) });

  const go = (next: Stage) => {
    setError(null);
    setStage(next);
  };
  const connect = () => {
    run(
      Effect.gen(function* () {
        const account = yield* fetchNicealtsAccount(key);
        yield* savedKey.save(key);
        setBalance(account.balance);
        setHistory(account.history);
        setOffers(account.offers);
        // The refreshed order history now shows whether an uncertain purchase
        // went through, so the next order is safe to review.
        setUncertain(false);
        setStage("choose");
      }),
    );
  };
  const showDelivery = (next: Delivery) => {
    setDelivery(next);
    setImportFormat(
      next.cookie ? "cookies" : (guessNicealtsFormat(next.items) ?? ""),
    );
    setStage("import");
  };
  const downloadCookies = (next: Delivery) =>
    downloadNicealtsCookies(key, next.id).pipe(
      Effect.tap((items) =>
        Effect.sync(() => {
          showDelivery({ ...next, items });
        }),
      ),
    );

  const steps = STAGES.map((id) => ({
    id,
    label: t(`providers.steps.${id}`),
  }));
  const back =
    stage === "connect"
      ? onBack
      : () => {
          go(stage === "choose" ? "connect" : "choose");
        };
  const historyEntry = history.find((entry) => entry.id === historyId);

  return (
    <ProviderFrame
      providerId={provider.id}
      title={provider.name}
      description={t("providers.nicealts.description")}
      stepper={<Stepper steps={steps} current={stage} />}
      stageKey={stage}
      heading={t(`providers.nicealts.stage.${stage}`)}
      subheading={
        stage === "import" && delivery?.cookie
          ? t("providers.nicealts.stageHelp.importCookies")
          : t(`providers.nicealts.stageHelp.${stage}`)
      }
      aside={
        <FlowAside provider={provider} savesKey>
          {balance !== null && (
            <StatTile
              icon={<WalletIcon />}
              label={t("providers.balance")}
              value={credits(balance)}
              tone={insufficient ? "warning" : "default"}
            />
          )}
        </FlowAside>
      }
      footer={
        <>
          {back ? (
            <Button variant="outline" disabled={busy} onClick={back}>
              <ArrowLeftIcon data-icon="inline-start" />
              {t(
                stage === "connect"
                  ? "providers.allProvidersBack"
                  : "providers.back",
              )}
            </Button>
          ) : (
            <span />
          )}
          {stage === "connect" && (
            <Button disabled={busy || !key.trim()} onClick={connect}>
              <BusyIcon
                busy={busy}
                icon={<KeyRoundIcon data-icon="inline-start" />}
              />
              {t("providers.connect")}
            </Button>
          )}
          {stage === "choose" && mode === "buy" && (
            <Button
              disabled={
                busy ||
                !offer ||
                offer.stock < 1 ||
                insufficient ||
                uncertain ||
                coolingDown
              }
              onClick={() => {
                go("review");
              }}
            >
              {t("providers.reviewOrder")}
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
          )}
          {stage === "choose" && mode === "recover" && (
            <Button
              disabled={busy || !historyEntry || !importable(historyEntry)}
              onClick={() => {
                if (!historyEntry) return;
                setJustBought(false);
                const next = {
                  id: historyEntry.id,
                  productId: historyEntry.productId,
                  cookie:
                    nicealtsProduct(historyEntry.productId)?.cookie ?? false,
                  items: historyEntry.items,
                };
                if (next.cookie) run(downloadCookies(next));
                else showDelivery(next);
              }}
            >
              <HistoryIcon data-icon="inline-start" />
              {t("providers.loadOrder")}
            </Button>
          )}
          {stage === "review" && offer && (
            <Button
              disabled={
                busy || !canWrite || insufficient || uncertain || coolingDown
              }
              onClick={() => {
                run(
                  Effect.gen(function* () {
                    const result = yield* purchaseNicealtsAccount(
                      key,
                      offer.product.id,
                      offer.price,
                    ).pipe(
                      Effect.tapError((error_) =>
                        Effect.sync(() => {
                          // Documented Nicealts errors mean nothing was bought.
                          if (
                            isUncertainPurchase(error_) &&
                            !Schema.is(NicealtsApiError)(error_)
                          )
                            setUncertain(true);
                        }),
                      ),
                    );
                    // Nicealts allows one purchase a minute.
                    setCoolingDown(true);
                    endCooldownLater({
                      delay: NICEALTS_PURCHASE_COOLDOWN_MS,
                      run: () => {
                        setCoolingDown(false);
                      },
                    });
                    setBalance(subtractAmount(balance ?? 0, offer.price));
                    setJustBought(true);
                    const next = {
                      id: result.orderId,
                      productId: offer.product.id,
                      cookie: offer.product.cookie,
                      items: offer.product.cookie ? [] : result.items,
                    };
                    showDelivery(next);
                    // A failed download keeps the order, so it can be retried.
                    if (next.cookie) yield* downloadCookies(next);
                  }),
                );
              }}
            >
              <BusyIcon
                busy={busy}
                icon={<ShoppingCartIcon data-icon="inline-start" />}
              />
              {t("providers.nicealts.purchase", {
                total: format(offer.price),
              })}
            </Button>
          )}
          {stage === "import" &&
            delivery?.cookie &&
            delivery.items.length === 0 && (
              <Button
                disabled={busy}
                onClick={() => {
                  run(downloadCookies(delivery));
                }}
              >
                <BusyIcon
                  busy={busy}
                  icon={<DownloadIcon data-icon="inline-start" />}
                />
                {t("providers.nicealts.downloadCookies")}
              </Button>
            )}
          {stage === "import" && delivery && delivery.items.length > 0 && (
            <Button
              disabled={busy || !canWrite || !importFormat}
              onClick={() => {
                if (!isOneOf(importFormat, NICEALTS_IMPORT_FORMATS)) return;
                const parsed = nicealtsAccounts(delivery.items, importFormat);
                if (Result.isFailure(parsed)) {
                  setError(t("providers.errors.response"));
                  return;
                }
                const { payload, credentialType } = parsed.success;
                onImport(payload, credentialType);
                onClose();
              }}
            >
              <DownloadIcon data-icon="inline-start" />
              {t("providers.importAccounts", {
                count: delivery.items.length,
              })}
            </Button>
          )}
        </>
      }
    >
      {!canWrite && <Notice>{t("providers.demo")}</Notice>}
      {stage === "connect" && (
        <>
          <SecretField
            autoFocus
            label={t("providers.fields.apiKey")}
            value={key}
            disabled={busy}
            description={t("providers.nicealts.keyHelp")}
            onChange={(value) => {
              setKey(value);
              setBalance(null);
              setHistory([]);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<ExternalLink href={NICEALTS_API_KEY_DOCS_URL} />}
            >
              <ExternalLinkIcon data-icon="inline-start" />
              {t("providers.nicealts.findKey")}
            </Button>
            {savedKey.saved && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  savedKey.forget();
                  setKey("");
                }}
              >
                {t("providers.forgetKey")}
              </Button>
            )}
          </div>
          <section
            aria-label={t("providers.liveCatalog")}
            className="flex flex-col gap-2"
          >
            <h4 className="text-xs font-medium text-foreground/70">
              {t("providers.liveCatalog")}
            </h4>
            {catalogFailed && (
              <Notice tone="error">{t("providers.errors.network")}</Notice>
            )}
            {!offers && !catalogFailed && (
              <div className="flex flex-col gap-2">
                {skeletonSlots.map((slot) => (
                  <Skeleton key={slot} className="h-10 w-full" />
                ))}
              </div>
            )}
            {offers?.map((entry) => (
              <div
                key={entry.product.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-2.5 text-sm"
              >
                <span className="min-w-0 truncate">
                  {productName(entry.product.id)}
                </span>
                <span className="shrink-0 text-xs text-foreground/70 tabular-nums">
                  {t("providers.nicealts.priceStock", {
                    price: format(entry.price),
                    stock: format(entry.stock),
                  })}
                </span>
              </div>
            ))}
          </section>
        </>
      )}
      {stage === "choose" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              variant="outline"
              size="sm"
              aria-label={t("providers.action")}
              aria-orientation={undefined}
              disabled={busy}
              value={[mode]}
              onValueChange={(next: string[]) => {
                if (next[0]) {
                  setMode(next[0]);
                  setError(null);
                }
              }}
            >
              <ToggleGroupItem value="buy">
                <ShoppingCartIcon />
                {t("providers.modeBuy")}
              </ToggleGroupItem>
              <ToggleGroupItem value="recover">
                <HistoryIcon />
                {t("providers.modeRecover")}
              </ToggleGroupItem>
            </ToggleGroup>
            <Button variant="ghost" size="sm" disabled={busy} onClick={connect}>
              <BusyIcon
                busy={busy}
                icon={<RefreshCwIcon data-icon="inline-start" />}
              />
              {t("providers.refresh")}
            </Button>
          </div>
          {mode === "buy" && (
            <>
              {coolingDown && (
                <Notice tone="success">
                  {t("providers.nicealts.cooldown")}
                </Notice>
              )}
              {uncertain && (
                <UncertainNotice
                  onRecover={() => {
                    setMode("recover");
                    connect();
                  }}
                />
              )}
              {offers?.length ? (
                <RadioGroup
                  aria-label={t("providers.product")}
                  value={selected}
                  disabled={busy}
                  onValueChange={(next) => {
                    setSelected(String(next));
                  }}
                >
                  {offers.map((entry) => (
                    <ChoiceCard
                      key={entry.product.id}
                      value={entry.product.id}
                      disabled={entry.stock < 1}
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-provider/10 text-primary">
                        <PackageIcon aria-hidden className="size-4" />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="font-medium">
                          {productName(entry.product.id)}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline">
                            {t(
                              `providers.nicealts.groups.${entry.product.group}`,
                            )}
                          </Badge>
                          {entry.product.cookie && (
                            <Badge variant="outline">
                              {t("providers.nicealts.cookies")}
                            </Badge>
                          )}
                          <Badge
                            variant={entry.stock ? "secondary" : "outline"}
                          >
                            {entry.stock
                              ? t("providers.inStock", {
                                  count: entry.stock,
                                })
                              : t("providers.outOfStock")}
                          </Badge>
                          <span className="text-xs text-foreground/70">
                            {t("providers.nicealts.perAccount", {
                              price: format(entry.price),
                            })}
                          </span>
                        </div>
                      </div>
                    </ChoiceCard>
                  ))}
                </RadioGroup>
              ) : (
                <Notice>{t("providers.noProducts")}</Notice>
              )}
              {offers?.some((entry) => entry.product.cookie) && (
                <p className="text-xs text-foreground/70">
                  {t("providers.nicealts.cookieHelp")}
                </p>
              )}
              {insufficient && (
                <Notice
                  tone="warning"
                  title={t("providers.lowBalanceTitle")}
                  action={
                    <ShopLink
                      provider={provider}
                      label={t("providers.addFunds", {
                        provider: provider.name,
                      })}
                    />
                  }
                >
                  {t("providers.lowBalanceBody")}
                </Notice>
              )}
            </>
          )}
          {mode === "recover" &&
            (history.length > 0 ? (
              <>
                <RadioGroup
                  aria-label={t("providers.recentOrders")}
                  value={historyId}
                  disabled={busy}
                  onValueChange={(next) => {
                    setHistoryId(String(next));
                  }}
                >
                  {history.map((entry) => (
                    <ChoiceCard
                      key={entry.id}
                      value={entry.id}
                      disabled={!importable(entry)}
                    >
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium">
                          {productName(entry.productId)}
                        </span>
                        <span className="truncate text-xs text-foreground/70">
                          {entry.timestamp}
                          {" · "}
                          <span className="font-mono">{entry.id}</span>
                        </span>
                      </div>
                      {entry.refunded && (
                        <Badge variant="outline">
                          {t("providers.nicealts.refunded")}
                        </Badge>
                      )}
                    </ChoiceCard>
                  ))}
                </RadioGroup>
                <p className="text-xs text-foreground/70">
                  {t("providers.nicealts.historyHelp")}
                </p>
              </>
            ) : (
              <Notice>{t("providers.noRecentOrders")}</Notice>
            ))}
        </>
      )}
      {stage === "review" && offer && (
        <>
          <SummaryRows
            rows={[
              {
                id: "product",
                label: t("providers.product"),
                value: productName(offer.product.id),
              },
              { id: "quantity", label: t("providers.quantity"), value: 1 },
              {
                id: "balance",
                label: t("providers.balanceAfter"),
                value: credits(subtractAmount(balance ?? 0, offer.price)),
              },
              {
                id: "total",
                label: t("providers.total"),
                value: credits(offer.price),
                strong: true,
              },
            ]}
          />
          <p className="text-xs text-foreground/70">
            {t("providers.nicealts.reviewNote")}
          </p>
          {uncertain && (
            <UncertainNotice
              onRecover={() => {
                setMode("recover");
                connect();
              }}
            />
          )}
        </>
      )}
      {stage === "import" && delivery && (
        <>
          {justBought && (
            <Notice tone="success" title={t("providers.purchaseComplete")}>
              {t("providers.nicealts.purchased")}
            </Notice>
          )}
          <p className="text-sm text-foreground/70">
            {delivery.cookie && delivery.items.length === 0
              ? t("providers.nicealts.cookiePending", {
                  product: productName(delivery.productId),
                })
              : t("providers.nicealts.delivered", {
                  count: delivery.items.length,
                  product: productName(delivery.productId),
                })}
          </p>
        </>
      )}
      {stage === "import" && delivery && !delivery.cookie && (
        <>
          <RadioGroup
            aria-label={t("providers.importFormat")}
            value={importFormat}
            disabled={busy}
            onValueChange={(next) => {
              setImportFormat(String(next));
            }}
          >
            {(
              [
                ["access-token", "account.import.microsoftAccessToken"],
                ["refresh-token", "account.import.microsoftRefreshToken"],
                ["credentials", "account.import.microsoftCredentials"],
              ] as const
            ).map(([value, label]) => (
              <ChoiceCard key={value} value={value}>
                <span className="font-medium">{t(label)}</span>
              </ChoiceCard>
            ))}
          </RadioGroup>
          <p className="text-xs text-foreground/70">
            {t("providers.nicealts.formatHelp")}
          </p>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </ProviderFrame>
  );
}
