// The fault report: its wording, and the last few kept on this phone.
// Reports never leave the phone unless the user copies one.

import {
  CHECK_LABEL,
  getVerdict,
  lightCanHelp,
  NETWORK_LABEL,
  ROUTER_LABEL,
  SPEED_LABEL,
  VERDICT_TEXT,
} from "./verdict";
import type { CheckResults, Light, Network, VerdictCode, VerdictInput } from "./verdict";

export type StartedWhen = "today" | "yesterday" | "2-3-days" | "longer";
export type Restarted = "no-change" | "not-yet";

export type FaultReport = VerdictInput & {
  id: string;
  testedAt: string;
  startedWhen: StartedWhen | null;
  restarted: Restarted | null;
  // Typed by the person: a web page can't read it from the phone.
  wifiName?: string;
};

const LIGHT_LABEL: Record<Light, string> = {
  red: "red light showing",
  green: "green, no red light",
  off: "lights are off",
  "cant-tell": "couldn't tell",
};

// Written for the provider, so it states the fault rather than giving advice.
const FAULT_LINE: Record<VerdictCode, string> = {
  "line-down": "Internet line looks down",
  "home-line-not-tested": "Home line not tested",
  "check-lights": "No internet, cause not confirmed",
  unknown: "Test not completed",
  "dns-problem": "Internet works, but website names are not found (DNS)",
  "network-unconfirmed": "Internet works, but home wifi not confirmed",
  "speed-unknown": "Connected, speed not measured",
  slow: "Slow internet",
  "slow-move-closer": "Slow internet away from the router, not yet tested next to it",
  "slow-line": "Slow internet even next to the router",
  "faster-here": "Fast now, but slow in the test before this one",
  "weak-wifi": "Fast next to the router, slow away from it (weak wifi)",
  "no-fault": "No fault found at the time of this test",
};

const PROVIDER_CAN_FIX: VerdictCode[] = ["line-down", "slow-line", "dns-problem"];

// Whether sending the report is the thing to do next.
export function isForProvider(report: FaultReport): boolean {
  return PROVIDER_CAN_FIX.includes(getVerdict(report));
}

// Two tests only say something together if they are from the same visit.
const SAME_VISIT_MS = 60 * 60 * 1000;

