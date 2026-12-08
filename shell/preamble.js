// Runs inside the sandboxed game frame, before the game's own script. It is part of the
// sandbox, not the game, so only the owner changes it.
"use strict";

// 1 and 2 remove APIs that CSP and the sandbox can't fully block. Each removal runs on its own,
// so one failure can't skip the others, and then every result is checked. If anything is still
// there, this fails closed: it stops the document, so the game's script (after this one) is
// never parsed or run, and tells the shell, which shows a notice instead of the game.
(function () {
  var failures = [];
  function attempt(label, fn) {
    try {
      fn();
    } catch (e) {
      failures.push(label + " (" + e.name + ")");
    }
  }
  function remove(target, name) {
    attempt(name, function () {
      try {
        delete target[name];
      } catch (e) {
        // Not deletable in this browser: overwrite it below instead.
      }
      if (typeof target[name] !== "undefined") {
        Object.defineProperty(target, name, { value: undefined, writable: false, configurable: false });
      }
    });
  }
  function windowNames(pattern) {
    return Object.getOwnPropertyNames(window).filter(function (n) { return pattern.test(n); });
  }
  var NETWORK = /^((webkit|moz)?RTC|WebTransport$)/;
  var CLIPBOARD = /^Clipboard/;

  // 1. Network APIs that CSP cannot block. WebRTC ignores connect-src, and no browser enforces
  //    CSP's webrtc directive yet. Game code cannot get fresh copies from a new iframe: this
  //    frame has an opaque origin, so any child frame is cross-origin to it.
  windowNames(NETWORK).forEach(function (n) { remove(window, n); });

  // 2. The clipboard. A tap is a user gesture, and some browsers (WebKit for the async API,
  //    Chrome for execCommand) let a sandboxed frame write the clipboard on one. A game could
  //    then plant a command for the player to paste. Copy and cut handlers are cut off too.
  windowNames(CLIPBOARD).forEach(function (n) { remove(window, n); });
  attempt("Navigator.prototype.clipboard", function () { delete Navigator.prototype.clipboard; });
  remove(navigator, "clipboard");
  function refuse() { return false; }
  attempt("execCommand", function () {
    Object.defineProperty(Document.prototype, "execCommand", { value: refuse, writable: false, configurable: false });
  });
  attempt("copy and cut handlers", function () {
    function block(ev) { ev.preventDefault(); ev.stopImmediatePropagation(); }
    window.addEventListener("copy", block, true);
    window.addEventListener("cut", block, true);
  });

  // Check every result, whatever the steps above reported.
  windowNames(NETWORK).concat(windowNames(CLIPBOARD)).forEach(function (n) {
    if (typeof window[n] !== "undefined") { failures.push(n + " still present"); }
  });
  if (typeof navigator.clipboard !== "undefined") { failures.push("navigator.clipboard still present"); }
  if (Document.prototype.execCommand !== refuse) { failures.push("execCommand still active"); }

  if (failures.length > 0) {
    try {
      window.parent.postMessage({ mt: "unsafe", reasons: failures.slice(0, 5) }, "*");
    } catch (e) {
      // Telling the shell is only for the notice; stopping below is what keeps the game out.
    }
    window.stop();
    throw new Error("sandbox hardening failed, so the game was not started: " + failures.join("; "));
  }
})();

// 3. Save: the game's only persistent storage, backed by the page around this frame.
//    Keys: 1-64 letters, digits, "_", "." or "-", starting with a letter or digit. Values:
//    strings (use JSON.stringify), at most 65536 characters each; at most 64 keys and 262144
//    characters in total. Save.set throws if a write breaks these limits. The shell enforces the
//    same limits again (shell/shell.js), so keep the two in step.
//    Read after `await Save.ready`. Save.persistent is false where the browser gives the page
//    no storage, so progress is lost on reload.
var Save = (function () {
  var KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
  var MAX_KEYS = 64;
  var MAX_VALUE = 65536;
  var MAX_TOTAL = 262144;
  var data = Object.create(null);
  var persistent = false;
  var inShell = window.parent !== window;

  function checkKey(key) {
    if (!KEY_RE.test(key)) {
      throw new TypeError("Save: keys are 1-64 letters, digits, '_', '.' or '-', starting with a letter or digit (got " + JSON.stringify(key.slice(0, 80)) + ")");
    }
  }

  function checkFits(key, value) {
    if (value.length > MAX_VALUE) {
      throw new RangeError("Save: a value can be at most " + MAX_VALUE + " characters (\"" + key + "\" is " + value.length + ")");
    }
    var keys = Object.keys(data);
    var total = key.length + value.length;
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== key) {
        total += keys[i].length + data[keys[i]].length;
      }
    }
    if (!(key in data) && keys.length >= MAX_KEYS) {
      throw new RangeError("Save: at most " + MAX_KEYS + " keys");
    }
    if (total > MAX_TOTAL) {
      throw new RangeError("Save: saves can be at most " + MAX_TOTAL + " characters in total");
    }
  }

  var ready = new Promise(function (resolve) {
    if (!inShell) {
      resolve();
      return;
    }
    window.addEventListener("message", function onMessage(ev) {
      if (ev.source !== window.parent || !ev.data || ev.data.mt !== "snapshot") { return; }
      window.removeEventListener("message", onMessage);
      var incoming = ev.data.data || {};
      for (var key in incoming) {
        // Writes made before the snapshot arrived win.
        if (typeof incoming[key] === "string" && !(key in data)) { data[key] = incoming[key]; }
      }
      persistent = ev.data.persistent === true;
      resolve();
    });
    window.parent.postMessage({ mt: "ready" }, "*");
  });

  function send(message) {
    if (inShell) { window.parent.postMessage(message, "*"); }
  }

  return Object.freeze({
    ready: ready,
    get persistent() { return persistent; },
    get: function (key) { return key in data ? data[key] : null; },
    set: function (key, value) {
      key = String(key);
      value = String(value);
      checkKey(key);
      checkFits(key, value);
      data[key] = value;
      send({ mt: "set", key: key, value: value });
    },
    remove: function (key) {
      key = String(key);
      checkKey(key);
      delete data[key];
      send({ mt: "remove", key: key });
    },
    keys: function () { return Object.keys(data); }
  });
})();
