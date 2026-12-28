// Run with: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { getVerdict, lightCanHelp, VERDICT_TEXT } from "./verdict.ts";
import { median, toSpeedBand } from "./checks.ts";

const good = { internet: "passed", dns: "passed", speed: "30-plus", router: "not-needed" };
const offline = { internet: "failed", dns: "couldnt-test", speed: "couldnt-test", router: "couldnt-test" };

function verdict({ checks = good, ...rest } = {}) {
  return getVerdict({ network: "home-wifi", light: "cant-tell", nearRouter: "unanswered", checks, ...rest });
}

const rows = [
  ["mobile data", { network: "mobile-data", checks: null }, "home-line-not-tested"],
  ["mobile data, red light", { network: "mobile-data", checks: null, light: "red" }, "line-down"],
  ["mobile data, green light", { network: "mobile-data", checks: null, light: "green" }, "home-line-not-tested"],
  ["offline, red light", { checks: offline, light: "red" }, "line-down"],
  ["offline, router answers", { checks: { ...offline, router: "answered" } }, "line-down"],
  ["offline, router couldn't be tested", { checks: offline }, "check-lights"],
  ["offline, green light", { checks: offline, light: "green" }, "check-lights"],
  ["offline, lights off", { checks: offline, light: "off" }, "check-lights"],
  ["internet couldn't be tested", { checks: { ...offline, internet: "couldnt-test" } }, "unknown"],
  ["tests missing", { checks: null }, "unknown"],
  ["DNS fails", { checks: { ...good, dns: "failed" } }, "dns-problem"],
  ["DNS fails and slow", { checks: { ...good, dns: "failed", speed: "under-2" } }, "dns-problem"],
  ["speed couldn't be tested", { checks: { ...good, speed: "couldnt-test" } }, "speed-unknown"],
  ["slow, place not answered", { checks: { ...good, speed: "2-10" } }, "slow"],
  ["slow, away from router", { checks: { ...good, speed: "2-10" }, nearRouter: "no" }, "slow-move-closer"],
  ["slow, next to router", { checks: { ...good, speed: "under-2" }, nearRouter: "yes" }, "slow-line"],
  ["fast by the router, after slow away from it", { wasSlowAway: true, nearRouter: "yes" }, "weak-wifi"],
  ["fast after slow, place not answered", { wasSlowAway: true }, "faster-here"],
  ["fast after slow, still away from router", { wasSlowAway: true, nearRouter: "no" }, "no-fault"],
  ["fast by the router, no slow test before", { nearRouter: "yes" }, "no-fault"],
  ["slow by the router too", { wasSlowAway: true, nearRouter: "yes", checks: { ...good, speed: "2-10" } }, "slow-line"],
  ["unconfirmed network never says weak wifi", { network: "unconfirmed", wasSlowAway: true, nearRouter: "yes" }, "network-unconfirmed"],
  ["fast", {}, "no-fault"],
  ["10 to 30 is not slow", { checks: { ...good, speed: "10-30" } }, "no-fault"],
  ["fast, red light is only noted", { light: "red" }, "no-fault"],
  ["unconfirmed, works", { network: "unconfirmed" }, "network-unconfirmed"],
  ["unconfirmed, works, red light", { network: "unconfirmed", light: "red" }, "network-unconfirmed"],
  ["unconfirmed, slow by router", { network: "unconfirmed", checks: { ...good, speed: "under-2" }, nearRouter: "yes" }, "network-unconfirmed"],
  ["unconfirmed, offline, router answers", { network: "unconfirmed", checks: { ...offline, router: "answered" } }, "check-lights"],
  ["unconfirmed, offline, red light", { network: "unconfirmed", checks: offline, light: "red" }, "line-down"],
];

for (const [name, input, expected] of rows) {
  test(name, () => assert.equal(verdict(input), expected));
}

test("every verdict is reached by a row, and has its own words", () => {
  const reached = new Set(rows.map(([, , expected]) => expected));
  assert.deepEqual([...reached].sort(), Object.keys(VERDICT_TEXT).sort());
});

test("the light is only asked about when it can change the answer", () => {
  assert.equal(lightCanHelp({ network: "mobile-data", checks: null }), true);
  assert.equal(lightCanHelp({ network: "home-wifi", checks: offline }), true);
  assert.equal(lightCanHelp({ network: "home-wifi", checks: { ...offline, internet: "passed" } }), false);
});

test("an unconfirmed network only blames the line when a light is red", () => {
  for (const internet of ["passed", "failed", "couldnt-test"])
    for (const dns of ["passed", "failed", "couldnt-test"])
      for (const speed of ["under-2", "2-10", "10-30", "30-plus", "couldnt-test"])
        for (const router of ["answered", "couldnt-test", "not-needed"])
          for (const light of ["green", "off", "cant-tell"])
            for (const nearRouter of ["yes", "no", "unanswered"]) {
              const code = getVerdict({ network: "unconfirmed", checks: { internet, dns, speed, router }, light, nearRouter });
              assert.ok(code !== "line-down" && code !== "slow-line", code);
            }
});

test("speed bands", () => {
  assert.deepEqual([1.9, 2, 9.9, 10, 29.9, 30].map(toSpeedBand), ["under-2", "2-10", "2-10", "10-30", "10-30", "30-plus"]);
});

test("median ignores one odd reading", () => {
  assert.equal(median([40, 1, 35]), 35);
  assert.equal(median([4, 8]), 6);
});
