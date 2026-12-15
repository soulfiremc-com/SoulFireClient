import {
  ArrowLeftIcon,
  ArrowRightIcon,
  DownloadIcon,
  HistoryIcon,
  KeyRoundIcon,
  PackageIcon,
  RefreshCwIcon,
  ShoppingCartIcon,
  WalletIcon,
} from "lucide-react";
import { Effect, Result, Schema, Record as Rec } from "effect";
import { useState } from "react";
import { useTranslation } from "react-i18next";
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
  CopyValue,
  FlowAside,
  Notice,
  ProviderFrame,
  type ProviderFlowProps,
  QuantityField,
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
import { useProviderTask } from "@/hooks/use-provider-task.ts";
import { useSavedApiKey } from "@/hooks/use-saved-api-key.ts";
import {
  fetchLocaltsBalance,
  fetchLocaltsOrder,
  fetchLocaltsOrders,
  fetchLocaltsProducts,
  localtsOrderAccounts,
  localtsPrice,
  purchaseLocaltsAccounts,
  type LocaltsOrder,
  type LocaltsProduct,
} from "@/lib/localts.ts";
import { ProviderApiError } from "@/lib/provider-request.ts";
import { isOneOf } from "@/lib/is-one-of";
import { LOCALTS_IMPORT_FORMATS } from "@/lib/localts";

type Stage = "connect" | "choose" | "review" | "import";

function bestDiscount(product: LocaltsProduct) {
  return Rec.toEntries(product.quantityDiscounts ?? {})
    .map(([quantity, percent]) => ({ quantity: Number(quantity), percent }))
    .filter((tier) => tier.percent > 0)
    .toSorted((a, b) => a.quantity - b.quantity);
}

function orderReady(order: LocaltsOrder | null) {
  return (
    !!order?.items?.length &&
    order.status === "PACKAGED" &&
    ["COMPLETE", "PARTIALLY_REFUNDED"].includes(order["order-status"])
  );
}

