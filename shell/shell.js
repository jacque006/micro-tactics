// Runs in the outer page. It is the only code that touches real storage: the game runs in a
// sandboxed frame with an opaque origin and asks for saves over postMessage (see preamble.js).
"use strict";
(function () {
  var frame = document.getElementById("game-frame");
  var prefix = "mt:" + frame.getAttribute("data-namespace") + ":";
  var KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
  var MAX_KEYS = 64;
  var MAX_VALUE = 65536;   // characters per value
  var MAX_TOTAL = 262144;  // characters across all of this game's values
  // These limits match Save's in preamble.js; keep the two in step.

  function warn(message) {
    console.warn("Micro Tactics saves: " + message);
  }

  // localStorage throws when this page is itself sandboxed or storage is disabled.
  // Saves then last only as long as the page.
  var store = null;
  try {
    store = window.localStorage;
    store.setItem(prefix + "probe", "1");
    store.removeItem(prefix + "probe");
  } catch (e) {
    store = null;
    warn("no storage on this page (" + e.name + "), so saves last until it closes.");
  }
  var memory = Object.create(null);

  function readAll() {
    var out = Object.create(null);
    if (!store) {
      for (var k in memory) { out[k] = memory[k]; }
      return out;
    }
    for (var i = 0; i < store.length; i++) {
      var full = store.key(i);
      if (full.indexOf(prefix) !== 0) { continue; }
      var key = full.slice(prefix.length);
      if (KEY_RE.test(key)) { out[key] = store.getItem(full); }
    }
    return out;
  }

  function fits(data) {
    var keys = Object.keys(data);
    var total = 0;
    for (var i = 0; i < keys.length; i++) { total += keys[i].length + data[keys[i]].length; }
    return keys.length <= MAX_KEYS && total <= MAX_TOTAL;
  }

  function write(key, value) {
    var data = readAll();
    if (value === null) { delete data[key]; }
    else { data[key] = value; }
    if (!fits(data)) {
      warn("dropped a write to \"" + key + "\": over " + MAX_KEYS + " keys or " + MAX_TOTAL + " characters in total.");
      return;
    }
    if (!store) {
      if (value === null) { delete memory[key]; }
      else { memory[key] = value; }
      return;
    }
    try {
      if (value === null) { store.removeItem(prefix + key); }
      else { store.setItem(prefix + key, value); }
    } catch (e) {
      // Usually the browser's storage quota. The game keeps its in-memory copy for this session.
      warn("the browser refused to store \"" + key + "\" (" + e.name + ").");
    }
  }

  window.addEventListener("message", function (ev) {
    // Only the frame this page created may talk to the bridge.
    if (ev.source !== frame.contentWindow) { return; }
    var m = ev.data;
    if (!m || typeof m !== "object") { return; }
    var validKey = typeof m.key === "string" && KEY_RE.test(m.key);
    if (m.mt === "unsafe") {
      // The frame couldn't remove an API it must (see preamble.js) and stopped before the game.
      warn("not started, the sandbox couldn't be fully set up: " + String(m.reasons).slice(0, 300));
      var notice = document.createElement("p");
      notice.id = "notice";
      notice.textContent = "This browser couldn't set up the game's sandbox completely, so the game wasn't started.";
      // Keep the stopped frame, hidden: its document never ran the game and can't now.
      frame.style.display = "none";
      frame.parentNode.insertBefore(notice, frame);
      return;
    }
    if (m.mt === "ready") {
      var snapshot = readAll();
      var plain = {};
      for (var k in snapshot) { plain[k] = snapshot[k]; }
      frame.contentWindow.postMessage({ mt: "snapshot", data: plain, persistent: store !== null }, "*");
    } else if (m.mt === "set" && validKey && typeof m.value === "string" && m.value.length <= MAX_VALUE) {
      write(m.key, m.value);
    } else if (m.mt === "remove" && validKey) {
      write(m.key, null);
    } else {
      // Save checks all of this first, so this means the game skipped Save.
      warn("refused a malformed " + JSON.stringify(String(m.mt).slice(0, 20)) + " message from the game.");
    }
  });
})();
