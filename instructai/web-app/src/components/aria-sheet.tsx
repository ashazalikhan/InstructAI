"use client";

import { useRef, useState } from "react";
import type { PointerEvent } from "react";
import { PillButton } from "@/src/components/pill-button";

const SWIPE_DISTANCE_PX = 24;

type AriaSheetProps = {
  hasResult: boolean;
  onCheck: () => void;
  onTalk: () => void;
};

// ARIA waits at the bottom of the screen. Swipe up or tap to open: swiping is
// hard for some people, so a tap always works too.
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
        className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[420px] rounded-t-[28px] bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_32px_rgba(0,0,0,0.12)]"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls="aria-sheet-content"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClick={() => {
            // The end of a swipe also counts as a click, so ignore that one.
            if (didSwipe.current) didSwipe.current = false;
            else setIsOpen(!isOpen);
          }}
          className="block w-full touch-none select-none rounded-t-[28px] px-6 pb-4 pt-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-black"
        >
          <span className="mx-auto block h-1.5 w-10 rounded-full bg-gray-300" />
          <span className="mt-2 flex items-baseline justify-between">
            <span className="text-xl font-semibold">ARIA</span>
            <span className="text-gray-600">{isOpen ? "Close" : "Swipe up or tap"}</span>
          </span>
        </button>
        <div
          id="aria-sheet-content"
          inert={!isOpen}
          className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
            isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <div className="overflow-hidden px-6">
            <p className="text-2xl font-semibold leading-snug tracking-tight">
              {hasResult ? "I've seen your result. Shall we fix it together?" : "Hello, I'm ARIA, your wifi helper."}
            </p>
            <p className="mb-5 mt-2 text-gray-600">
              {hasResult
                ? "Talk to me and show me your router. I'll guide you one step at a time."
                : "Check your wifi first. Then you can talk to me, show me your router, and I'll guide you."}
            </p>
            <div className="pb-6">
              {hasResult ? (
                <PillButton onClick={onTalk}>Talk to ARIA</PillButton>
              ) : (
                <PillButton onClick={onCheck}>Check my wifi</PillButton>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
