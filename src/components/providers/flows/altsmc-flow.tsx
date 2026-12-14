import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  HistoryIcon,
  KeyRoundIcon,
  LogInIcon,
  PackageIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShoppingCartIcon,
  WalletIcon,
} from "lucide-react";
import { useAtomSet } from "@effect/atom-react";
import {
  DateTime,
  Duration,
  Effect,
  Number as Num,
  Option,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/external-link.tsx";
import type { AccountImport } from "@/components/providers/flows/fernan-flow.tsx";
import { UncertainNotice } from "@/components/providers/flows/fernan-flow.tsx";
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
  StatTile,
  Stepper,
  SummaryRows,
} from "@/components/providers/provider-ui.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { RadioGroup } from "@/components/ui/radio-group.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard.ts";
import {
  makeQuoteCountdownAtom,
  quoteSecondsLeft,
} from "@/components/providers/flows/altsmc-quote-countdown.ts";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";
import { useProviderTask } from "@/hooks/use-provider-task.ts";
import { useSavedApiKey } from "@/hooks/use-saved-api-key.ts";
import {
  ALTSMC_API_KEYS_URL,
  ALTSMC_REFERRAL_CODE,
  ALTSMC_SECURE_URL,
  ALTSMC_TOP_UP_URL,
  AltsmcApiError,
  altsmcLink,
  altsmcMaxQuantity,
  altsmcUnitPrice,
  createAltsmcQuote,
  fetchAltsmcAccount,
  fetchAltsmcDelivery,
  fetchAltsmcOrder,
  findAltsmcOrder,
  formatAltsmcDelivery,
  isAltsmcAttemptRetryable,
  isAltsmcOrderUncertain,
  isAltsmcQuantityValid,
  newAltsmcPurchaseAttempt,
  placeAltsmcOrder,
  type AltsmcDeliveryItem,
  type AltsmcMe,
  type AltsmcOrder,
  type AltsmcProduct,
  type AltsmcPurchaseAttempt,
  type ReceivedAltsmcQuote,
} from "@/lib/altsmc.ts";
import { toIntlLocale } from "@/lib/intl-locale.ts";
import { ProviderApiError } from "@/lib/provider-request.ts";

type Stage = "connect" | "choose" | "review" | "secure";
const STAGES = ["connect", "choose", "review", "secure"] as const;
// Polling stops after about two minutes. A button can check again.
const MAX_POLLS = 60;

// Purchase attempt IDs come from the browser's secure random source.
const secureRandom = SecureRandom.make(SecureRandom.randomBytesUnsafe);

const KNOWN_ERRORS = new Set([
  "INVALID_INPUT",
  "INVALID_REFERRAL",
  "UNSUPPORTED_FORMAT",
  "IDEMPOTENCY_CONFLICT",
  "QUOTE_EXPIRED",
  "PRICE_CHANGED",
  "OUT_OF_STOCK",
  "INSUFFICIENT_BALANCE",
  "QUANTITY_LIMIT",
  "INVALID_API_KEY",
  "INSUFFICIENT_SCOPE",
  "FORBIDDEN",
  "NOT_FOUND",
  "INTERNAL_ERROR",
  "UNAVAILABLE",
]);

export interface AltsmcFlowProps extends ProviderFlowProps<AccountImport> {
  /** Opens the Microsoft sign-in, after the user secured an account. */
  onMicrosoftSignIn?: (() => void) | undefined;
}

function useMoneyFormat() {
  const { i18n } = useTranslation();
  return (amountMinor: number, currency: string, scale: number) =>
    (amountMinor / 10 ** scale).toLocaleString(toIntlLocale(i18n.language), {
      style: "currency",
      currency,
    });
}

function hasDelivery(order: AltsmcOrder | null) {
  return (
    order?.status === "completed" ||
    (order?.status === "partially_refunded" && order.delivered_quantity > 0)
  );
}

