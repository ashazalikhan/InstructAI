"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { ChoiceButtons } from "@/src/components/choice-buttons";
import {
  buildReportText,
  deleteReport,
  formatDateTime,
  getSavedReports,
  getServerReports,
  reportHeadline,
  subscribeToReports,
} from "@/src/utils/report";
import type { FaultReport, Restarted, StartedWhen } from "@/src/utils/report";

const STARTED_OPTIONS: { value: StartedWhen; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "2-3-days", label: "2 to 3 days ago" },
  { value: "longer", label: "Longer ago" },
];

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
        className="min-h-12 touch-manipulation text-gray-600 underline underline-offset-4"
      >
        Delete this report
      </button>
    );
  }
  return (
    <div role="group" aria-label="Delete this report?">
      <p className="font-medium text-gray-900">Delete this report? You can&apos;t get it back.</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          autoFocus
          onClick={() => setIsAsking(false)}
          className="min-h-12 flex-1 touch-manipulation rounded-xl border border-gray-300 bg-white px-4 font-medium text-gray-900"
        >
          Keep it
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="min-h-12 flex-1 touch-manipulation rounded-xl border border-gray-300 bg-white px-4 font-medium text-gray-900"
        >
          Yes, delete
        </button>
      </div>
    </div>
  );
}

function ReportText({ report, onDelete }: { report: FaultReport; onDelete: () => void }) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const labelId = useId();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "blocked">("idle");
  const text = buildReportText(report);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      textRef.current?.focus();
      textRef.current?.select();
      setCopyState("blocked");
    }
    setTimeout(() => setCopyState("idle"), 6000);
  };

  return (
    <div>
      <p id={labelId} className="sr-only">
        Report from {formatDateTime(new Date(report.testedAt))}
      </p>
      <textarea
        ref={textRef}
        readOnly
        aria-labelledby={labelId}
        value={text}
        rows={text.split("\n").length + 2}
        className="w-full resize-none rounded-xl border border-gray-300 bg-gray-50 p-3 text-base leading-6 text-gray-900"
      />
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={copy}
          className="min-h-12 flex-1 touch-manipulation rounded-xl bg-indigo-600 px-4 font-semibold text-white hover:bg-indigo-700"
        >
          {copyState === "copied" ? "Copied" : "Copy report"}
        </button>
      </div>
      <p role="status" className="mt-2 text-gray-600">
        {copyState === "copied" && "Now paste it into WhatsApp and fill in the blanks."}
        {copyState === "blocked" && "Your browser blocked copying. The text is selected, so copy it by hand."}
      </p>
      <DeleteReport onDelete={onDelete} />
    </div>
  );
}

type FaultReportCardProps = {
  report: FaultReport;
  onChange: (change: Partial<FaultReport>) => void;
  onDelete: () => void;
};

export function FaultReportCard({ report, onChange, onDelete }: FaultReportCardProps) {
  return (
    <section className="space-y-6 rounded-3xl bg-white p-5 shadow-sm">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Your report</h2>
        <p className="mt-1 text-gray-600">Saved on this phone only. Two taps make it more useful.</p>
      </div>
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
        onSelect={(restarted) => onChange({ restarted })}
      />
      <ReportText report={report} onDelete={onDelete} />
    </section>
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
    <section className="rounded-3xl bg-white p-5 shadow-sm">
      <h2 className="text-xl font-bold text-gray-900">Earlier tests on this phone</h2>
      <ul className="mt-2 divide-y divide-gray-200">
        {reports.map((report) => (
          <li key={report.id}>
            <details className="py-3">
              <summary className="cursor-pointer text-gray-900">
                <span className="font-semibold">{formatDateTime(new Date(report.testedAt))}</span>
                <span className="mt-1 block text-gray-600">{reportHeadline(report)}</span>
              </summary>
              <div className="mt-3">
                <ReportText report={report} onDelete={() => deleteReport(report.id)} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
