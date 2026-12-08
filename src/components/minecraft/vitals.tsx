import { DrumstickIcon, HeartIcon, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils.tsx";
import { generateN } from "@/lib/generate-n.ts";

import { Number as Num } from "effect";
/// A single meter icon (e.g. a heart) rendered as an empty base with a
/// horizontally clipped filled overlay, so half-filled units render cleanly.
function MeterIcon({
  Icon,
  fill,
  size,
  baseClassName,
  fillClassName,
}: {
  Icon: LucideIcon;
  fill: number;
  size: number;
  baseClassName: string;
  fillClassName: string;
}) {
  const clamped = Num.clamp(fill, { minimum: 0, maximum: 1 });
  return (
    <span
      className="relative inline-block size-(--meter-size)"
      style={{ "--meter-size": `${size}px` }}
    >
      <Icon
        className={cn("absolute inset-0", baseClassName)}
        size={size}
        strokeWidth={2}
      />
      {clamped > 0 && (
        <span
          className="absolute inset-0 w-(--meter-fill) overflow-hidden"
          style={{ "--meter-fill": `${clamped * 100}%` }}
        >
          <Icon
            className={fillClassName}
            size={size}
            fill="currentColor"
            strokeWidth={2}
          />
        </span>
      )}
    </span>
  );
}

function Meter({
  value,
  maxValue,
  units,
  Icon,
  size,
  baseClassName,
  fillClassName,
  idPrefix,
  label,
  className,
}: {
  label: string;
  value: number;
  maxValue: number;
  units: number;
  Icon: LucideIcon;
  size: number;
  baseClassName: string;
  fillClassName: string;
  idPrefix: string;
  className?: string | undefined;
}) {
  const perUnit = maxValue / units;
  return (
    <span
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the icons and text form one labelled image
      role="img"
      aria-label={label}
      title={label}
      className={cn("inline-flex items-center gap-0.5", className)}
    >
      {generateN(units).map((unit) => {
        const fill = (value - (unit - 1) * perUnit) / perUnit;
        return (
          <MeterIcon
            key={`${idPrefix}-${unit}`}
            Icon={Icon}
            fill={fill}
            size={size}
            baseClassName={baseClassName}
            fillClassName={fillClassName}
          />
        );
      })}
    </span>
  );
}

/// Renders a Minecraft style hearts bar. Each heart represents 2 health points,
/// up to 10 hearts. Above 20 max health the 10 hearts share it evenly.
export function HeartsBar({
  health,
  maxHealth = 20,
  size = 14,
  className,
}: {
  health: number;
  maxHealth?: number;
  size?: number;
  className?: string | undefined;
}) {
  const { t } = useTranslation("instance");
  const units = Num.clamp(Math.ceil(maxHealth / 2), {
    minimum: 1,
    maximum: 10,
  });
  return (
    <Meter
      value={health}
      maxValue={Math.max(maxHealth, units * 2)}
      units={units}
      Icon={HeartIcon}
      size={size}
      baseClassName="text-muted-foreground/25"
      fillClassName="text-destructive"
      idPrefix="heart"
      label={t("instance:bots.statsPanel.healthValue", {
        value: Math.round(health),
        max: Math.round(maxHealth),
      })}
      className={className}
    />
  );
}

/// Renders a Minecraft style food bar. Each drumstick represents 2 food points.
export function FoodBar({
  foodLevel,
  size = 14,
  className,
}: {
  foodLevel: number;
  size?: number;
  className?: string | undefined;
}) {
  const { t } = useTranslation("instance");
  return (
    <Meter
      value={foodLevel}
      maxValue={20}
      units={10}
      Icon={DrumstickIcon}
      size={size}
      baseClassName="text-muted-foreground/25"
      fillClassName="text-warning"
      idPrefix="food"
      label={t("instance:bots.statsPanel.foodValue", {
        value: Math.round(foodLevel),
        max: 20,
      })}
      className={className}
    />
  );
}
