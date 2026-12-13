import { type ComponentType, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AltsmcFlow,
  type AltsmcFlowProps,
} from "@/components/providers/flows/altsmc-flow.tsx";
import {
  type AccountImport,
  FernanFlow,
} from "@/components/providers/flows/fernan-flow.tsx";
import { LocaltsFlow } from "@/components/providers/flows/localts-flow.tsx";
import { NicealtsFlow } from "@/components/providers/flows/nicealts-flow.tsx";
import { ProviderGallery } from "@/components/providers/provider-gallery.tsx";
import { RavealtsStock } from "@/components/providers/ravealts-stock.tsx";
import { Credenza, CredenzaContent } from "@/components/ui/credenza.tsx";
import { ACCOUNT_PROVIDERS } from "@/lib/resource-providers.ts";

/** An account import, with the provider it came from. */
export type ProviderAccountImport = (
  ...args: [...Parameters<AccountImport>, providerId: string]
) => void;

const FLOWS: Partial<Record<string, ComponentType<AltsmcFlowProps>>> = {
  "alts-fast": AltsmcFlow,
  fernan: FernanFlow,
  localts: LocaltsFlow,
  nicealts: NicealtsFlow,
};

export default function AccountProvidersDialog({
  open,
  onOpenChange,
  onImport,
  onMicrosoftSignIn,
  canPurchase,
  initialProviderId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: ProviderAccountImport;
  onMicrosoftSignIn?: (() => void) | undefined;
  canPurchase: boolean;
  initialProviderId?: string | undefined;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Credenza
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <CredenzaContent className="gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <AccountProvidersContent
          canPurchase={canPurchase}
          initialProviderId={initialProviderId}
          onBusyChange={setBusy}
          onClose={() => {
            onOpenChange(false);
          }}
          onImport={onImport}
          onMicrosoftSignIn={onMicrosoftSignIn}
        />
      </CredenzaContent>
    </Credenza>
  );
}

// Mounted only while the dialog is open, so closing it clears session keys.
function AccountProvidersContent({
  canPurchase,
  initialProviderId,
  onBusyChange,
  onClose,
  onImport,
  onMicrosoftSignIn,
}: {
  canPurchase: boolean;
  initialProviderId?: string | undefined;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onImport: ProviderAccountImport;
  onMicrosoftSignIn?: (() => void) | undefined;
}) {
  const { t } = useTranslation("instance");
  const [selectedId, setSelectedId] = useState(
    initialProviderId ?? ACCOUNT_PROVIDERS[0].id,
  );
  const [activeId, setActiveId] = useState(initialProviderId ?? null);
  const active = ACCOUNT_PROVIDERS.find((entry) => entry.id === activeId);
  const Flow = active === undefined ? undefined : FLOWS[active.id];
  if (active && Flow)
    return (
      <Flow
        key={active.id}
        provider={active}
        canWrite={canPurchase}
        onBack={() => {
          setActiveId(null);
        }}
        onBusyChange={onBusyChange}
        onClose={onClose}
        onImport={(payload, type) => {
          onImport(payload, type, active.id);
        }}
        onMicrosoftSignIn={onMicrosoftSignIn}
      />
    );
  return (
    <ProviderGallery
      title={t("account.getAccounts")}
      description={t("providers.accountsDescription")}
      providers={ACCOUNT_PROVIDERS}
      selectedId={selectedId}
      resource="accounts"
      canWrite={canPurchase}
      compareUrl="https://soulfiremc.com/get-accounts?utm_source=soulfire-client"
      onSelect={setSelectedId}
      onConnect={(provider) => {
        setActiveId(provider.id);
      }}
      liveStock={(provider) =>
        provider.id === "ravealts" ? <RavealtsStock /> : null
      }
    />
  );
}