export function AltsmcFlow({
  provider,
  canWrite,
  onBack,
  onBusyChange,
  onClose,
  onMicrosoftSignIn,
}: AltsmcFlowProps) {
  const { t, i18n } = useTranslation("instance");
  const money = useMoneyFormat();
  const copy = useCopyToClipboard({ sensitive: true });
  const { busy, error, setError, run } = useProviderTask({
    onBusyChange,
    describeError: (cause) => {
      if (Schema.is(AltsmcApiError)(cause)) {
        const message =
          cause.code === "RATE_LIMITED"
            ? t("providers.altsmc.errors.RATE_LIMITED", {
                count: cause.retryAfterSeconds ?? 60,
              })
            : KNOWN_ERRORS.has(cause.code)
              ? t(`providers.altsmc.errors.${cause.code}`)
              : t("providers.altsmc.errors.other", { code: cause.code });
        return cause.requestId
          ? t("providers.altsmc.withRequestId", {
              message,
              id: cause.requestId,
            })
          : message;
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
  const savedKey = useSavedApiKey("alts-fast", (saved) => {
    setKey((current) => current || saved);
  });
  const [me, setMe] = useState<AltsmcMe | null>(null);
  const [products, setProducts] = useState<readonly AltsmcProduct[]>([]);
  const [orders, setOrders] = useState<readonly AltsmcOrder[]>([]);
  const [selected, setSelected] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<ReceivedAltsmcQuote | null>(null);
  // Seconds until the quote stops holding. They count from when the quote
  // arrived, so a wrong local clock does not matter.
  const [quoteSeconds, setQuoteSeconds] = useState(0);
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [countdownAtom] = useState(makeQuoteCountdownAtom);
  const startCountdown = useAtomSet(countdownAtom);
  const pollLater = useDelayedCall();
  const [attempt, setAttempt] = useState<AltsmcPurchaseAttempt | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [notPlaced, setNotPlaced] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [order, setOrder] = useState<AltsmcOrder | null>(null);
  const [items, setItems] = useState<AltsmcDeliveryItem[] | null>(null);
  // The order is complete, but AltsMC is still preparing the delivery.
  const [deliveryPending, setDeliveryPending] = useState(false);
  const [polls, setPolls] = useState(0);
  const [justBought, setJustBought] = useState(false);

  const product = products.find((entry) => entry.product_id === selected);
  const validQuantity =
    product !== undefined && isAltsmcQuantityValid(product, quantity);
  const balance = me?.balance;
  const estimate =
    product && validQuantity
      ? altsmcUnitPrice(product, quantity) * quantity
      : null;
  const lowBalance =
    estimate !== null &&
    balance !== undefined &&
    balance.amount_minor < estimate;
  const quoteExpired = quote !== null && quoteSeconds === 0;
  const quoteShort = quote !== null && quote.balance_after_minor < 0;
  const productName = (productId: string) =>
    products.find((entry) => entry.product_id === productId)?.name ?? productId;
  const dateFormat = new Intl.DateTimeFormat(toIntlLocale(i18n.language), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const formatDate = (value: string) =>
    Option.match(DateTime.make(value), {
      onNone: () => value,
      onSome: (date) => dateFormat.format(DateTime.toDateUtc(date)),
    });

  const go = (next: Stage) => {
    setError(null);
    setStage(next);
  };

  const connect = () => {
    run(
      Effect.gen(function* () {
        const account = yield* fetchAltsmcAccount(key);
        yield* savedKey.save(key);
        setMe(account.me);
        setProducts(account.products);
        setOrders(account.orders);
        setStage("choose");
      }),
    );
  };

  const loadDelivery = (id: string) =>
    fetchAltsmcDelivery(key, id).pipe(
      Effect.tap((delivered) =>
        Effect.sync(() => {
          setDeliveryPending(delivered === null);
          setItems(delivered);
        }),
      ),
    );
  const showOrder = (id: string) =>
    Effect.gen(function* () {
      const result = yield* fetchAltsmcOrder(key, id);
      setOrder(result);
      if (hasDelivery(result)) yield* loadDelivery(id);
    });
  const loadOrder = (id: string) => {
    run(
      Effect.gen(function* () {
        setOrderId(id);
        setOrder(null);
        setItems(null);
        setDeliveryPending(false);
        setPolls(0);
        setStage("secure");
        yield* showOrder(id);
      }),
    );
  };

  // Poll while AltsMC delivers. Reading an order is always safe to repeat.
  const processing =
    stage === "secure" && (order?.status === "processing" || deliveryPending);
  const retryAfter = order?.retry_after_seconds ?? 2;
  const poll = useEffectEvent(() => {
    setPolls(Num.increment);
    run(showOrder(orderId));
  });
  useEffect(() => {
    if (!processing || busy || error !== null || polls >= MAX_POLLS)
      return undefined;
    pollLater({
      delay: Duration.seconds(Math.max(1, retryAfter)),
      run: () => {
        poll();
      },
    });
    return () => {
      pollLater(Atom.Interrupt);
    };
  }, [processing, busy, error, polls, retryAfter, pollLater]);

  const requestQuote = () => {
    run(
      Effect.gen(function* () {
        if (!product) return;
        setQuote(null);
        setAttempt(null);
        setUncertain(false);
        setNotPlaced(false);
        const result = yield* createAltsmcQuote(key, product, quantity);
        setQuoteSeconds(quoteSecondsLeft(result.holdsForMs));
        startCountdown({
          holdsForMs: result.holdsForMs,
          onTick: setQuoteSeconds,
        });
        setQuote(result);
        setStage("review");
      }),
    );
  };

  const pay = () => {
    run(
      Effect.gen(function* () {
        if (!quote) return;
        // A retry must reuse the attempt, so AltsMC can never charge twice.
        const current =
          attempt ??
          (yield* newAltsmcPurchaseAttempt(quote).pipe(
            Effect.provideService(SecureRandom.SecureRandom, secureRandom),
          ));
        setAttempt(current);
        setNotPlaced(false);
        const placed = yield* placeAltsmcOrder(key, current).pipe(
          Effect.tapError((error_) =>
            Effect.sync(() => {
              if (isAltsmcOrderUncertain(error_)) setUncertain(true);
              else if (!isAltsmcAttemptRetryable(error_)) {
                // AltsMC refused the order. A new quote needs a new confirmation.
                setAttempt(null);
                setQuote(null);
              }
            }),
          ),
        );
        setAttempt(null);
        setQuote(null);
        setUncertain(false);
        setJustBought(true);
        setMe(null);
        setOrderId(placed.order_id);
        setOrder(null);
        setItems(null);
        setDeliveryPending(false);
        setPolls(0);
        setStage("secure");
        yield* showOrder(placed.order_id);
      }),
    );
  };

  const checkAttempt = () => {
    run(
      Effect.gen(function* () {
        if (!attempt) return;
        const found = yield* findAltsmcOrder(key, attempt.clientReference);
        if (!found) {
          setUncertain(false);
          setNotPlaced(true);
          return;
        }
        setAttempt(null);
        setQuote(null);
        setUncertain(false);
        setJustBought(true);
        setMe(null);
        setOrderId(found.order_id);
        setOrder(found);
        setItems(null);
        setDeliveryPending(false);
        setPolls(0);
        setStage("secure");
        if (hasDelivery(found)) yield* loadDelivery(found.order_id);
      }),
    );
  };

  const steps = STAGES.map((id) => ({
    id,
    label: t(`providers.altsmc.steps.${id}`),
  }));
  // An attempt in flight must be settled before the user leaves the review.
  const back =
    stage === "connect"
      ? onBack
      : () => {
          if (stage === "review" && attempt) return;
          go(stage === "choose" ? "connect" : "choose");
        };
  const payBlocked = busy || !canWrite || !quote || uncertain || quoteShort;

  return (
    <ProviderFrame
      providerId={provider.id}
      title={provider.name}
      description={t("providers.altsmc.description")}
      stepper={<Stepper steps={steps} current={stage} />}
      stageKey={stage}
      heading={t(`providers.altsmc.stage.${stage}`)}
      subheading={t(`providers.altsmc.stageHelp.${stage}`)}
      aside={
        <FlowAside provider={provider} savesKey>
          {balance && (
            <StatTile
              icon={<WalletIcon />}
              label={t("providers.balance")}
              value={money(
                balance.amount_minor,
                balance.currency,
                balance.scale,
              )}
              tone={lowBalance ? "warning" : "default"}
            />
          )}
        </FlowAside>
      }
      footer={
        <>
          {back ? (
            <Button
              variant="outline"
              disabled={busy || (stage === "review" && attempt !== null)}
              onClick={back}
            >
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
              disabled={busy || !product || !validQuantity}
              onClick={requestQuote}
            >
              <BusyIcon
                busy={busy}
                icon={<ArrowRightIcon data-icon="inline-start" />}
              />
              {t("providers.altsmc.getQuote")}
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
          {stage === "review" && !quote && !attempt && (
            <Button disabled={busy} onClick={requestQuote}>
              <BusyIcon
                busy={busy}
                icon={<RefreshCwIcon data-icon="inline-start" />}
              />
              {t("providers.altsmc.newQuote")}
            </Button>
          )}
          {stage === "review" && quote && (
            <Button disabled={payBlocked} onClick={pay}>
              <BusyIcon
                busy={busy}
                icon={<ShoppingCartIcon data-icon="inline-start" />}
              />
              {t(
                attempt ? "providers.altsmc.retryPay" : "providers.altsmc.pay",
                {
                  total: money(quote.total_minor, quote.currency, quote.scale),
                },
              )}
            </Button>
          )}
          {stage === "secure" &&
            (hasDelivery(order) && items ? (
              onMicrosoftSignIn && (
                <Button
                  disabled={busy || !canWrite}
                  onClick={() => {
                    onClose();
                    onMicrosoftSignIn();
                  }}
                >
                  <LogInIcon data-icon="inline-start" />
                  {t("providers.altsmc.signIn")}
                </Button>
              )
            ) : (
              <Button
                disabled={busy || !orderId}
                onClick={() => {
                  loadOrder(orderId);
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
            description={t("providers.altsmc.keyHelp")}
            onChange={(value) => {
              setKey(value);
              setMe(null);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<ExternalLink href={ALTSMC_API_KEYS_URL} />}
            >
              <ExternalLinkIcon data-icon="inline-start" />
              {t("providers.altsmc.createKey")}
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
              {products.length > 0 ? (
                <RadioGroup
                  aria-label={t("providers.product")}
                  value={selected}
                  disabled={busy}
                  onValueChange={(next) => {
                    const entry = products.find(
                      (item) => item.product_id === String(next),
                    );
                    setSelected(String(next));
                    setQuantity(entry?.min_quantity ?? 1);
                  }}
                >
                  {products.map((entry) => {
                    const available =
                      entry.purchasable &&
                      altsmcMaxQuantity(entry) >= entry.min_quantity;
                    const tier = entry.price.bulk_tiers?.[0];
                    return (
                      <ChoiceCard
                        key={entry.product_id}
                        value={entry.product_id}
                        disabled={!available}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-provider/10 text-primary">
                          <PackageIcon aria-hidden className="size-4" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="font-medium">{entry.name}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={available ? "secondary" : "outline"}
                            >
                              {available
                                ? t("providers.inStock", {
                                    count: entry.available_quantity,
                                  })
                                : entry.cooldown_until
                                  ? t("providers.onCooldown")
                                  : t("providers.outOfStock")}
                            </Badge>
                            <span className="text-xs text-foreground/70">
                              {t("providers.altsmc.perAccount", {
                                price: money(
                                  entry.price.unit_amount_minor,
                                  entry.price.currency,
                                  entry.price.scale,
                                ),
                              })}
                            </span>
                            {tier && (
                              <Badge variant="outline-success">
                                {t("providers.altsmc.bulkTier", {
                                  price: money(
                                    tier.unit_amount_minor,
                                    entry.price.currency,
                                    entry.price.scale,
                                  ),
                                  quantity: tier.min_quantity,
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
                  value={quantity}
                  max={altsmcMaxQuantity(product)}
                  disabled={busy}
                  {...(estimate !== null && {
                    description: t("providers.altsmc.estimate", {
                      total: money(
                        estimate,
                        product.price.currency,
                        product.price.scale,
                      ),
                    }),
                  })}
                  onChange={setQuantity}
                />
              )}
              {lowBalance && <LowBalanceNotice />}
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
                    <ChoiceCard key={entry.order_id} value={entry.order_id}>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium">
                          {t("providers.altsmc.orderLine", {
                            product: productName(entry.product_id),
                            count: entry.requested_quantity,
                          })}
                        </span>
                        <span className="truncate text-xs text-foreground/70">
                          {formatDate(entry.created_at)}
                          {" · "}
                          <span className="font-mono">{entry.order_id}</span>
                        </span>
                      </div>
                      <Badge variant="outline">
                        {t(`providers.altsmc.status.${entry.status}`)}
                      </Badge>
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
      {stage === "review" && quote && (
        <>
          <SummaryRows
            rows={[
              {
                id: "product",
                label: t("providers.product"),
                value: productName(quote.product_id),
              },
              {
                id: "quantity",
                label: t("providers.quantity"),
                value: quote.quantity,
              },
              {
                id: "unit",
                label: t("providers.unitPrice"),
                value: money(
                  quote.unit_amount_minor,
                  quote.currency,
                  quote.scale,
                ),
              },
              ...(quote.discounts.length > 0
                ? [
                    {
                      id: "discounts",
                      label: t("providers.altsmc.discounts"),
                      value: `−${money(
                        quote.discounts.reduce(
                          (sum, entry) => sum + entry.amount_minor,
                          0,
                        ),
                        quote.currency,
                        quote.scale,
                      )}`,
                    },
                  ]
                : []),
              ...(quote.attribution?.status === "accepted"
                ? [
                    {
                      id: "referral",
                      label: t("providers.referralCode"),
                      value: ALTSMC_REFERRAL_CODE,
                    },
                  ]
                : []),
              {
                id: "balance",
                label: t("providers.balanceAfter"),
                value: money(
                  quote.balance_after_minor,
                  quote.currency,
                  quote.scale,
                ),
              },
              {
                id: "total",
                label: t("providers.total"),
                value: money(quote.total_minor, quote.currency, quote.scale),
                strong: true,
              },
            ]}
          />
          {!attempt && !quoteExpired && (
            <p className="text-xs text-foreground/70" aria-live="polite">
              {t("providers.altsmc.quoteHolds", { count: quoteSeconds })}
            </p>
          )}
          {!attempt && quoteExpired && (
            <Notice
              action={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={requestQuote}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  {t("providers.altsmc.newQuote")}
                </Button>
              }
            >
              {t("providers.altsmc.quoteExpired")}
            </Notice>
          )}
          {quoteShort && <LowBalanceNotice />}
          {uncertain && <UncertainNotice onRecover={checkAttempt} />}
          {notPlaced && (
            <Notice tone="info">{t("providers.altsmc.notPlaced")}</Notice>
          )}
        </>
      )}
      {stage === "secure" && (
        <>
          {justBought && hasDelivery(order) && (
            <Notice tone="success" title={t("providers.purchaseComplete")} />
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-foreground/70">{t("providers.orderId")}</span>
            <CopyValue value={orderId} />
            {altsmcLink(order?.order_url) && (
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={
                  <ExternalLink href={altsmcLink(order?.order_url) ?? ""} />
                }
              >
                <ExternalLinkIcon data-icon="inline-start" />
                {t("providers.altsmc.orderPage")}
              </Button>
            )}
          </div>
          {!order && busy && <Skeleton className="h-16 w-full" />}
          {(order?.status === "processing" || deliveryPending) && (
            <Notice
              title={t(
                justBought
                  ? "providers.altsmc.orderPlaced"
                  : "providers.altsmc.processingTitle",
              )}
            >
              {t(
                polls >= MAX_POLLS
                  ? "providers.altsmc.processingStopped"
                  : "providers.altsmc.processingBody",
              )}
            </Notice>
          )}
          {(order?.status === "refunded" || order?.status === "failed") && (
            <Notice
              tone="error"
              title={t(`providers.altsmc.${order.status}Title`)}
            >
              {t(`providers.altsmc.${order.status}Body`)}
            </Notice>
          )}
          {order?.status === "partially_refunded" && (
            <Notice tone="warning">
              {t("providers.altsmc.partialBody", {
                count: order.refunded_quantity,
                amount: money(
                  order.refunded_minor,
                  order.currency,
                  order.scale,
                ),
              })}
            </Notice>
          )}
          {items && items.length > 0 && (
            <>
              <section
                aria-labelledby="altsmc-secure-steps"
                className="flex flex-col gap-2 rounded-lg border border-provider/40 bg-provider/10 p-3 text-sm"
              >
                <h4
                  id="altsmc-secure-steps"
                  className="flex items-center gap-2 font-medium"
                >
                  <ShieldCheckIcon
                    aria-hidden
                    className="size-4 text-primary"
                  />
                  {t("providers.altsmc.secureTitle")}
                </h4>
                <ol className="flex list-decimal flex-col gap-1 pl-5">
                  <li>{t("providers.altsmc.secureStep1")}</li>
                  <li>{t("providers.altsmc.secureStep2")}</li>
                  <li>
                    {t(
                      onMicrosoftSignIn
                        ? "providers.altsmc.secureStep3"
                        : "providers.altsmc.secureStep3Manual",
                    )}
                  </li>
                </ol>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    nativeButton={false}
                    render={<ExternalLink href={ALTSMC_SECURE_URL} />}
                  >
                    <ExternalLinkIcon data-icon="inline-start" />
                    {t("providers.altsmc.openSecure")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void copy(formatAltsmcDelivery(items))}
                  >
                    <CopyIcon data-icon="inline-start" />
                    {t("providers.altsmc.copyAll")}
                  </Button>
                </div>
              </section>
              {order?.warranty_expires_at && (
                <p className="text-xs text-foreground/70">
                  {t("providers.altsmc.warrantyUntil", {
                    date: formatDate(order.warranty_expires_at),
                  })}
                </p>
              )}
              <ul
                aria-label={t("providers.altsmc.deliveredAccounts")}
                className="flex flex-col gap-2"
              >
                {items.map((item) => (
                  <DeliveredAccount key={item.item_id} item={item} />
                ))}
              </ul>
            </>
          )}
          {items?.length === 0 && (
            <Notice>{t("providers.altsmc.noItems")}</Notice>
          )}
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </ProviderFrame>
  );
}

function LowBalanceNotice() {
  const { t } = useTranslation("instance");
  return (
    <Notice
      tone="warning"
      title={t("providers.lowBalanceTitle")}
      action={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<ExternalLink href={ALTSMC_TOP_UP_URL} />}
        >
          <ExternalLinkIcon data-icon="inline-start" />
          {t("providers.altsmc.topUp")}
        </Button>
      }
    >
      {t("providers.lowBalanceBody")}
    </Notice>
  );
}

function DeliveredAccount({ item }: { item: AltsmcDeliveryItem }) {
  const { t } = useTranslation("instance");
  const codeInbox = altsmcLink(item.two_factor?.totp_url);
  const rows = [
    ["email", item.login.email],
    ["password", item.login.password],
    ["recoveryCode", item.recovery?.code],
    ["recoveryEmail", item.recovery?.email],
  ] as const;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
      {item.username && <span className="font-medium">{item.username}</span>}
      <dl className="flex flex-col gap-1.5">
        {rows.map(
          ([field, value]) =>
            value && (
              <div
                key={field}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <dt className="text-xs text-foreground/70">
                  {t(`providers.altsmc.fields.${field}`)}
                </dt>
                <dd className="min-w-0">
                  <CopyValue value={value} />
                </dd>
              </div>
            ),
        )}
      </dl>
      {item.two_factor?.required && (
        <p className="text-xs text-foreground/70">
          {t("providers.altsmc.twoFactor")}{" "}
          {codeInbox && (
            <ExternalLink href={codeInbox} className="underline">
              {t("providers.altsmc.codeInbox")}
            </ExternalLink>
          )}
        </p>
      )}
    </li>
  );
}
