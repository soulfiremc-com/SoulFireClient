import { useTranslation } from "react-i18next";
import type common from "../../../locales/en-US/common.json";

export function ProviderUnavailable({
  name,
}: {
  name: keyof typeof common.providerUnavailable;
}) {
  const { t } = useTranslation("common");
  return <span role="alert">{t(`providerUnavailable.${name}`)}</span>;
}
