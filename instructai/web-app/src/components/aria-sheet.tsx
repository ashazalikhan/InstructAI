"use client";

import { useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import { PillButton } from "@/src/components/pill-button";

const SWIPE_DISTANCE_PX = 24;

function Fold({ isShown, children }: { isShown: boolean; children: ReactNode }) {
  return (
    <div
      inert={!isShown}
      className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
        isShown ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      }`}
    >
      <div className="overflow-hidden">{children}</div>
    </div>
  );
}

type AriaSheetProps = {
  hasResult: boolean;
  onCheck: () => void;
  onTalk: () => void;
};

// ARIA waits at the bottom of the screen. Swipe up for more. Swiping is hard for
// some people, so a tap in the same place always works too.
export function AriaSheet({ hasResult, onCheck, onTalk }: AriaSheetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const startY = useRef<number | null>(null);
  const didSwipe = useRef(false);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    startY.current = event.clientY;
    didSwipe.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (startY.current === null) return;
    const moved = event.clientY - startY.current;
    if (Math.abs(moved) < SWIPE_DISTANCE_PX) return;
    didSwipe.current = true;
    setIsOpen(moved < 0);
  };

  const onPointerEnd = () => {
    startY.current = null;
  };

  return (
    <>
      {isOpen && <div aria-hidden="true" onClick={() => setIsOpen(false)} className="fixed inset-0 bg-black/40" />}
      <section
        aria-label="ARIA, your wifi helper"
        onKeyDown={(event) => event.key === "Escape" && setIsOpen(false)}
        className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[420px] rounded-t-[28px] bg-white px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-neutral-900 shadow-[0_-8px_32px_rgba(0,0,0,0.12)]"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={isOpen ? "Close ARIA" : hasResult ? "Open ARIA" : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClick={() => {
            // The end of a swipe also counts as a click, so ignore that one.
            if (didSwipe.current) didSwipe.current = false;
            else setIsOpen(!isOpen);
          }}
          className="-mx-6 -mt-6 block w-[calc(100%+3rem)] touch-none select-none pb-4 pt-8.5 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-black"
        >
          <span className="mx-auto block h-1.5 w-10 rounded-full bg-neutral-300" />
          {!hasResult && !isOpen && (
            <span className="block px-6 pt-4 text-left">
              <span className="font-semibold">I&apos;m ARIA.</span>{" "}
              Answer a question or two and I&apos;ll help you find out what&apos;s wrong.
              <span className="mt-4 flex items-center justify-center gap-2 font-semibold">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="size-5 animate-bounce fill-none stroke-current stroke-2 motion-reduce:animate-none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 10.5l5-5 5 5" />
                </svg>
                Swipe up to start
              </span>
            </span>
          )}
        </button>
        {/* On the first screen the button waits inside, behind the swipe. */}
        <Fold isShown={isOpen}>
          <p className="text-2xl font-semibold leading-snug tracking-tight">
            {hasResult ? "I've seen your result. Shall we fix it together?" : "Hello, I'm ARIA, your wifi helper."}
          </p>
          <p className="pb-5 pt-2 text-neutral-600">
            {hasResult
              ? "Talk to me and show me your router. I'll guide you one step at a time."
              : "Check your wifi first. Then you can talk to me, show me your router, and I'll guide you."}
          </p>
          {!hasResult && (
            <div className="p-1">
              <PillButton onClick={onCheck}>Check my wifi</PillButton>
            </div>
          )}
        </Fold>
        {hasResult && <PillButton onClick={onTalk}>Talk to ARIA</PillButton>}
      </section>
    </>
  );
}
