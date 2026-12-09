import { Number as Num } from "effect";

const SPARK_BARS = 40;

/**
 * Averages the values into at most `count` bars, so a long history and a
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

/** Small bar chart of recent values. The newest bar is drawn stronger. */
export function Sparkline({ values }: { values: readonly number[] }) {
  const bars = bucket(values, SPARK_BARS);
  const max = Math.max(...bars, 0);
  return (
    <svg
      aria-hidden="true"
      className="h-8 w-full"
      viewBox={`0 0 ${SPARK_BARS * 3} 32`}
      preserveAspectRatio="none"
    >
      {bars.map((value, index) => {
        const height = max === 0 ? 1 : Math.max(1, (value / max) * 32);
        const x = (SPARK_BARS - bars.length + index) * 3;
        return (
          <rect
            // Each bar is a fixed slot on the x axis, so its position is its identity.
            key={x}
            x={x}
            y={32 - height}
            width={2}
            height={height}
            className={
              index === bars.length - 1
                ? "fill-foreground"
                : "fill-muted-foreground/40"
            }
          />
        );
      })}
    </svg>
  );
}
