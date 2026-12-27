import { UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { minecraftAvatarUrl } from "@/lib/minecraft-avatar.ts";
import { cn } from "@/lib/utils.tsx";

import { Number as Num } from "effect";
/// Keeps the player name and layout intact if the image service is offline.
export function MinecraftHead({
  skinTextureHash,
  size = 48,
  name,
  className,
  view = "head",
}: {
  view?: "head" | "body";
  skinTextureHash?: string | undefined;
  size?: number;
  name?: string;
  className?: string;
}) {
  const { t } = useTranslation("common");
  const [failedSrc, setFailedSrc] = useState<string>();
  const src = minecraftAvatarUrl(
    view,
    skinTextureHash,
    view === "head"
      ? Num.clamp(Math.round(size * 2), { minimum: 64, maximum: 512 })
      : undefined,
  );
  const title = name ?? t("minecraftHead");
  const style = { "--head-size": `${size}px` };
  const classes = cn(
    view === "head" ? "size-(--head-size)" : "h-24 w-12",
    "shrink-0 rounded-sm",
    className,
  );
  return failedSrc === src ? (
    <span
      aria-hidden="true"
      title={title}
      style={style}
      className={cn(
        classes,
        "flex items-center justify-center bg-muted text-muted-foreground",
      )}
    >
      <UserRoundIcon aria-hidden="true" className="size-1/2" />
    </span>
  ) : (
    <img
      src={src}
      onError={() => {
        setFailedSrc(src);
      }}
      alt={title}
      width={size}
      height={view === "head" ? size : 96}
      style={style}
      className={cn(classes, "object-contain")}
      loading="lazy"
    />
  );
}
