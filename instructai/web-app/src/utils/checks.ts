// The four tests. They run in the browser because only the user's phone is on
// their network. Nothing here decides what the results mean: see verdict.ts.

import type { CheckResults, RouterResult, SpeedBand } from "./verdict";

export type CheckName = keyof CheckResults;
export type CheckProgress = (name: CheckName, state: "running" | "done") => void;

const REACH_TIMEOUT_MS = 6000;
const ROUTER_TIMEOUT_MS = 2000;
// Chrome asks for permission first, so allow time to read and answer the prompt.
const ROUTER_PROMPT_TIMEOUT_MS = 20000;
const SPEED_TIMEOUT_MS = 8000;
const SPEED_RUNS = 3;
// Too little data to call a cut-off download a measurement.
const MIN_SPEED_BYTES = 50_000;
// How often to start a test again when the person keeps leaving the page.
const MAX_TRIES = 3;
// A phone that was just unlocked needs a moment to get back on the wifi.
const SETTLE_MS = 1500;

// Reached by number, so these work even when DNS is broken.
const INTERNET_URLS = ["https://1.1.1.1/cdn-cgi/trace", "https://8.8.8.8/"];
// The usual home router addresses, tried all at once. 192.168.29.1 is JioFiber.
const ROUTER_URLS = ["http://192.168.1.1/", "http://192.168.0.1/", "http://192.168.29.1/"];
const SPEED_URL = "/speed-test.bin";

function randomId(): string {
  return Math.random().toString(36).slice(2, 12);
}

function isHidden(): boolean {
  return document.visibilityState === "hidden";
}

function pageShown(): Promise<void> {
  return new Promise((resolve) => {
    const onChange = () => {
      if (isHidden()) return;
      document.removeEventListener("visibilitychange", onChange);
      resolve();
    };
    document.addEventListener("visibilitychange", onChange);
  });
}

// A locked phone or a switched app pauses the page, which looks like a fault. So
// wait for the person to come back and run that test again, instead of giving up.
// A good result counts either way. Returns null if they never stayed long enough.
async function uninterrupted<Result>(
  test: () => Promise<Result>,
  isGood: (result: Result) => boolean = () => false,
): Promise<Result | null> {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const wasAway = isHidden();
    if (wasAway) await pageShown();
    if (wasAway || attempt > 0) await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    let wasInterrupted = isHidden();
    const onChange = () => {
      if (isHidden()) wasInterrupted = true;
    };
    document.addEventListener("visibilitychange", onChange);
    try {
      const result = await test();
      if (!wasInterrupted || isGood(result)) return result;
    } finally {
      document.removeEventListener("visibilitychange", onChange);
    }
  }
  return null;
}

// Resolves if anything answers. We can't read the reply, and don't need to.
async function knock(url: string, timeoutMs: number): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function anyAnswers(urls: string[], timeoutMs: number): Promise<boolean> {
  try {
    await Promise.any(urls.map((url) => knock(url, timeoutMs)));
    return true;
  } catch {
    return false;
  }
}

// A new made-up name every time, so the phone can't answer from memory.
// Vercel answers any *.vercel.app name, even ones that don't exist.
function nameLookupWorks(): Promise<boolean> {
  return anyAnswers([`https://check-${randomId()}.vercel.app/`], REACH_TIMEOUT_MS);
}

async function routerTimeout(): Promise<number> {
  for (const name of ["local-network", "local-network-access"]) {
    try {
      const status = await navigator.permissions.query({ name: name as PermissionName });
      return status.state === "prompt" ? ROUTER_PROMPT_TIMEOUT_MS : ROUTER_TIMEOUT_MS;
    } catch {
      // This browser doesn't know that permission name.
    }
  }
  return ROUTER_TIMEOUT_MS;
}

async function checkRouter(): Promise<RouterResult> {
  const answered = await anyAnswers(ROUTER_URLS, await routerTimeout());
  return answered ? "answered" : "couldnt-test";
}

// Megabits per second for one download, or null if it couldn't be measured.
async function measureDownload(): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEED_TIMEOUT_MS);
  let bytes = 0;
  let startedAt = 0;
  try {
    const response = await fetch(`${SPEED_URL}?r=${randomId()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) return null;
    startedAt = performance.now();
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
    }
  } catch {
    // A slow line can run out of time. What did arrive still tells us the speed.
  } finally {
    clearTimeout(timer);
  }
  if (!startedAt || bytes < MIN_SPEED_BYTES) return null;
  const seconds = Math.max(performance.now() - startedAt, 1) / 1000;
  return (bytes * 8) / 1_000_000 / seconds;
}

export function toSpeedBand(mbps: number): SpeedBand {
  if (mbps < 2) return "under-2";
  if (mbps < 10) return "2-10";
  if (mbps < 30) return "10-30";
  return "30-plus";
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// A 1MB file is too small for an exact number, so only the band is reported.
async function checkSpeed(): Promise<SpeedBand> {
  const speeds: number[] = [];
  for (let run = 0; run < SPEED_RUNS; run++) {
    const mbps = await uninterrupted(measureDownload);
    if (mbps !== null) speeds.push(mbps);
  }
  return speeds.length ? toSpeedBand(median(speeds)) : "couldnt-test";
}

// True only when the browser itself says so. Android Chrome can tell; iPhones
// can't, and there we go by what the person said.
export function phoneReportsMobileData(): boolean {
  const { connection } = navigator as Navigator & { connection?: { type?: string } };
  return connection?.type === "cellular";
}

type Reach = { byNumber: boolean; byName: boolean };

async function reachInternet(): Promise<Reach> {
  const [byNumber, firstLookup] = await Promise.all([
    anyAnswers(INTERNET_URLS, REACH_TIMEOUT_MS),
    nameLookupWorks(),
  ]);
  // Look up a second name before calling DNS broken.
  return { byNumber, byName: firstLookup || (byNumber && (await nameLookupWorks())) };
}

export async function runChecks(onProgress: CheckProgress = () => {}): Promise<CheckResults> {
  onProgress("internet", "running");
  onProgress("dns", "running");
  const reach = await uninterrupted(reachInternet, ({ byName }) => byName);
  onProgress("internet", "done");
  onProgress("dns", "done");
  if (!reach) {
    return { internet: "couldnt-test", dns: "couldnt-test", speed: "couldnt-test", router: "couldnt-test" };
  }

  // Reaching a site by name proves the internet works too.
  if (!reach.byNumber && !reach.byName) {
    onProgress("speed", "done");
    onProgress("router", "running");
    const router = await uninterrupted(checkRouter, (result) => result === "answered");
    onProgress("router", "done");
    // With no internet there is nothing to look names up with.
    return { internet: "failed", dns: "couldnt-test", speed: "couldnt-test", router: router ?? "couldnt-test" };
  }

  onProgress("router", "done");
  onProgress("speed", "running");
  const speed = await checkSpeed();
  onProgress("speed", "done");
  return { internet: "passed", dns: reach.byName ? "passed" : "failed", speed, router: "not-needed" };
}
