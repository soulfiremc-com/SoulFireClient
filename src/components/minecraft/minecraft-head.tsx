import { useTranslation } from "react-i18next";
import { minecraftAvatarUrl } from "@/lib/minecraft-avatar.ts";
import { cn } from "@/lib/utils.tsx";

import { Number as Num } from "effect";
/// Renders a Minecraft player head from a skin texture hash.
export function MinecraftHead({
  skinTextureHash,
  size = 48,
  name,
  className,
}: {
  skinTextureHash?: string | undefined;
  size?: number;
  name?: string;
  className?: string;
}) {
  const { t } = useTranslation("common");
  return (
    <img
      src={minecraftAvatarUrl(
        "head",
        skinTextureHash,
        Num.clamp(Math.round(size * 2), { minimum: 64, maximum: 512 }),
      )}
      alt={name ?? t("minecraftHead")}
      width={size}
      height={size}
      style={{ "--head-size": `${size}px` }}
      className={cn("size-(--head-size) shrink-0 rounded-sm", className)}
      loading="lazy"
    />
  );
}