export function LocaltsFlow({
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
    describeError: (cause) =>
      Schema.is(ProviderApiError)(cause)
        ? t(
            cause.reason === "limit"
              ? "providers.localts.quantityHelp"
              : `providers.errors.${cause.reason}`,
          )
        : t("providers.errors.network"),
  });
  const [stage, setStage] = useState<Stage>("connect");
  const [mode, setMode] = useState("buy");
  const [key, setKey] = useState("");
  // A key typed before the saved one loads wins.
  const savedKey = useSavedApiKey("localts", (saved) => {
    setKey((current) => current || saved);
  });
  // The catalog needs the API key, so it loads when the user connects.
  const [products, setProducts] = useState<LocaltsProduct[] | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [selected, setSelected] = useState("");
  const [amount, setAmount] = useState(1);
  const [importFormat, setImportFormat] = useState("");
  const [orderId, setOrderId] = useState("");
  const [order, setOrder] = useState<LocaltsOrder | null>(null);
  const [orders, setOrders] = useState<{ id: string; productId: string }[]>([]);
  const [purchased, setPurchased] = useState(false);
  const [justBought, setJustBought] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  const product = products?.find((entry) => entry.id === selected);
  const maxAmount = Math.min(1000, product?.stock ?? 1000);
  const validAmount =
    Number.isInteger(amount) && amount >= 1 && amount <= maxAmount;
  const total =
    product && validAmount
      ? Result.getOrNull(localtsPrice(product, amount))
      : null;
  const insufficient = total !== null && balance !== null && balance < total;

  const go = (next: Stage) => {
    setError(null);
    setStage(next);
  };
  const connect = () => {
    run(
      Effect.gen(function* () {
        const [credits, latest, catalog] = yield* Effect.all(
          [
            fetchLocaltsBalance(key),
            fetchLocaltsOrders(key),
            fetchLocaltsProducts(key),
          ],
          { concurrency: "unbounded" },
        );
        yield* savedKey.save(key);
        setBalance(credits);
        setOrders(latest);
        setProducts(catalog);
        // Fresh stock, balance and order history make another explicit order
        // safe to review, including after an uncertain purchase.
        setPurchased(false);
        setUncertain(false);
        setStage("choose");
      }),
    );
  };
  const loadOrder = (id: string) => {
    run(
      fetchLocaltsOrder(key, id).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            setOrder(result);
            setStage("import");
          }),
        ),
      ),
    );
  };

  const steps = (["connect", "choose", "review", "import"] as const).map(
    (id) => ({ id, label: t(`providers.steps.${id}`) }),
  );
  const back =
    stage === "connect"
      ? onBack
      : () => {
          go(stage === "choose" ? "connect" : "choose");
        };
  const ready = orderReady(order);

  return (
    <ProviderFrame
      providerId={provider.id}
      title={provider.name}
      description={t("providers.localts.description")}
      stepper={<Stepper steps={steps} current={stage} />}
      stageKey={stage}
      heading={t(`providers.localts.stage.${stage}`)}
      subheading={t(`providers.localts.stageHelp.${stage}`)}
      aside={
        <FlowAside provider={provider} savesKey>
          {balance !== null && (
            <StatTile
              icon={<WalletIcon />}
              label={t("providers.balance")}
              value={t("providers.localts.credits", {
                balance: format(balance),
              })}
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
                !product ||
                total === null ||
                insufficient ||
                purchased ||
                uncertain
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
              disabled={busy || !orderId.trim()}
              onClick={() => {
                setJustBought(false);
                loadOrder(orderId.trim());
              }}
            >
              <BusyIcon
                busy={busy}
                icon={<HistoryIcon data-icon="inline-start" />}
              />
              {t("providers.loadOrder")}
            </Button>
          )}
          {stage === "review" && (
            <Button
              disabled={
                busy ||
                !canWrite ||
                !product ||
                total === null ||
                insufficient ||
                purchased ||
                uncertain
              }
              onClick={() => {
                run(
                  Effect.gen(function* () {
                    if (!product || total === null) return;
                    const id = yield* purchaseLocaltsAccounts(
                      key,
                      product,
                      amount,
                      total,
                    ).pipe(
                      Effect.tapError((error_) =>
                        Effect.sync(() => {
                          if (isUncertainPurchase(error_)) setUncertain(true);
                        }),
                      ),
                    );
                    setOrderId(id);
                    setOrders((previous) => [
                      { id, productId: product.id },
                      ...previous.filter((entry) => entry.id !== id),
                    ]);
                    setOrder(null);
                    setPurchased(true);
                    setJustBought(true);
                    setBalance(null);
                    setStage("import");
                    // Reading the order is safe. A failure here leaves a retry button.
                    const result = yield* fetchLocaltsOrder(key, id);
                    setOrder(result);
                  }),
                );
              }}
            >
              <BusyIcon
                busy={busy}
                icon={<ShoppingCartIcon data-icon="inline-start" />}
              />
              {t("providers.localts.purchase", { total: format(total ?? 0) })}
            </Button>
          )}
          {stage === "import" &&
            (ready ? (
              <Button
                disabled={busy || !canWrite || !importFormat}
                onClick={() => {
                  if (!order || !isOneOf(importFormat, LOCALTS_IMPORT_FORMATS))
                    return;
                  const parsed = localtsOrderAccounts(order, importFormat);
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
                  count: order?.items?.length ?? 0,
                })}
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() => {
                  loadOrder(orderId.trim());
                }}
              >
                <BusyIcon
                  busy={busy}
                  icon={<RefreshCwIcon data-icon="inline-start" />}
                />
                {t("providers.checkDelivery")}
              </Button>
            ))}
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
            description={t("providers.localts.keyHelp")}
            onChange={(value) => {
              setKey(value);
              setBalance(null);
              setOrders([]);
              setOrder(null);
            }}
          />
          {savedKey.saved && (
            <div className="flex flex-wrap gap-2">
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
            </div>
          )}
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
              {purchased && (
                <Notice tone="success">{t("providers.placedRefresh")}</Notice>
              )}
              {uncertain && <UncertainNotice />}
              {products?.length ? (
                <RadioGroup
                  aria-label={t("providers.product")}
                  value={selected}
                  disabled={busy}
                  onValueChange={(next) => {
                    setSelected(String(next));
                    setAmount(1);
                  }}
                >
                  {products.map((entry) => {
                    const tiers = bestDiscount(entry);
                    return (
                      <ChoiceCard
                        key={entry.id}
                        value={entry.id}
                        disabled={entry.stock === 0}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-provider/10 text-primary">
                          <PackageIcon aria-hidden className="size-4" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="font-medium">{entry.name}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline">
                              {t(`providers.localts.access.${entry.access}`)}
                            </Badge>
                            <Badge
                              variant={entry.stock ? "secondary" : "outline"}
                            >
                              {entry.stock
                                ? t("providers.inStock", { count: entry.stock })
                                : t("providers.outOfStock")}
                            </Badge>
                            <span className="text-xs text-foreground/70">
                              {t("providers.localts.perAccount", {
                                price: format(entry.priceInCredits),
                              })}
                            </span>
                            {tiers[0] && (
                              <Badge variant="outline-success">
                                {t("providers.localts.discountTier", {
                                  percent: tiers[0].percent,
                                  quantity: tiers[0].quantity,
                                })}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </ChoiceCard>
                    );
                  })}
                </RadioGroup>
              ) : (
                <Notice>{t("providers.noProducts")}</Notice>
              )}
              {product && (
                <QuantityField
                  label={t("providers.quantity")}
                  value={amount}
                  max={maxAmount}
                  disabled={busy}
                  onChange={setAmount}
                />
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
          {mode === "recover" && (
            <>
              {orders.length > 0 ? (
                <RadioGroup
                  aria-label={t("providers.recentOrders")}
                  value={orderId}
                  disabled={busy}
                  onValueChange={(next) => {
                    setOrderId(String(next));
                  }}
                >
                  {orders.map((entry) => (
                    <ChoiceCard key={entry.id} value={entry.id}>
                      <div className="flex min-w-0 flex-col">
                        <span className="font-medium">
                          {products?.find((item) => item.id === entry.productId)
                            ?.name ?? entry.productId}
                        </span>
                        <span className="truncate font-mono text-xs text-foreground/70">
                          {entry.id}
                        </span>
                      </div>
                    </ChoiceCard>
                  ))}
                </RadioGroup>
              ) : (
                <Notice>{t("providers.noRecentOrders")}</Notice>
              )}
              <SecretField
                secret={false}
                label={t("providers.orderId")}
                value={orderId}
                disabled={busy}
                onChange={setOrderId}
              />
            </>
          )}
        </>
      )}
      {stage === "review" && product && total !== null && (
        <>
          <SummaryRows
            rows={[
              {
                id: "product",
                label: t("providers.product"),
                value: product.name,
              },
              { id: "quantity", label: t("providers.quantity"), value: amount },
              {
                id: "unit",
                label: t("providers.unitPrice"),
                value: t("providers.localts.credits", {
                  balance: format(product.priceInCredits),
                }),
              },
              {
                id: "balance",
                label: t("providers.balanceAfter"),
                value: t("providers.localts.credits", {
                  balance: format(subtractAmount(balance ?? 0, total)),
                }),
              },
              {
                id: "total",
                label: t("providers.total"),
                value: t("providers.localts.credits", {
                  balance: format(total),
                }),
                strong: true,
              },
            ]}
          />
          <p className="text-xs text-foreground/70">
            {t("providers.localts.reviewNote")}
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
      {stage === "import" && (
        <>
          {justBought && (
            <Notice tone="success" title={t("providers.purchaseComplete")}>
              {t("providers.localts.purchased")}
            </Notice>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-foreground/70">{t("providers.orderId")}</span>
            <CopyValue value={orderId} />
          </div>
          {busy && !order && <Skeleton className="h-16 w-full" />}
          {order && order["order-status"] === "REFUNDED" && (
            <Notice tone="error" title={t("providers.localts.refundedTitle")}>
              {t("providers.localts.refundedBody")}
            </Notice>
          )}
          {order && order["order-status"] !== "REFUNDED" && !ready && (
            <Notice
              tone="warning"
              title={t("providers.localts.packagingTitle")}
            >
              {t("providers.localts.packagingBody")}
            </Notice>
          )}
          {order && (
            <p className="text-xs text-foreground/70">
              {t("providers.localts.orderStatus", {
                status: order["order-status"],
                count: order.items?.length ?? 0,
              })}
            </p>
          )}
          {ready && (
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
                  ["cookies", "providers.localts.cookieTokens"],
                  ["credentials", "account.import.microsoftCredentials"],
                  ["refresh-token", "account.import.microsoftRefreshToken"],
                  ["access-token", "account.import.microsoftAccessToken"],
                ] as const
              ).map(([value, label]) => (
                <ChoiceCard key={value} value={value}>
                  <span className="font-medium">{t(label)}</span>
                </ChoiceCard>
              ))}
            </RadioGroup>
          )}
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </ProviderFrame>
  );
}
