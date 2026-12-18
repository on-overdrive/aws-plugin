"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const SCRIPT = readFileSync(join(__dirname, "..", "main.js"), "utf8");

/** Runs the background script on what is stored, and returns what is left. */
async function startWith(stored) {
  const overdrive = {
    ready: () => Promise.resolve(),
    commands: { register: () => undefined },
    storage: {
      get: async (key) => stored[key] ?? null,
      set: async (key, value) => {
        stored[key] = value;
      },
      delete: async (key) => {
        delete stored[key];
      },
    },
  };
  vm.runInNewContext(SCRIPT, { overdrive, console });
  await new Promise(setImmediate);
  return stored;
}

test("goes back to the favorite profile", async () => {
  const stored = await startWith({ profile: "b", favoriteProfile: "a" });
  assert.equal(stored.profile, "a");
});

test("keeps the last profile without a favorite", async () => {
  const stored = await startWith({ profile: "b", favoriteProfile: "" });
  assert.equal(stored.profile, "b");
});

test("forgets the profiles and regions read before", async () => {
  const stored = await startWith({
    session: { profiles: ["a"], regions: {} },
    resources: { key: "a|eu-west-3", services: {} },
  });
  assert.equal(stored.session, undefined);
  assert.ok(stored.resources);
});
