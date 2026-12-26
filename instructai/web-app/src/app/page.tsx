"use client";

import { useEffect, useRef, useState } from "react";
import { AriaSheet } from "@/src/components/aria-sheet";
import { CallScreen } from "@/src/components/call-screen";
import { ChoiceButtons } from "@/src/components/choice-buttons";
import { ReportCard, SavedReports, useSavedReports } from "@/src/components/fault-report";
import { PillButton } from "@/src/components/pill-button";
import { RouterDrawing } from "@/src/components/router-drawing";
import { phoneReportsMobileData, runChecks } from "@/src/utils/checks";
import type { CheckName } from "@/src/utils/checks";
import { deleteReport, formatDateTime, saveReport } from "@/src/utils/report";
import type { FaultReport } from "@/src/utils/report";
import { getVerdict, isSlow, VERDICT_TEXT } from "@/src/utils/verdict";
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
  { name: "dns", label: "Finding websites" },
  { name: "speed", label: "Measuring your speed" },
];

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

  const goToQuestion = () => setStep("question");
  const talkToAria = () => {
    setCallNotice(undefined);
    setStep("calling");
  };

  if (step === "latest" && !report) {
    return (
      <main className="flex min-h-dvh flex-col bg-page px-6 pb-28 pt-5 text-lg text-gray-900">
        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col">
          <p className="font-semibold">InstructAI</p>
          <div className="relative my-4 max-h-80 min-h-28 flex-1">
            <RouterDrawing className="absolute inset-0 size-full" />
          </div>
          <h1 ref={headingRef} tabIndex={-1} className="text-[40px] font-semibold leading-[1.05] tracking-[-0.035em] outline-none">
            Is it your wifi or your provider?
          </h1>
          <p className="mb-5 mt-3 text-gray-600">
            I&apos;m ARIA. Answer a question or two and I&apos;ll help you find out what&apos;s wrong.
          </p>
          <PillButton onClick={goToQuestion}>Get started</PillButton>
        </div>
        <AriaSheet hasResult={false} onCheck={goToQuestion} onTalk={talkToAria} />
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-page px-4 pb-32 pt-4 text-lg text-gray-900 sm:pt-12">
      <div className="mx-auto max-w-[420px] space-y-3">
        {step === "question" && (
          <>
            <section className="rounded-[28px] bg-white p-6">
              <h1 ref={headingRef} tabIndex={-1} className="sr-only">
                Check my wifi
              </h1>
              <ChoiceButtons
                question="Are you on your home wifi?"
                hint="Look for the wifi symbol at the top of your phone."
                options={NETWORK_OPTIONS}
                selected={network}
                onSelect={chooseNetwork}
                columns={1}
                size="title"
                reminder={needsAnswer ? "Please pick one first." : undefined}
              />
              <div className="mt-6">
                <PillButton onClick={() => (network ? start(network) : setNeedsAnswer(true))}>Check my wifi</PillButton>
              </div>
              {network !== "mobile-data" && (
                <p className="mt-3 text-center text-gray-600">Uses about 3MB of data.</p>
              )}
            </section>
            <SavedReports />
          </>
        )}

        {step === "testing" && (
          <section className="rounded-[28px] bg-white p-6">
            <h1 ref={headingRef} tabIndex={-1} className="text-[28px] font-semibold leading-tight tracking-tight outline-none">
              Checking your wifi
            </h1>
            <p className="mt-2 text-gray-600">Keep this page open and the screen on.</p>
            <ul className="mt-4 divide-y divide-gray-200" aria-live="polite">
              {TESTING_ROWS.map(({ name, label }) => {
                const state = progress[name];
                return (
                  <li key={name} className="flex min-h-14 items-center gap-4">
                    <span
                      aria-hidden="true"
                      className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${
                        state === "done" ? "border-black bg-black" : state === "running" ? "border-black" : "border-gray-300"
                      }`}
                    >
                      {state === "done" && (
                        <svg viewBox="0 0 16 16" className="size-4 fill-none stroke-white stroke-2">
                          <path d="M3.5 8.5l3 3 6-7" />
                        </svg>
                      )}
                      {state === "running" && <span className="size-2.5 animate-pulse rounded-full bg-black" />}
                    </span>
                    <span className={state ? "font-medium" : "text-gray-600"}>{label}</span>
                    <span className="sr-only">{state === "done" ? "done" : state === "running" ? "checking now" : "waiting"}</span>
                  </li>
                );
              })}
            </ul>
            {progress.router === "running" && (
              <p className="mt-4 rounded-2xl bg-page p-4">
                Looking for your router. If your phone asks about devices on your network, tap Allow.
              </p>
            )}
          </section>
        )}

        {step === "latest" && report && verdict && (
          <>
            {callNotice && (
              <p role="status" className="rounded-[28px] bg-white px-6 py-4 font-medium">
                {callNotice}
              </p>
            )}
            <section className="space-y-5 rounded-[28px] bg-white p-6">
              <div aria-live="polite">
                <h1 ref={headingRef} tabIndex={-1} className="text-[26px] font-semibold leading-[1.15] tracking-tight outline-none">
                  {verdict.headline}
                </h1>
                <p className="mt-3 text-gray-700">{verdict.next}</p>
              </div>
              {report.network === "unconfirmed" && (
                <ChoiceButtons
                  question="Can you see the wifi symbol at the top of your phone?"
                  options={WIFI_SYMBOL_OPTIONS}
                  selected={null}
                  onSelect={(answer) =>
                    answer === "yes" ? start("home-wifi") : updateReport({ network: "mobile-data", checks: null })
                  }
                />
              )}
              {asksIfNearRouter && (
                <ChoiceButtons
                  question="Are you next to the router?"
                  options={NEAR_OPTIONS}
                  selected={report.nearRouter}
                  onSelect={(nearRouter) => updateReport({ nearRouter })}
                />
              )}
              <ChoiceButtons
                question="Is any light on your router red?"
                options={LIGHT_OPTIONS}
                selected={report.light}
                onSelect={(light) => updateReport({ light })}
              />
            </section>
            <section className="rounded-[28px] bg-white px-6 pb-3 pt-2">
              <ReportCard
                key={report.id}
                report={report}
                onChange={updateReport}
                onDelete={() => {
                  deleteReport(report.id);
                  setStep("question");
                }}
              >
                <PillButton variant="secondary" onClick={talkToAria}>
                  Talk to ARIA
                </PillButton>
                <PillButton variant="secondary" onClick={goToQuestion}>
                  Test again
                </PillButton>
              </ReportCard>
            </section>
            <p className="text-center text-gray-600">Tested {formatDateTime(new Date(report.testedAt))}</p>
            <SavedReports hideId={report.id} />
          </>
        )}
      </div>
      {step === "latest" && <AriaSheet hasResult onCheck={goToQuestion} onTalk={talkToAria} />}
    </main>
  );
}
