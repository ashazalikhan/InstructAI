"use client";

import { useEffect, useRef, useState } from "react";
import { AriaSheet } from "@/src/components/aria-sheet";
import { CallScreen } from "@/src/components/call-screen";
import { ChoiceButtons } from "@/src/components/choice-buttons";
import { ReportCard, SavedReports, useSavedReports } from "@/src/components/fault-report";
import { PillButton } from "@/src/components/pill-button";
import {
  DecidingBlack,
  DecidingWhite,
  SplitResult,
  SplitStage,
  StartBlack,
  StartWhite,
} from "@/src/components/split-screen";
import { phoneReportsMobileData, runChecks } from "@/src/utils/checks";
import type { CheckName } from "@/src/utils/checks";
import { deleteReport, formatDateTime, newReport, saveReport } from "@/src/utils/report";
import type { FaultReport } from "@/src/utils/report";
import { getVerdict, isSlow, lightCanHelp, VERDICT_TEXT } from "@/src/utils/verdict";
import type { CheckResults, Light, NearRouter, Network } from "@/src/utils/verdict";

// "latest" shows the newest report, or the first screen when there isn't one yet.
// "start" is the first screen, whether or not there are reports.
type Step = "latest" | "start" | "question" | "testing" | "calling";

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
    setCallNotice(undefined);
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
    saveReport(newReport(confirmed, checks, report));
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
    (isSlow(report.checks.speed) || (report.wasSlowAway === true && report.checks.speed !== "couldnt-test"));

  if (step === "calling") {
    return (
      <CallScreen
        verdict={verdictCode}
        isOffline={report?.checks?.internet === "failed"}
        onEnd={(notice) => {
          setCallNotice(notice);
          setStep("latest");
        }}
        onHangUp={() => {
          setNetwork(null);
          setStep("start");
        }}
      />
    );
  }

  const goToQuestion = () => setStep("question");
  const talkToAria = () => {
    setCallNotice(undefined);
    setStep("calling");
  };

  const brand = "absolute left-6 top-5 font-semibold";

  if (step === "question") {
    return (
      <SplitStage
        whiteHeight="calc(100% - clamp(48px, 100% - 505px, 88px))"
        white={
          <div className="px-6 pb-6">
            <div className="flex min-h-14 items-center justify-between pt-1">
              <p className="font-semibold">InstructAI</p>
              {report && (
                <button type="button" onClick={() => setStep("latest")} className="min-h-14 pl-6 font-medium text-neutral-600">
                  Back
                </button>
              )}
            </div>
            <h1 ref={headingRef} tabIndex={-1} className="sr-only">
              Check my wifi
            </h1>
            <div className="pt-[clamp(0px,3dvh,32px)]">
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
            </div>
            <div className="mt-6">
              <PillButton onClick={() => (network ? start(network) : setNeedsAnswer(true))}>Check my wifi</PillButton>
            </div>
            {network !== "mobile-data" && <p className="mt-3 text-center text-neutral-600">Uses about 3MB of data.</p>}
          </div>
        }
        black={
          <p className="flex h-full items-center px-6 text-[26px] font-medium leading-tight tracking-[-0.02em] text-neutral-400">
            or your provider?
          </p>
        }
      />
    );
  }

  if (step === "testing") {
    return (
      <SplitStage
        whiteHeight="50%"
        isDeciding
        white={
          <>
            <p className={brand}>InstructAI</p>
            <DecidingWhite />
          </>
        }
        black={
          <DecidingBlack>
            <h1 ref={headingRef} tabIndex={-1} className="mt-[clamp(20px,5dvh,48px)] text-[26px] font-semibold tracking-tight outline-none">
              Checking…
            </h1>
            {progress.router === "running" ? (
              <p className="mt-2 text-neutral-200">
                Looking for your router. If your phone asks about devices on your network, tap Allow.
              </p>
            ) : (
              <ul className="mt-1" aria-live="polite">
                {TESTING_ROWS.map(({ name, label }) => {
                  const state = progress[name];
                  return (
                    <li key={name} className="flex min-h-11 items-center gap-3.5">
                      <span
                        aria-hidden="true"
                        className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${
                          state === "done" ? "border-white bg-white" : state === "running" ? "border-white" : "border-neutral-500"
                        }`}
                      >
                        {state === "done" && (
                          <svg viewBox="0 0 16 16" className="size-4 fill-none stroke-black stroke-2">
                            <path d="M3.5 8.5l3 3 6-7" />
                          </svg>
                        )}
                        {state === "running" && <span className="size-2.5 animate-pulse rounded-full bg-white" />}
                      </span>
                      <span className={state ? "font-medium" : "text-neutral-300"}>{label}</span>
                      <span className="sr-only">{state === "done" ? "done" : state === "running" ? "checking now" : "waiting"}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </DecidingBlack>
        }
      />
    );
  }

  if (step === "start" || !report || !verdictCode || !verdict) {
    return (
      <SplitStage
        whiteHeight="min(46.5%, 100% - 330px)"
        white={
          <>
            <p className={brand}>InstructAI</p>
            <h1 ref={headingRef} tabIndex={-1} className="sr-only">
              Is it your wifi or your provider?
            </h1>
            <StartWhite />
          </>
        }
        black={<StartBlack />}
      >
        <AriaSheet
          hasResult={false}
          onCheck={goToQuestion}
          onTalk={talkToAria}
          onSeeResult={report && (() => setStep("latest"))}
        />
      </SplitStage>
    );
  }

  return (
    <main className="min-h-dvh bg-page text-lg text-neutral-900">
      <div className="mx-auto max-w-[420px] pb-36">
        <SplitResult code={verdictCode} text={verdict} headingRef={headingRef}>
          {callNotice && (
            <p role="status" className="rounded-3xl bg-page px-5 py-4 font-medium">
              {callNotice}
            </p>
          )}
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
          {lightCanHelp(report) && (
            <ChoiceButtons
              question="Is any light on your router red?"
              hint="A red light usually means the problem is with your provider."
              options={LIGHT_OPTIONS}
              selected={report.light}
              onSelect={(light) => updateReport({ light })}
            />
          )}
          <ReportCard
            key={report.id}
            report={report}
            onChange={updateReport}
            onDelete={() => {
              deleteReport(report.id);
              setStep("question");
            }}
          >
            <PillButton variant="secondary" onClick={goToQuestion}>
              Test again
            </PillButton>
          </ReportCard>
        </SplitResult>
        <div className="space-y-3 p-4">
          <p className="text-center text-neutral-600">Tested {formatDateTime(new Date(report.testedAt))}</p>
          <SavedReports hideId={report.id} />
        </div>
      </div>
      <AriaSheet hasResult onCheck={goToQuestion} onTalk={talkToAria} />
    </main>
  );
}
