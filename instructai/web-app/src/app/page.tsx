"use client";

import { useEffect, useRef, useState } from "react";
import { CallScreen } from "@/src/components/call-screen";
import { ChoiceButtons } from "@/src/components/choice-buttons";
import { FaultReportCard, SavedReports, useSavedReports } from "@/src/components/fault-report";
import { PillButton } from "@/src/components/pill-button";
import { phoneReportsMobileData, runChecks } from "@/src/utils/checks";
import type { CheckName } from "@/src/utils/checks";
import { deleteReport, formatDateTime, saveReport } from "@/src/utils/report";
import type { FaultReport } from "@/src/utils/report";
import {
  CHECK_LABEL,
  getVerdict,
  isSlow,
  NETWORK_LABEL,
  ROUTER_LABEL,
  SPEED_LABEL,
  VERDICT_TEXT,
} from "@/src/utils/verdict";
import type { CheckResults, Light, NearRouter, Network } from "@/src/utils/verdict";

// "latest" shows the newest report, or the question when there isn't one yet.
type Step = "latest" | "question" | "testing" | "calling";
// The free server sleeps when idle, so wake it while the person is still reading.
function wakeCallServer() {
  const url = process.env.NEXT_PUBLIC_BACKEND_WS_URL;
  if (!url) return;
  fetch(new URL("/", url.replace(/^ws/, "http")), { mode: "no-cors", cache: "no-store" }).catch(() => {});
}

type Progress = Partial<Record<CheckName, "running" | "done">>;

const NETWORK_OPTIONS: { value: Network; label: string }[] = [
  { value: "home-wifi", label: "Yes, I'm on my home wifi" },
  { value: "mobile-data", label: "No, I'm on mobile data" },
  { value: "unconfirmed", label: "Not sure" },
];

const LIGHT_OPTIONS: { value: Light; label: string }[] = [
  { value: "red", label: "Red" },
  { value: "green", label: "Green" },
  { value: "off", label: "Off" },
  { value: "cant-tell", label: "Can't tell" },
];

