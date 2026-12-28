// The verdict table. Plain code decides the verdict; no model is involved.
// Rows are checked from top to bottom and the first match wins.

export type Network = "home-wifi" | "mobile-data" | "unconfirmed";

export type CheckResult = "passed" | "failed" | "couldnt-test";

// The router never reports "failed": silence may only mean we knocked on the
// wrong address, or that the browser blocked the knock.
export type RouterResult = "answered" | "couldnt-test" | "not-needed";

export type SpeedBand = "under-2" | "2-10" | "10-30" | "30-plus" | "couldnt-test";

export type Light = "red" | "green" | "off" | "cant-tell";

export type NearRouter = "yes" | "no" | "unanswered";

export type CheckResults = {
  internet: CheckResult;
  dns: CheckResult;
  speed: SpeedBand;
  router: RouterResult;
};

export type VerdictInput = {
  network: Network;
  // null when the tests were not run, which is always the case on mobile data
  checks: CheckResults | null;
  light: Light;
  nearRouter: NearRouter;
  // True when the test just before this one was slow and away from the router.
  wasSlowAway?: boolean;
};

export type VerdictCode =
  | "line-down"
  | "home-line-not-tested"
  | "check-lights"
  | "unknown"
  | "dns-problem"
  | "network-unconfirmed"
  | "speed-unknown"
  | "slow"
  | "slow-move-closer"
  | "slow-line"
  | "faster-here"
  | "weak-wifi"
  | "no-fault";

export const NETWORK_LABEL: Record<Network, string> = {
  "home-wifi": "home wifi",
  "mobile-data": "mobile data",
  unconfirmed: "network unconfirmed",
};

export const CHECK_LABEL: Record<CheckResult, string> = {
  passed: "passed",
  failed: "failed",
  "couldnt-test": "couldn't test",
};

export const ROUTER_LABEL: Record<RouterResult, string> = {
  answered: "answered",
  "couldnt-test": "couldn't test",
  "not-needed": "not needed, internet works",
};

export const SPEED_LABEL: Record<SpeedBand, string> = {
  "under-2": "under 2 Mbps",
  "2-10": "2 to 10 Mbps",
  "10-30": "10 to 30 Mbps",
  "30-plus": "30 Mbps or more",
  "couldnt-test": "couldn't test",
};

export function isSlow(speed: SpeedBand): boolean {
  return speed === "under-2" || speed === "2-10";
}

// A light only says something new when the tests couldn't reach the internet, so
// nobody is asked about it otherwise.
export function lightCanHelp({ network, checks }: Pick<VerdictInput, "network" | "checks">): boolean {
  return network === "mobile-data" || checks?.internet === "failed";
}

export function getVerdict({ network, checks, light, nearRouter, wasSlowAway }: VerdictInput): VerdictCode {
  // On mobile data the tests would describe the wrong network, so only a red
  // light can say anything about the home line.
  if (network === "mobile-data") {
    return light === "red" ? "line-down" : "home-line-not-tested";
  }

  if (!checks || checks.internet === "couldnt-test") return "unknown";

  if (checks.internet === "failed") {
    if (light === "red") return "line-down";
    // Never blame the line from tests alone unless we know which network they ran on.
    if (network === "home-wifi" && checks.router === "answered") return "line-down";
    return "check-lights";
  }

  // From here on the internet works, so a red light is noted but changes nothing.
  if (checks.dns === "failed") return "dns-problem";
  if (network === "unconfirmed") return "network-unconfirmed";
  if (checks.speed === "couldnt-test") return "speed-unknown";

  if (isSlow(checks.speed)) {
    if (nearRouter === "yes") return "slow-line";
    if (nearRouter === "no") return "slow-move-closer";
    return "slow";
  }

  // Slow away from the router, then fast beside it: the line is fine, the wifi is weak.
  if (wasSlowAway && nearRouter === "yes") return "weak-wifi";
  // Don't say all is well while the answer could still change that.
  if (wasSlowAway && nearRouter === "unanswered") return "faster-here";

  return "no-fault";
}

export type VerdictText = { headline: string; next: string };

// ARIA says these to the person, so: no technical words, and about 20 words at most.
// They only phrase the verdict. The report for the provider has its own wording.
export const VERDICT_TEXT: Record<VerdictCode, VerdictText> = {
  "line-down": {
    headline: "Your internet connection looks down. That's usually your provider's side, not your wifi.",
    next: "Check that the thin cable is pushed firmly into your router. If it is, send your provider the report.",
  },
  "home-line-not-tested": {
    headline: "I couldn't check your home internet, because this phone is using mobile data.",
    next: "Tell me about your router's lights below. If you can join your home wifi, test again.",
  },
  "check-lights": {
    headline: "This phone can't get online, and I can't tell why yet.",
    next: "Tell me about your router's lights below. If they're all off, check that it's plugged in.",
  },
  unknown: {
    headline: "I couldn't finish checking, so I don't have an answer yet.",
    next: "Keep this page open and your screen on, then test again.",
  },
  "dns-problem": {
    headline: "Your internet works, but it's having trouble finding websites.",
    next: "Turn your router off, wait 30 seconds and turn it on. If that doesn't help, send your provider the report.",
  },
  "network-unconfirmed": {
    headline: "I couldn't confirm which network you're on.",
    next: "This phone is online, but maybe not through your home wifi. Please answer the question below.",
  },
  "speed-unknown": {
    headline: "You're connected, but I couldn't measure how fast it is.",
    next: "Test again and I'll have another go.",
  },
  slow: {
    headline: "Your internet works, but it's slow where you are.",
    next: "Answer one question and I can narrow it down.",
  },
  "slow-move-closer": {
    headline: "It's slow where you are. It could be weak wifi or a slow connection.",
    next: "Stand next to your router and test again. If it's fast there, your wifi isn't reaching you well.",
  },
  "slow-line": {
    headline: "It's slow even next to your router, so weak wifi probably isn't the cause.",
    next: "Compare it with the speed you pay for. If it's much slower, send your provider the report.",
  },
  "faster-here": {
    headline: "It's faster here than in your last test.",
    next: "Answer one question and I can narrow it down.",
  },
  "weak-wifi": {
    headline: "It's fast next to your router but slow further away. Your wifi isn't reaching you well.",
    next: "Move your router into the open, up high, away from metal and the microwave. Then test again.",
  },
  "no-fault": {
    headline: "I found no problem right now. Your home internet is working.",
    next: "If only one device has trouble, it may be that device. If this comes back, test again then.",
  },
};
