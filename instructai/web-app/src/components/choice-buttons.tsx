type ChoiceButtonsProps<Value extends string> = {
  question: string;
  hint?: string;
  options: { value: Value; label: string }[];
  selected: Value | null;
  onSelect: (value: Value) => void;
  columns?: 1 | 2;
  size?: "title" | "normal";
  // Shown when the person moves on without answering.
  reminder?: string;
};

export function ChoiceButtons<Value extends string>({
  question,
  hint,
  options,
  selected,
  onSelect,
  columns = 2,
  size = "normal",
  reminder,
}: ChoiceButtonsProps<Value>) {
  return (
    <fieldset className={reminder ? "-m-3 rounded-3xl p-3 outline-3 outline-black" : undefined}>
      <legend
        className={size === "title" ? "text-[28px] font-semibold leading-tight tracking-tight" : "font-semibold"}
      >
        {question}
      </legend>
      {hint && <p className="mt-2 text-neutral-600">{hint}</p>}
      <p role="alert" className="mt-1 font-semibold">
        {reminder}
      </p>
      <div className={`mt-3 grid gap-2.5 ${columns === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
        {options.map(({ value, label }) => {
          const isSelected = value === selected;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(value)}
              className={`min-h-14 touch-manipulation rounded-full px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${
                isSelected
                  ? "border-2 border-indigo-600 text-indigo-700"
                  : "border border-neutral-300 text-neutral-900 active:bg-neutral-100"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