const NEAR_OPTIONS: { value: NearRouter; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

const WIFI_SYMBOL_OPTIONS: { value: "yes" | "no"; label: string }[] = [
  { value: "yes", label: "Yes, test again" },
  { value: "no", label: "No" },
];

const TESTING_ROWS: { name: CheckName; label: string }[] = [
  { name: "internet", label: "Reaching the internet" },
  { name: "dns", label: "Finding a website by name" },
  { name: "speed", label: "Measuring the speed" },
];

function ResultRows({ network, checks }: { network: Network; checks: CheckResults | null }) {
  const offline = checks?.internet === "failed";
  const rows = [["Phone was on", NETWORK_LABEL[network]]];
  if (checks) {
    rows.push(
      ["Internet", CHECK_LABEL[checks.internet]],
      ["Website names (DNS)", offline ? "not tested" : CHECK_LABEL[checks.dns]],
      ["Speed", offline ? "not tested" : SPEED_LABEL[checks.speed]],
    );
    if (checks.router !== "not-needed") rows.push(["Router", ROUTER_LABEL[checks.router]]);
  }
  return (
    <dl className="mt-5 divide-y divide-gray-200 border-t border-gray-200">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-2.5">
          <dt className="text-gray-600">{label}</dt>
          <dd className="text-right font-medium text-gray-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function HomePage() {
  const [step, setStep] = useState<Step>("latest");
  const [network, setNetwork] = useState<Network | null>(null);
  const [progress, setProgress] = useState<Progress>({});
  const [needsAnswer, setNeedsAnswer] = useState(false);
  // The newest report is the result on screen, so it survives closing the page.
  const report = useSavedReports().at(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isFirstRender = useRef(true);

  const [callNotice, setCallNotice] = useState<string>();

  useEffect(wakeCallServer, []);

  // Each step replaces the last, so bring the reader back to the top of it.
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    window.scrollTo(0, 0);
    headingRef.current?.focus();
  }, [step]);

  const chooseNetwork = (chosen: Network) => {
    setNetwork(chosen);
    setNeedsAnswer(false);
  };

  const start = async (chosen: Network) => {
    chooseNetwork(chosen);
    let confirmed = chosen;
    let checks: CheckResults | null = null;
    // On mobile data the tests would describe the wrong network.
    if (chosen !== "mobile-data") {
      let onMobileData = phoneReportsMobileData();
      setProgress({});
      setStep("testing");
      checks = await runChecks((name, state) => setProgress((current) => ({ ...current, [name]: state })));
      // Phones can switch networks by themselves, so look again at the end.
      onMobileData ||= phoneReportsMobileData();
      if (onMobileData) confirmed = "unconfirmed";
    }
    const finished: FaultReport = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      testedAt: new Date().toISOString(),
      network: confirmed,
      checks,
      light: "cant-tell",
      nearRouter: "unanswered",
      startedWhen: null,
      restarted: null,
    };
    saveReport(finished);
    setStep("latest");
  };

  const updateReport = (change: Partial<FaultReport>) => {
    if (report) saveReport({ ...report, ...change });
  };

  const verdictCode = report && getVerdict(report);
  const verdict = verdictCode && VERDICT_TEXT[verdictCode];
  const asksIfNearRouter =
    report?.network === "home-wifi" &&
    report.checks?.internet === "passed" &&
    report.checks.dns !== "failed" &&
    isSlow(report.checks.speed);

  if (step === "calling") {
    return (
      <CallScreen
        verdict={verdictCode}
        onEnd={(notice) => {
          setCallNotice(notice);
          setStep("latest");
        }}
      />
    );
  }

  return (
    <main className="min-h-dvh bg-gray-50 px-4 py-8 font-sans text-base text-gray-900">
      <div className="mx-auto max-w-md space-y-4">
        {(step === "question" || (step === "latest" && !report)) && (
          <>
            <section className="rounded-3xl bg-white p-5 shadow-sm">
              <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold outline-none">
                Is it your wifi or your provider?
              </h1>
              <p className="mb-6 mt-2 text-gray-600">
                Test your home internet from this phone. It usually takes under a minute.
              </p>
              <ChoiceButtons
                question="Are you on your home wifi?"
                hint="Look for the wifi symbol at the top of your phone."
                options={NETWORK_OPTIONS}
                selected={network}
                onSelect={chooseNetwork}
                columns={1}
                reminder={needsAnswer ? "Please pick one first." : undefined}
              />
              <button
                type="button"
                onClick={() => (network ? start(network) : setNeedsAnswer(true))}
                className="mt-6 min-h-14 w-full touch-manipulation rounded-xl bg-black px-4 text-lg font-semibold text-white hover:bg-gray-800"
              >
                Check my wifi
              </button>
              {network !== "mobile-data" && (
                <p className="mt-3 text-sm text-gray-600">The speed test downloads about 3MB.</p>
              )}
            </section>
            <SavedReports />
          </>
        )}

        {step === "testing" && (
          <section className="rounded-3xl bg-white p-5 shadow-sm">
            <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold outline-none">
              Testing your internet
            </h1>
            <p className="mt-2 text-gray-600">Keep this page open and the screen on.</p>
            <ul className="mt-5 space-y-4" aria-live="polite">
              {TESTING_ROWS.map(({ name, label }) => (
                <li key={name} className="flex justify-between gap-4">
                  <span>{label}</span>
                  <span className={progress[name] === "running" ? "font-medium text-indigo-700" : "text-gray-600"}>
                    {progress[name] === "done" ? "Done" : progress[name] === "running" ? "Testing" : "Waiting"}
                  </span>
                </li>
              ))}
            </ul>
            {progress.router === "running" && (
              <p className="mt-5 rounded-xl bg-indigo-50 p-3 text-indigo-900">
                Trying to reach your router. If your browser asks to connect to devices on your local network, tap Allow.
              </p>
            )}
          </section>
        )}

        {step === "latest" && report && verdict && (
          <>
            <section className="rounded-3xl bg-white p-5 shadow-sm">
              <div aria-live="polite">
                <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold leading-8 outline-none">
                  {verdict.headline}
                </h1>
                <p className="mt-3 text-gray-700">{verdict.next}</p>
              </div>
              <p className="mt-3 text-gray-600">Tested {formatDateTime(new Date(report.testedAt))}</p>
              <ResultRows network={report.network} checks={report.checks} />
              <div className="mt-6 space-y-6">
                {report.network === "unconfirmed" && (
                  <ChoiceButtons
                    question="Can you see the wifi symbol at the top of your phone?"
                    options={WIFI_SYMBOL_OPTIONS}
                    selected={null}
                    onSelect={(answer) =>
                      answer === "yes"
                        ? start("home-wifi")
                        : updateReport({ network: "mobile-data", checks: null })
                    }
                  />
                )}
                <ChoiceButtons
                  question="Is any light on your router red?"
                  options={LIGHT_OPTIONS}
                  selected={report.light}
                  onSelect={(light) => updateReport({ light })}
                />
                {asksIfNearRouter && (
                  <ChoiceButtons
                    question="Are you next to the router?"
                    options={NEAR_OPTIONS}
                    selected={report.nearRouter}
                    onSelect={(nearRouter) => updateReport({ nearRouter })}
                  />
                )}
              </div>
              <button
                type="button"
                onClick={() => setStep("question")}
                className="mt-6 min-h-12 w-full touch-manipulation rounded-xl border border-indigo-600 px-4 font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                Test again
              </button>
            </section>
            <p role="status" className="font-medium">{callNotice}</p>
            <PillButton
              variant="secondary"
              onClick={() => {
                setCallNotice(undefined);
                setStep("calling");
              }}
            >
              Talk to ARIA
            </PillButton>
            <FaultReportCard
              key={report.id}
              report={report}
              onChange={updateReport}
              onDelete={() => {
                deleteReport(report.id);
                setStep("question");
              }}
            />
            <SavedReports hideId={report.id} />
          </>
        )}
      </div>
    </main>
  );
}
