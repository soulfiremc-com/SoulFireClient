import { runAppPromise } from "@/lib/runtime";
import { Effect } from "effect";
import type { LucideProps } from "lucide-react";
import type dynamicIconImports from "lucide-react/dynamicIconImports";
import React, { Suspense } from "react";

export type LucideIconName = keyof typeof dynamicIconImports;

export interface IconProps extends Omit<LucideProps, "ref"> {
  name: string;
}

const cache = new Map<
  string,
  React.LazyExoticComponent<React.ComponentType<LucideProps>>
>();

const FALLBACK_ICON: LucideIconName = "settings";

// The import map lists every Lucide icon, so load it on first use instead of
// keeping it in the startup bundle.
function loadIcon(name: string) {
  return runAppPromise(
    Effect.promise(() => import("lucide-react/dynamicIconImports")).pipe(
      Effect.flatMap(({ default: icons }) =>
        Effect.promise(() =>
          name in icons
            ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The membership test confirms that the icon exists.
              icons[name as LucideIconName]()
            : icons[FALLBACK_ICON](),
        ),
      ),
    ),
  );
}

function loadCachedIcon(name: string) {
  const value = cache.get(name);
  if (value !== undefined) {
    return value;
  }

  const lazyValue = React.lazy(() => loadIcon(name));
  cache.set(name, lazyValue);
  return lazyValue;
}

const DynamicIcon = React.memo(function DynamicIcon({
  name,
  ...props
}: IconProps) {
  const LazyIcon = loadCachedIcon(name);

  return (
    <Suspense fallback={<div className={props.className} />}>
      {/* oxlint-disable-next-line react/static-components -- loadCachedIcon returns the same lazy component for each name, so it keeps its identity across renders */}
      <LazyIcon {...props} />
    </Suspense>
  );
});

export default DynamicIcon;
