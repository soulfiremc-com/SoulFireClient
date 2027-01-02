import assert from "node:assert/strict";
import { chromium } from "playwright";
import login from "../locales/en-US/login.json" with { type: "json" };

// Exercise production chunk initialization with real SDKs but no external traffic.
await using browser = await chromium.launch();
const page = await browser.newPage({
  locale: "en-US",
  serviceWorkers: "block",
});
const origin = "https://renderer.invalid";
await page.context().route("**/*", (route) => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  return route.fulfill({ path: `dist${path}` });
});
const errors: string[] = [];
page.on("pageerror", (error) => {
  errors.push(error.stack ?? error.message);
});
await page.goto(origin);
await page
  .getByText(login.connect.description, { exact: true })
  .waitFor({ timeout: 10_000 });
assert.deepEqual(errors, []);
