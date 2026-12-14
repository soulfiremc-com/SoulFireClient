import { Skeleton } from "@/components/ui/skeleton.tsx";
import { generateN } from "@/lib/generate-n.ts";

// Varied widths between 75 and 114 percent of the maximum width, so the rows
// look like text.
function skeletonWidth(row: number) {
  return `${((row * 17) % 40) + 75}%`;
}

function LoadingSkeleton({ row }: { row: number }) {
  const width = skeletonWidth(row);

  return (
    <Skeleton
      className="h-6 max-w-(--skeleton-width)"
      style={{
        "--skeleton-width": width,
      }}
    />
  );
}

export function LoadingComponent() {
  return (
    <div className="flex size-full grow flex-col gap-4 p-4">
      {generateN(10).map((slot, row) => (
        <LoadingSkeleton key={slot} row={row} />
      ))}
    </div>
  );
}
