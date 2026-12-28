"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { ChoiceButtons } from "@/src/components/choice-buttons";
import { PillButton } from "@/src/components/pill-button";
import {
  buildReportText,
  deleteReport,
  formatDateTime,
  getSavedReports,
  getServerReports,
  isForProvider,
  reportHeadline,
  subscribeToReports,
} from "@/src/utils/report";
import type { FaultReport, Restarted, StartedWhen } from "@/src/utils/report";

const STARTED_OPTIONS: { value: StartedWhen; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "2-3-days", label: "2–3 days ago" },
  { value: "longer", label: "Longer ago" },
];

// The longest name a wifi network can have.
const MAX_WIFI_NAME = 32;

const RESTARTED_OPTIONS: { value: Restarted; label: string }[] = [
  { value: "no-change", label: "Yes, no change" },
  { value: "not-yet", label: "Not yet" },
];

function DeleteReport({ onDelete }: { onDelete: () => void }) {
  const [isAsking, setIsAsking] = useState(false);

  if (!isAsking) {
    return (
      <button
        type="button"
        onClick={() => setIsAsking(true)}
        className="min-h-14 w-full touch-manipulation text-neutral-600"
      >
        Delete this report
      </button>
    );
  }
  return (
    <div role="group" aria-label="Delete this report?" className="space-y-2.5 pt-3">
      <p className="text-center font-medium">Delete this report? You can&apos;t get it back.</p>
      <PillButton onClick={() => setIsAsking(false)}>Keep it</PillButton>
      <PillButton variant="secondary" onClick={onDelete}>
        Yes, delete it
      </PillButton>
    </div>
  );
}

type ReportCardProps = {
  report: FaultReport;
  onDelete: () => void;
  // Only the newest report can still be added to.
  onChange?: (change: Partial<FaultReport>) => void;
  children?: ReactNode;
};

export function ReportCard({ report, onDelete, onChange, children }: ReportCardProps) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "blocked">("idle");
  const text = buildReportText(report);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      setIsOpen(true);
      setCopyState("blocked");
    }
  };

  // Selecting only works once the report is open on screen.
  useEffect(() => {
    if (copyState === "blocked") {
      textRef.current?.focus();
      textRef.current?.select();
    }
    if (copyState === "idle") return;
    const timer = setTimeout(() => setCopyState("idle"), 6000);
    return () => clearTimeout(timer);
  }, [copyState]);

  const copyButton = (
    <div className="space-y-2.5">
      <PillButton variant="secondary" onClick={copy}>
        {copyState === "copied" ? "Copied" : "Copy report"}
      </PillButton>
      <p role="status" className="text-center text-neutral-600 empty:hidden">
        {copyState === "copied" && "Now paste it into WhatsApp and send it to your provider."}
        {copyState === "blocked" && "Copying is blocked. The report is selected, so copy it by hand."}
      </p>
    </div>
  );

  // Copying is only up front when sending the report is the thing to do next.
  return (
    <div className="space-y-2.5">
      {isForProvider(report) && copyButton}
      {children}
      <details open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)} className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between font-semibold [&::-webkit-details-marker]:hidden">
          Report for your provider
          <span className="font-normal text-neutral-600 group-open:hidden">Open</span>
          <span className="hidden font-normal text-neutral-600 group-open:inline">Close</span>
        </summary>
        <div className="space-y-6 pb-5 pt-2">
          {onChange && (
            <>
              <ChoiceButtons
                question="When did the problem start?"
                options={STARTED_OPTIONS}
                selected={report.startedWhen}
                onSelect={(startedWhen) => onChange({ startedWhen })}
              />
              <ChoiceButtons
                question="Have you restarted the router?"
                options={RESTARTED_OPTIONS}
                selected={report.restarted}
                columns={1}
                onSelect={(restarted) => onChange({ restarted })}
              />
              {report.network === "home-wifi" && (
                <label className="block font-semibold">
                  What is your wifi called?
                  <span className="mt-2 block font-normal text-neutral-600">
                    You can skip this. The name is in your phone&apos;s wifi settings.
                  </span>
                  <input
                    type="text"
                    value={report.wifiName ?? ""}
                    maxLength={MAX_WIFI_NAME}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(event) => onChange({ wifiName: event.target.value })}
                    className="mt-3 min-h-14 w-full scroll-mb-40 rounded-full border border-neutral-300 px-5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
                  />
                </label>
              )}
            </>
          )}
          <textarea
            ref={textRef}
            readOnly
            aria-label={`Report from ${formatDateTime(new Date(report.testedAt))}`}
            value={text}
            rows={text.split("\n").length + 4}
            className="field-sizing-content block w-full resize-none rounded-2xl bg-page p-4 leading-7"
          />
          {!isForProvider(report) && copyButton}
          <DeleteReport onDelete={onDelete} />
        </div>
      </details>
    </div>
  );
}

export function useSavedReports(): FaultReport[] {
  return useSyncExternalStore(subscribeToReports, getSavedReports, getServerReports);
}

export function SavedReports({ hideId }: { hideId?: string }) {
  const saved = useSavedReports();
  const reports = saved.filter(({ id }) => id !== hideId);
  if (!reports.length) return null;

  return (
    <section className="border-t border-neutral-200 pt-8">
      <h2 className="text-xl font-semibold">Earlier tests on this phone</h2>
      <ul className="mt-2 divide-y divide-neutral-200">
        {reports.map((report) => (
          <li key={report.id}>
            <details className="py-4">
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <span className="block font-medium">{reportHeadline(report)}</span>
                <span className="mt-1 block text-neutral-600">{formatDateTime(new Date(report.testedAt))}</span>
              </summary>
              <div className="mt-2">
                <ReportCard report={report} onDelete={() => deleteReport(report.id)} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