export function newReport(
  network: Network,
  checks: CheckResults | null,
  previous: FaultReport | undefined,
): FaultReport {
  const now = Date.now();
  return {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    testedAt: new Date(now).toISOString(),
    network,
    checks,
    light: "cant-tell",
    nearRouter: "unanswered",
    wasSlowAway:
      previous !== undefined &&
      getVerdict(previous) === "slow-move-closer" &&
      now - Date.parse(previous.testedAt) < SAME_VISIT_MS,
    startedWhen: null,
    restarted: null,
    wifiName: previous?.wifiName,
  };
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(date: Date): string {
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  return `${formatDate(date)}, ${time}`;
}

function startedText({ startedWhen, testedAt }: FaultReport): string | null {
  const day = new Date(testedAt);
  if (startedWhen === "today") return formatDate(day);
  if (startedWhen === "yesterday") {
    day.setDate(day.getDate() - 1);
    return formatDate(day);
  }
  if (startedWhen === "2-3-days") return "2 to 3 days before this test";
  if (startedWhen === "longer") return "more than 3 days before this test";
  return null;
}

const RESTARTED_LABEL: Record<Restarted, string> = {
  "no-change": "yes, no change",
  "not-yet": "not yet",
};

// Only says what is known, so there is nothing left to fill in before sending it.
export function buildReportText(report: FaultReport): string {
  const { checks, network, light, nearRouter, restarted } = report;
  const code = getVerdict(report);
  const started = startedText(report);
  const wifiName = network === "home-wifi" ? report.wifiName?.trim() : undefined;

  const answers: string[] = [];
  if (started) answers.push(`Started: ${started}`);
  if (restarted) answers.push(`Router restarted: ${RESTARTED_LABEL[restarted]}`);
  if (lightCanHelp(report) && light !== "cant-tell") answers.push(`Router lights: ${LIGHT_LABEL[light]}`);
  if (answers.length) answers.push("");

  const lines = [
    "*Broadband fault report*",
    FAULT_LINE[code],
    "",
    ...answers,
    `Checked: ${formatDateTime(new Date(report.testedAt))}`,
    `Phone was on: ${NETWORK_LABEL[network]}${wifiName ? ` "${wifiName}"` : ""}`,
  ];

  if (checks) {
    const offline = checks.internet === "failed";
    lines.push(
      `Internet: ${CHECK_LABEL[checks.internet]}`,
      `DNS: ${offline ? "not tested, no internet" : CHECK_LABEL[checks.dns]}`,
      `Speed: ${offline ? "not tested, no internet" : SPEED_LABEL[checks.speed]}`,
    );
    if (checks.router !== "not-needed") lines.push(`Router: ${ROUTER_LABEL[checks.router]}`);
  } else {
    lines.push("Connection tests: not run, they would describe the mobile network");
  }
  if (nearRouter !== "unanswered") {
    lines.push(`Next to the router: ${nearRouter}`);
  }

  // The phone number finds the account, so nobody has to look up a customer ID.
  if (isForProvider(report)) {
    lines.push("", "Please find my account with this phone number, check this, and send me the complaint number.");
  }
  return lines.join("\n");
}

export function reportHeadline(report: FaultReport): string {
  return VERDICT_TEXT[getVerdict(report)].headline;
}

// --- Saved on this phone ---

const STORAGE_KEY = "instructai.reports.v1";
export const MAX_SAVED_REPORTS = 5;
const NONE: FaultReport[] = [];

const listeners = new Set<() => void>();
let saved: FaultReport[] | null = null;

function isKey(labels: object, value: unknown): boolean {
  return typeof value === "string" && Object.hasOwn(labels, value);
}

function looksLikeChecks(checks: CheckResults | undefined): boolean {
  return (
    isKey(CHECK_LABEL, checks?.internet) &&
    isKey(CHECK_LABEL, checks?.dns) &&
    isKey(SPEED_LABEL, checks?.speed) &&
    isKey(ROUTER_LABEL, checks?.router)
  );
}

// A half-damaged report is dropped rather than shown with gaps in it.
function looksLikeReport(value: unknown): value is FaultReport {
  const report = (value ?? {}) as Partial<FaultReport>;
  return (
    typeof report.id === "string" &&
    !Number.isNaN(Date.parse(report.testedAt ?? "")) &&
    isKey(NETWORK_LABEL, report.network) &&
    isKey(LIGHT_LABEL, report.light) &&
    ["yes", "no", "unanswered"].includes(report.nearRouter ?? "") &&
    ["string", "undefined"].includes(typeof report.wifiName) &&
    (report.checks === null ? report.network === "mobile-data" : looksLikeChecks(report.checks))
  );
}

// Storage can be full, blocked or edited, and none of that may break the page.
export function getSavedReports(): FaultReport[] {
  if (saved) return saved;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    saved = Array.isArray(parsed) ? parsed.filter(looksLikeReport).slice(0, MAX_SAVED_REPORTS) : NONE;
  } catch {
    saved = NONE;
  }
  return saved;
}

export function getServerReports(): FaultReport[] {
  return NONE;
}

export function subscribeToReports(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function store(reports: FaultReport[]) {
  saved = reports;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(reports));
  } catch {
    // Still shown for this visit, just not kept.
  }
  listeners.forEach((listener) => listener());
}

// Newest first. Saving the same report again updates it in place.
export function saveReport(report: FaultReport) {
  const reports = getSavedReports();
  const isKnown = reports.some(({ id }) => id === report.id);
  store(
    isKnown
      ? reports.map((existing) => (existing.id === report.id ? report : existing))
      : [report, ...reports].slice(0, MAX_SAVED_REPORTS),
  );
}

export function deleteReport(id: string) {
  store(getSavedReports().filter((report) => report.id !== id));
}
