"use client";

import { useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { PillButton } from "@/src/components/pill-button";

// Moving less than this counts as a tap.
const TAP_SLOP_PX = 8;
// A flick faster than this decides on its own, however short it was.
const FLICK_PX_PER_MS = 0.3;
// A finger that rested this long before letting go wasn't flicking.
const REST_MS = 100;

const FOLD =
  "grid transition-[grid-template-rows,opacity] duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none";

// How much of a folded part shows, from 0 to 1. It follows the finger without
// delay, and glides the rest of the way once the finger lets go.
function foldStyle(shown: number, isDragging: boolean): CSSProperties {
  return {
    gridTemplateRows: `${shown}fr`,
    opacity: shown,
    transitionDuration: isDragging ? "0ms" : undefined,
  };
}

type AriaSheetProps = {
  hasResult: boolean;
  onCheck: () => void;
  onTalk: () => void;
  // Given on the first screen when there is an earlier result to go back to.
  onSeeResult?: () => void;
};

type Drag = {
  startY: number;
  startShown: number;
  shown: number;
  lastY: number;
  lastTime: number;
  speed: number;
  moved: boolean;
};

// ARIA waits at the bottom of the screen. Swipe up for more. Swiping is hard for
// some people, so a tap in the same place always works too.
export function AriaSheet({ hasResult, onCheck, onTalk, onSeeResult }: AriaSheetProps) {
  const [isOpen, setIsOpen] = useState(false);
  // Where the finger has pulled the sheet to, or null when nobody is pulling it.
  const [pulled, setPulled] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const didSwipe = useRef(false);
  const introRef = useRef<HTMLSpanElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);

  const isDragging = pulled !== null;
  const shown = pulled ?? (isOpen ? 1 : 0);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    didSwipe.current = false;
    drag.current = {
      startY: event.clientY,
      startShown: shown,
      shown,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      speed: 0,
      moved: false,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    const moved = current.startY - event.clientY;
    if (!current.moved && Math.abs(moved) < TAP_SLOP_PX) return;
    current.moved = true;
    const elapsed = event.timeStamp - current.lastTime;
    if (elapsed > 0) current.speed = (current.lastY - event.clientY) / elapsed;
    current.lastY = event.clientY;
    current.lastTime = event.timeStamp;
    // The sheet grows by exactly as much as the finger moves.
    const travel = (detailsRef.current?.scrollHeight ?? 0) - (introRef.current?.scrollHeight ?? 0);
    current.shown = Math.min(1, Math.max(0, current.startShown + moved / Math.max(travel, 80)));
    setPulled(current.shown);
  };

  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    drag.current = null;
    if (!current?.moved) return;
    didSwipe.current = true;
    const isFlick = Math.abs(current.speed) > FLICK_PX_PER_MS && event.timeStamp - current.lastTime < REST_MS;
    setIsOpen(isFlick ? current.speed > 0 : current.shown > 0.5);
    setPulled(null);
  };

  const onClick = () => {
    // The end of a swipe also counts as a click, so ignore that one.
    if (didSwipe.current) didSwipe.current = false;
    else setIsOpen(!isOpen);
  };

  const swipe = {
    onPointerDown,
    onPointerMove,
    onPointerUp: onPointerEnd,
    onPointerCancel: onPointerEnd,
    onClick,
  };

  return (
    <>
      {/* The first screen has nothing else to press, so a swipe works anywhere on it. */}
      <div
        aria-hidden="true"
        {...swipe}
        style={{ opacity: shown, transitionDuration: isDragging ? "0ms" : undefined }}
        className={`fixed inset-0 touch-pinch-zoom bg-black/40 transition-opacity duration-[380ms] motion-reduce:transition-none ${
          hasResult && shown === 0 ? "pointer-events-none" : ""
        }`}
      />
      <section
        aria-label="ARIA, your wifi helper"
        onKeyDown={(event) => event.key === "Escape" && setIsOpen(false)}
        className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-[420px] rounded-t-[28px] bg-white px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-neutral-900 shadow-[0_-8px_32px_rgba(0,0,0,0.12)]"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={isOpen ? "Close ARIA" : hasResult ? "Open ARIA" : undefined}
          {...swipe}
          className="-mx-6 -mt-6 block w-[calc(100%+3rem)] touch-pinch-zoom select-none pb-4 pt-8.5 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-black"
        >
          <span className="mx-auto block h-1.5 w-10 rounded-full bg-neutral-300" />
          {!hasResult && (
            <span aria-hidden={isOpen} className={FOLD} style={foldStyle(1 - shown, isDragging)}>
              <span ref={introRef} className="block overflow-hidden px-6 text-left">
                <span className="block pt-4">
                  <span className="font-semibold">I&apos;m ARIA.</span>{" "}
                  Answer a question or two and I&apos;ll help you find out what&apos;s wrong.
                </span>
                <span className="flex items-center justify-center gap-2 pt-4 font-semibold">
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
            </span>
          )}
        </button>
        {/* On the first screen the button waits inside, behind the swipe. */}
        <div inert={!isOpen} className={FOLD} style={foldStyle(shown, isDragging)}>
          <div ref={detailsRef} className="overflow-hidden">
            <Details hasResult={hasResult} />
            {!hasResult && (
              <div className="space-y-2.5 p-1">
                <PillButton onClick={onCheck}>Check my wifi</PillButton>
                {onSeeResult && (
                  <PillButton variant="secondary" onClick={onSeeResult}>
                    See my last result
                  </PillButton>
                )}
              </div>
            )}
          </div>
        </div>
        {hasResult && <PillButton onClick={onTalk}>Talk to ARIA</PillButton>}
      </section>
    </>
  );
}

function Details({ hasResult }: { hasResult: boolean }): ReactNode {
  return (
    <>
      <p className="text-2xl font-semibold leading-snug tracking-tight">
        {hasResult ? "I've seen your result. Shall we fix it together?" : "Hello, I'm ARIA, your wifi helper."}
      </p>
      <p className="pb-5 pt-2 text-neutral-600">
        {hasResult
          ? "Talk to me and show me your router. I'll guide you one step at a time."
          : "Check your wifi first. Then you can talk to me, show me your router, and I'll guide you."}
      </p>
    </>
  );
}
