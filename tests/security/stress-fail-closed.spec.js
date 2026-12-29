// TEMPORARY, removed before merge. Runs the fail-closed fixtures many times in WebKit, both
// waiting for the page's load event (the old test) and not (the fixed test), and records whether
// the page ever finished loading. This checks that the load event is what hangs.
const { test, expect } = require("@playwright/test");

const ROUNDS = 100;

async function gameFrame(page) {
  const handle = await page.locator("#game-frame").elementHandle();
  return handle.contentFrame();
}

for (let round = 0; round < ROUNDS; round++) {
  for (const fixture of ["locked-rtc", "locked-clipboard"]) {
    for (const waitUntil of ["load", "domcontentloaded"]) {
      test(`stress ${round} ${fixture} ${waitUntil}`, async ({ page, browserName }) => {
        test.skip(browserName !== "webkit", "WebKit only");
        test.setTimeout(15000);
        await page.goto(`/${fixture}/index.html`, { waitUntil, timeout: 5000 });
        await expect(page.locator("#notice")).toContainText("wasn't started");
        const frame = await gameFrame(page);
        expect(await frame.evaluate(() => typeof window.__debug)).toBe("undefined");
        expect(await frame.evaluate(() => typeof window.Save)).toBe("undefined");
        // A timeout here is the finding, not an error: it means the page never finished loading.
        const loaded = await page.waitForFunction(() => document.readyState === "complete", null, { timeout: 3000 })
          .then(() => true, () => false);
        const frameState = await frame.evaluate(() => document.readyState);
        console.log(`STRESS ${fixture} ${waitUntil} loaded=${loaded} frame=${frameState}`);
      });
    }
  }
}
