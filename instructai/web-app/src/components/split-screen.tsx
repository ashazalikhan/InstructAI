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
  // Left out when the white side fills the screen.
  black?: ReactNode;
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

type BigWord = { word: string; size: string };

const PROVIDER: BigWord = { word: "provider", size: "text-[min(21.5vw,90px)]" };
const WIFI: BigWord = { word: "wifi", size: "text-[min(50vw,210px)]" };
const FINE: BigWord = { word: "fine.", size: "text-[min(45vw,190px)]" };
const SLOW: BigWord = { word: "slow.", size: "text-[min(36vw,150px)]" };
const OFFLINE: BigWord = { word: "offline.", size: "text-[min(27vw,113px)]" };
const UNSURE: BigWord = { word: "unsure.", size: "text-[min(26vw,109px)]" };
const FASTER: BigWord = { word: "faster.", size: "text-[min(29vw,121px)]" };
const STUCK: BigWord = { word: "stuck.", size: "text-[min(32vw,134px)]" };

// One word per result. A side is only named when the verdict itself names it.
const BIG_WORD: Record<VerdictCode, BigWord> = {
  "line-down": PROVIDER,
  "weak-wifi": WIFI,
  "no-fault": FINE,
  slow: SLOW,
  "slow-move-closer": SLOW,
  "slow-line": SLOW,
  "faster-here": FASTER,
  "check-lights": OFFLINE,
  "dns-problem": STUCK,
  unknown: UNSURE,
  "home-line-not-tested": UNSURE,
  "network-unconfirmed": UNSURE,
  "speed-unknown": UNSURE,
};

type SplitResultProps = {
  code: VerdictCode;
  text: VerdictText;
  headingRef: Ref<HTMLHeadingElement>;
  children: ReactNode;
};

// The result: one big word and what it means, with the next steps below.
export function SplitResult({ code, text, headingRef, children }: SplitResultProps) {
  const { word, size } = BIG_WORD[code];
  // Black is the provider's color, so only their fault turns the screen black.
  const isProvider = code === "line-down";

  return (
    <>
      <div className={`px-6 pt-5 ${isProvider ? "bg-black pb-9 text-white" : "bg-white"}`}>
        <p className="font-semibold">InstructAI</p>
        <span aria-hidden="true" className={`mt-12 -ml-1 ${WORD} ${size} tracking-[-0.055em]`}>
          {word}
        </span>
        <div aria-live="polite" className="mt-12">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-[30px] font-semibold leading-[1.08] tracking-[-0.035em] outline-none"
          >
            {text.headline}
          </h1>
          <p className={`mt-3 ${isProvider ? "text-neutral-300" : "text-neutral-600"}`}>{text.next}</p>
        </div>
      </div>
      <section className="space-y-8 bg-white px-6 pb-4 pt-8">{children}</section>
    </>
  );
}
