import type { ReactNode, Ref } from "react";
import type { VerdictCode, VerdictText } from "@/src/utils/verdict";

// The white half is the wifi, the black half is the provider.

const WORD = "block font-semibold leading-[0.8] [font-variant-ligatures:none]";
const WIFI_HUGE = `${WORD} -ml-1.5 text-[max(84px,min(54vw,226px,25dvh,50dvh-160px))] tracking-[-0.05em]`;
const WIFI_BIG = `${WORD} -ml-1 text-[84px] tracking-[-0.05em]`;
const PROVIDER_BIG = `${WORD} -ml-0.5 text-[min(21.5vw,90px,11dvh)] tracking-[-0.06em]`;
const SMALL_LINE = "block text-[26px] font-medium leading-tight tracking-[-0.02em]";

export function StartWhite() {
  return (
    <div aria-hidden="true" className="absolute inset-x-6 bottom-7">
      <span className={SMALL_LINE}>Is it your</span>
      <span className={`mt-4 ${WIFI_HUGE}`}>wifi</span>
    </div>
  );
}

export function StartBlack() {
  return (
    <div aria-hidden="true" className="absolute inset-x-6 top-6">
      <span className={SMALL_LINE}>or your</span>
      <span className={`mt-3.5 ${PROVIDER_BIG}`}>provider?</span>
    </div>
  );
}

export function DecidingWhite() {
  return (
    <span aria-hidden="true" className={`absolute bottom-6 left-6 ${WIFI_BIG}`}>
      wifi
    </span>
  );
}

export function DecidingBlack({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-6 top-6">
      <span aria-hidden="true" className={PROVIDER_BIG}>
        provider
      </span>
      {children}
    </div>
  );
}

type SplitStageProps = {
  whiteHeight: string;
  // While checking, the split keeps moving because nothing is decided yet.
  isDeciding?: boolean;
  white: ReactNode;
  black: ReactNode;
  children?: ReactNode;
};

export function SplitStage({ whiteHeight, isDeciding, white, black, children }: SplitStageProps) {
  return (
    <div className="bg-page text-lg">
      <main className="relative mx-auto flex h-[max(100dvh,540px)] max-w-[420px] flex-col overflow-hidden bg-black">
        <div
          style={{ height: whiteHeight }}
          className={`relative shrink-0 overflow-y-auto bg-white text-neutral-900 transition-[height] duration-700 ease-in-out motion-reduce:transition-none ${
            isDeciding ? "animate-deciding motion-reduce:animate-none" : ""
          }`}
        >
          {white}
        </div>
        <div className="relative flex-1 text-white">{black}</div>
        {children}
      </main>
    </div>
  );
}

type Side = "wifi" | "provider" | "undecided" | "fine";

// A side only takes over when the verdict itself names it.
const SIDE: Record<VerdictCode, Side> = {
  "line-down": "provider",
  "weak-wifi": "wifi",
  "no-fault": "fine",
  "home-line-not-tested": "undecided",
  "check-lights": "undecided",
  unknown: "undecided",
  "dns-problem": "undecided",
  "network-unconfirmed": "undecided",
  "speed-unknown": "undecided",
  slow: "undecided",
  "slow-move-closer": "undecided",
  "slow-line": "undecided",
};

const HEADLINE = "text-[30px] font-semibold leading-[1.08] tracking-[-0.035em] outline-none";

type SplitResultProps = {
  code: VerdictCode;
  text: VerdictText;
  headingRef: Ref<HTMLHeadingElement>;
  children: ReactNode;
};

// The result: the side with the problem fills the top, and children sit in the panel below.
export function SplitResult({ code, text, headingRef, children }: SplitResultProps) {
  const side = SIDE[code];
  const words = (nextColor: string) => (
    <div aria-live="polite">
      <h1 ref={headingRef} tabIndex={-1} className={HEADLINE}>
        {text.headline}
      </h1>
      <p className={`mt-3 ${nextColor}`}>{text.next}</p>
    </div>
  );
  const brand = <p className="font-semibold">InstructAI</p>;

  return (
    <>
      {side === "provider" && (
        <>
          <div aria-hidden="true" className="flex h-21 animate-give-way items-end bg-white px-6 pb-7 motion-reduce:animate-none">
            <span className={`${WORD} text-[34px] tracking-[-0.05em] text-neutral-500`}>wifi</span>
          </div>
          <div className="space-y-8 bg-black px-6 pb-14 pt-7 text-white">
            <span aria-hidden="true" className={PROVIDER_BIG}>
              provider
            </span>
            {words("text-neutral-300")}
          </div>
        </>
      )}
      {side === "wifi" && (
        <>
          <div className="space-y-10 bg-white px-6 pb-8 pt-5">
            {brand}
            <span aria-hidden="true" className={WIFI_HUGE}>
              wifi
            </span>
            {words("text-neutral-600")}
          </div>
          <div aria-hidden="true" className="h-28 animate-give-way bg-black px-6 pt-7 motion-reduce:animate-none">
            <span className={`${WORD} text-[34px] tracking-[-0.05em] text-neutral-400`}>provider</span>
          </div>
        </>
      )}
      {side === "undecided" && (
        <>
          <div className="space-y-8 bg-white px-6 pb-7 pt-5">
            {brand}
            <span aria-hidden="true" className={WIFI_BIG}>
              wifi
            </span>
          </div>
          <div aria-hidden="true" className="bg-black px-6 pb-16 pt-7 text-white">
            <span className={PROVIDER_BIG}>provider</span>
          </div>
        </>
      )}
      {side === "fine" && (
        <div className="space-y-12 bg-white px-6 pb-2 pt-5">
          {brand}
          <span aria-hidden="true" className={`${WORD} -ml-1 text-[min(45vw,190px)] tracking-[-0.055em]`}>
            fine.
          </span>
          {words("text-neutral-600")}
        </div>
      )}
      <section className={`relative space-y-6 bg-white px-6 pb-2 pt-6 ${side === "fine" ? "" : "-mt-7 rounded-t-[28px]"}`}>
        {side === "undecided" && words("text-neutral-600")}
        {children}
      </section>
    </>
  );
}
