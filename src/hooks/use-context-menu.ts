import { useCallback, useEffect, useRef, useState } from "react";

interface ContextMenuState<T> {
  position: { x: number; y: number };
  data: T;
}

export function useContextMenu<T>() {
  const [contextMenu, setContextMenu] = useState<ContextMenuState<T> | null>(
    null,
  );
  const menuRef = useRef<HTMLDivElement>(null);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent | MouseEvent, data: T) => {
      e.preventDefault();
      e.stopPropagation();
      Object.assign("nativeEvent" in e ? e.nativeEvent : e, {
        __entityContextMenu: true,
      });
      setContextMenu({ position: { x: e.clientX, y: e.clientY }, data });
    },
    [],
  );

  const dismiss = useCallback(() => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    if (!contextMenu) return undefined;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        dismiss();
      }
    }

    function onMouseDown(e: MouseEvent) {
      if (
        menuRef.current &&
        !(e.target instanceof Node && menuRef.current.contains(e.target))
      ) {
        dismiss();
      }
    }

    // Close when the user scrolls outside the menu. Do not listen for scroll
    // events: a terminal that follows new output or settles its own height
    // scrolls without user input, and the menu keeps the data it opened with.
    // Dragging a scrollbar closes the menu through mousedown.
    function onScrollGesture(e: Event) {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      dismiss();
    }

    globalThis.addEventListener("keydown", onKeyDown);
    globalThis.addEventListener("wheel", onScrollGesture, {
      capture: true,
      passive: true,
    });
    globalThis.addEventListener("touchmove", onScrollGesture, {
      capture: true,
      passive: true,
    });
    window.addEventListener("blur", dismiss);
    document.addEventListener("mousedown", onMouseDown);

    return () => {
      globalThis.removeEventListener("keydown", onKeyDown);
      globalThis.removeEventListener("wheel", onScrollGesture, true);
      globalThis.removeEventListener("touchmove", onScrollGesture, true);
      window.removeEventListener("blur", dismiss);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [contextMenu, dismiss]);

  return { contextMenu, handleContextMenu, dismiss, menuRef };
}
