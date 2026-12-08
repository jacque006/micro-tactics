#!/usr/bin/env node
// Fails unless Chromium's renderer runs with its OS sandbox when the sandbox is requested.
//
//   node tools/check_sandbox.js
//
// tools/capture.js runs PR code in Chromium with chromiumSandbox on. If the machine can't give
// Chromium a sandbox, or a Playwright change starts adding --no-sandbox, captures would carry
// on without it. The CI and Pages capture jobs run this first, so that shows up as a failure.
// Linux only (it reads the process list), and never as root: Playwright always disables the
// sandbox for root.

"use strict";

const { execSync } = require("child_process");
const { chromium } = require("@playwright/test");

async function main() {
  if (process.getuid && process.getuid() === 0) {
    throw new Error("running as root, where Playwright always turns the sandbox off; run as a normal user");
  }
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM_EXECUTABLE || undefined,
    chromiumSandbox: true
  });
  let renderers;
  try {
    const page = await browser.newPage();
    await page.goto("about:blank");
    renderers = execSync("ps -eo args").toString().split("\n").filter((line) => line.includes("--type=renderer"));
  } finally {
    await browser.close();
  }
  if (renderers.length === 0) {
    throw new Error("found no Chromium renderer process to check");
  }
  if (renderers.some((line) => line.includes("--no-sandbox"))) {
    throw new Error("Chromium's renderer is running with --no-sandbox");
  }
  console.log("Chromium renderer is sandboxed");
}

main().catch((e) => {
  console.error("sandbox check failed: " + e.message);
  process.exit(1);
});
