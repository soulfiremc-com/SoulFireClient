// Keep the native range for copying, links and WTerm's scrollback tracking.
// Firefox paints only the glyph height, leaving gaps between terminal rows.
export function terminalSelection(host: HTMLElement | null) {
  if (!host) return undefined;
  const doc = host.ownerDocument;
  let painted: HTMLElement | null = null;
  const resize = new ResizeObserver(paint);
  const changes = new MutationObserver(paint);

  function clear() {
    if (!painted) return;
    resize.disconnect();
    changes.disconnect();
    delete painted.dataset["rowSelection"];
    painted.style.removeProperty("--row-selection");
    painted = null;
  }

  function paint() {
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
      clear();
      return;
    }
    const range = selection.getRangeAt(0);
    if (!host?.contains(range.commonAncestorContainer)) {
      clear();
      return;
    }

    const grid =
      range.startContainer.parentElement?.closest<HTMLElement>(".term-grid");
    const surface = grid ?? host;
    if (
      grid?.classList.contains("term-native-selection") ||
      !surface.contains(range.endContainer)
    ) {
      clear();
      return;
    }
    const first = endpoint(range, true);
    const last = endpoint(range, false);
    if (!first || !last || first.top >= last.bottom) {
      clear();
      return;
    }

    const bounds = surface.getBoundingClientRect();
    const left = bounds.left + surface.clientLeft - surface.scrollLeft;
    const top = bounds.top + surface.clientTop - surface.scrollTop;
    const x1 = first.x - left;
    const x2 = last.x - left;
    const y1 = Math.round(first.top - top);
    const y2 = Math.round(last.bottom - top);
    const firstBottom = Math.round(first.bottom - top);
    const lastTop = Math.round(last.top - top);
    const shape =
      lastTop < firstBottom
        ? `polygon(${x1}px ${y1}px, ${x2}px ${y1}px, ${x2}px ${y2}px, ${x1}px ${y2}px)`
        : `polygon(${x1}px ${y1}px, 100% ${y1}px,
          100% ${lastTop}px, ${x2}px ${lastTop}px, ${x2}px ${y2}px,
          0 ${y2}px, 0 ${firstBottom}px, ${x1}px ${firstBottom}px)`;
    if (surface !== painted) {
      clear();
      painted = surface;
      resize.observe(surface);
      changes.observe(surface, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      surface.dataset["rowSelection"] = "";
    }
    surface.style.setProperty("--row-selection", shape);
  }

  doc.addEventListener("selectionchange", paint);
  return () => {
    doc.removeEventListener("selectionchange", paint);
    clear();
  };
}

function endpoint(range: Range, start: boolean) {
  const caret = range.cloneRange();
  caret.collapse(start);
  const rect = caret.getBoundingClientRect();
  const element = caret.startContainer.parentElement;
  if (!element || !rect.height) return null;
  const row = element.closest(".term-row")?.getBoundingClientRect();
  const height =
    Number.parseFloat(getComputedStyle(element).lineHeight) || rect.height;
  const top = row?.top ?? rect.top + (rect.height - height) / 2;
  return { x: rect.left, top, bottom: row?.bottom ?? top + height };
}
