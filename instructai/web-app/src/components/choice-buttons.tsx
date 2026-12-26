type ChoiceButtonsProps<Value extends string> = {
  question: string;
  hint?: string;
  options: { value: Value; label: string }[];
  selected: Value | null;
  onSelect: (value: Value) => void;
  columns?: 1 | 2;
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
  reminder,
}: ChoiceButtonsProps<Value>) {
  return (
    <fieldset className={reminder ? "-m-3 rounded-2xl p-3 outline-3 outline-gray-900" : undefined}>
      <legend className="text-lg font-semibold text-gray-900">{question}</legend>
      {hint && <p className="mt-1 text-gray-600">{hint}</p>}
      <p role="alert" className="font-semibold text-gray-900">
        {reminder}
      </p>
      <div className={`mt-3 grid gap-2 ${columns === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
        {options.map(({ value, label }) => {
          const isSelected = value === selected;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(value)}
              className={`min-h-12 touch-manipulation rounded-xl border px-4 py-3 text-left font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                isSelected
                  ? "border-indigo-600 bg-indigo-50 text-indigo-800"
                  : "border-gray-300 bg-white text-gray-800 hover:bg-gray-50"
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
