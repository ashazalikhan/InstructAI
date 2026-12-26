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

export function getVerdict({ network, checks, light, nearRouter }: VerdictInput): VerdictCode {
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

  return "no-fault";
}

export type VerdictText = { headline: string; next: string };

export const VERDICT_TEXT: Record<VerdictCode, VerdictText> = {
  "line-down": {
    headline: "Your internet line looks down. This is probably your provider's side, not your wifi.",
    next: "Check that the thin fibre cable is pushed in firmly at the router. If it is, report the fault to your provider.",
  },
  "home-line-not-tested": {
    headline: "Your home internet wasn't tested, because this phone is on mobile data.",
    next: "Look at your router and tell us about its lights below. If you can join your home wifi, do that and test again.",
  },
  "check-lights": {
    headline: "This phone can't reach the internet, but we can't tell why yet.",
    next: "Look at your router and tell us about its lights below. If they are all off, check that it has power.",
  },
  unknown: {
    headline: "We couldn't finish the test, so there is no answer yet.",
    next: "Keep this page open and the screen on, then test again.",
  },
  "dns-problem": {
    headline: "The internet works, but website names aren't being found.",
    next: "Restart your router and test again. If it keeps happening, tell your provider that DNS lookups are failing.",
  },
  "network-unconfirmed": {
    headline: "The internet works on this phone, but we don't know if that's your home wifi.",
    next: "Look for the wifi symbol at the top of your phone. If you see it, choose home wifi and test again.",
  },
  "speed-unknown": {
    headline: "Your internet is connected, but we couldn't measure its speed.",
    next: "Test again to measure the speed.",
  },
  slow: {
    headline: "Your internet works, but it's slow where you are.",
    next: "Tell us below if you're next to the router, so we can tell weak wifi from a slow line.",
  },
  "slow-move-closer": {
    headline: "It's slow where you are. That could be weak wifi or a slow line.",
    next: "Stand next to the router and test again. If it's fast there, the wifi signal is the problem.",
  },
  "slow-line": {
    headline: "It's slow even next to the router, so weak wifi probably isn't the cause.",
    next: "Compare the speed with the plan you pay for. If it's well below that, report it to your provider.",
  },
  "no-fault": {
    headline: "No fault found right now. Your home internet is working.",
    next: "If one device still has trouble, the problem may be that device. If the fault comes and goes, test again when it happens.",
  },
};
