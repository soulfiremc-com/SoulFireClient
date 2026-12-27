import { assert } from "chai";

/** Replace a text node the way a browser translator does. */
export function translateLabel(element: HTMLElement, label: string) {
  const text = document
    .createTreeWalker(element, NodeFilter.SHOW_TEXT)
    .nextNode();
  assert.instanceOf(text, Text);
  const translation = document.createElement("span");
  translation.textContent = label;
  text.replaceWith(translation);
}
