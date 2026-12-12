import { useId } from "react";
import { Number as Num } from "effect";

const MAX_POINTS = 40;

/**
 * Averages the values into at most `count` samples, so a long history and a
 * short one both fill the same width.
 */
function bucket(values: readonly number[], count: number): number[] {
  if (values.length <= count) return [...values];
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * values.length) / count);
    const to = Math.floor(((index + 1) * values.length) / count);
    const slice = values.slice(from, to);
    return Num.sumAll(slice) / slice.length;
  });
}

/** Scale the area to its peak, keeping a zero baseline for steady values. */
export function Sparkline({ values }: { values: readonly number[] }) {
  const gradient = useId();
  const samples = bucket(values, MAX_POINTS);
  if (samples.length === 1) samples.push(...samples);
  const max = Math.max(...samples, 0);
  if (samples.length === 0) return null;
  const points = samples
    .map((value, index) =>
      [index, max === 0 ? 31 : 31 - (29 * value) / max].join(","),
    )
    .join(" ");
  return (
    <svg
      aria-hidden="true"
      className="h-8 w-full"
      viewBox={`0 0 ${samples.length - 1} 32`}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      <polygon
        points={`0,32 ${points} ${samples.length - 1},32`}
        fill={`url(#${gradient})`}
      />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
    </svg>
  );
}
