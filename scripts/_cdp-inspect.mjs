// Throwaway: WHAT IS THE BROWSER SHOWING, AND WHAT CAN BE CLICKED?
//
// Attaches to the Chrome instance that was started with --remote-debugging-port=9222 (a SEPARATE profile, because
// Chrome 136+ ignores that flag on the default one). Read-only on purpose: it navigates nothing, it only reports the
// open page so the next step can be planned from facts instead of guesses about Oracle's UI.
//
// Run: node scripts/_cdp-inspect.mjs [screenshotPath]

import { chromium } from "playwright-core";

const shot = process.argv[2] ?? "%TEMP%\\oracle-page.png".replace("%TEMP%", process.env.TEMP ?? ".");

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const contexts = browser.contexts();
console.log(`contexts: ${contexts.length}`);

for (const [ci, ctx] of contexts.entries()) {
  for (const [pi, page] of ctx.pages().entries()) {
    console.log(`\n[ctx ${ci} page ${pi}] ${page.url()}`);
    console.log(`  title: ${await page.title().catch(() => "(n/a)")}`);
  }
}

// The page that is actually on cloud.oracle.com wins; otherwise the first one.
const pages = contexts.flatMap((c) => c.pages());
const page = pages.find((p) => /oracle|cloud/i.test(p.url())) ?? pages[0];
if (!page) {
  console.log("no page open");
  await browser.close();
  process.exit(1);
}

console.log(`\n--- inspecting: ${page.url()} ---`);
await page.screenshot({ path: shot, fullPage: false });

const text = (await page.evaluate(() => document.body?.innerText ?? "")).replace(/\n{3,}/g, "\n\n");
console.log("\n--- visible text (first 3000 chars) ---");
console.log(text.slice(0, 3000));

const clickable = await page.evaluate(() =>
  [...document.querySelectorAll("button, a, [role=button], [role=menuitem], [role=tab]")]
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") ?? "",
      text: (el.innerText ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
      id: el.id || "",
      aria: el.getAttribute("aria-label") ?? "",
    }))
    .filter((e) => e.text || e.aria)
    .slice(0, 60)
);
console.log("\n--- clickable things ---");
for (const c of clickable) console.log(`  ${c.tag}${c.role ? `[${c.role}]` : ""}  "${c.text}"  ${c.aria ? `aria="${c.aria}"` : ""} ${c.id ? `#${c.id}` : ""}`);

console.log(`\nscreenshot: ${shot}`);
await browser.close();
