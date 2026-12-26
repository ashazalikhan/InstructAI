import type { ReactNode } from "react";

type PillButtonProps = {
  variant?: "primary" | "secondary";
  onClick: () => void;
  children: ReactNode;
};

const LOOK = {
  primary: "bg-black text-white active:bg-gray-800",
  secondary: "border border-gray-300 bg-white text-gray-900 active:bg-gray-100",
};

export function PillButton({ variant = "primary", onClick, children }: PillButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-14 w-full touch-manipulation rounded-full px-2 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 ${LOOK[variant]}`}
    >
      {children}
    </button>
  );
}
