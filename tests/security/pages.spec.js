// Owner only. The capture job runs untrusted PR code in a browser, so tools/pages.py publish
// treats everything it produced as untrusted data: only real PNG/GIF files with expected names
// and sizes reach the site.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");

test.skip(({ browserName }) => browserName !== "chromium", "publish checks need no browser; run them once");

function png(width, height) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.alloc(1))),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function gif(width, height) {
  const b = Buffer.alloc(13);
  b.write("GIF89a", 0);
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  return Buffer.concat([b, Buffer.from([0x3b])]);
}

test("publish copies only valid media and reports the rest", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-publish-"));
  const site = path.join(dir, "site");
  const media = path.join(dir, "media");
  fs.mkdirSync(path.join(site, "pr", "7"), { recursive: true });
  fs.writeFileSync(path.join(site, "index.html"), "main");
  fs.writeFileSync(path.join(site, "pr", "7", "index.html"), "pr");
  const sha = "a".repeat(40);
  const manifest = path.join(dir, "manifest.json");
  fs.writeFileSync(manifest, JSON.stringify({ prs: [{ number: 7, sha, status: "built", shots: [], gif: false }] }));

  // main: one good shot, one HTML file pretending to be a PNG, one huge PNG, and a stray script.
  const m = path.join(media, "main");
  fs.mkdirSync(m, { recursive: true });
  fs.writeFileSync(path.join(m, "good.png"), png(256, 240));
  fs.writeFileSync(path.join(m, "fake.png"), "<html><script>alert(1)</script></html>");
  fs.writeFileSync(path.join(m, "huge.png"), png(100000, 10));
  fs.writeFileSync(path.join(m, "capture.gif"), gif(256, 240));
  fs.writeFileSync(path.join(m, "evil.js"), "alert(1)");
  fs.writeFileSync(path.join(m, "manifest.json"), JSON.stringify({ shots: ["good", "fake", "huge", "../escape"], gif: true }));
  // PR 7: the capture failed.
  fs.mkdirSync(path.join(media, "pr-7"), { recursive: true });
  fs.writeFileSync(path.join(media, "pr-7", "error.txt"), "boom ``` <!-- x -->");

  const out = path.join(dir, "final.json");
  const r = spawnSync("python3", [path.join(ROOT, "tools", "pages.py"), "publish", "--site", site, "--media", media,
    "--manifest-in", manifest, "--manifest", out], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);

  expect(fs.readdirSync(path.join(site, "media")).sort()).toEqual(["capture.gif", "good.png"]);
  expect(fs.existsSync(path.join(site, "pr", "7", "media"))).toBe(false);
  const entry = JSON.parse(fs.readFileSync(out, "utf8")).prs[0];
  expect(entry).toMatchObject({ number: 7, shots: [], gif: false });
  expect(entry.capture_error).toContain("boom");
  expect(entry.capture_error).not.toContain("```");
});
