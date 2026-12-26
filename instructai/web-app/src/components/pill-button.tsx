import type { ReactNode } from "react";

type PillButtonProps = {
  variant?: "primary" | "secondary";
  onClick: () => void;
  children: ReactNode;
};

const LOOK = {
  primary: "bg-black text-white active:bg-neutral-800",
  secondary: "border border-neutral-300 bg-white text-neutral-900 active:bg-neutral-100",
};

export function PillButton({ variant = "primary", onClick, children }: PillButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-14 w-full touch-manipulation rounded-full px-2 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${LOOK[variant]}`}
    >
      {children}
    </button>
  );
}
