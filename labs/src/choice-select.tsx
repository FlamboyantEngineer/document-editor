// A select of a lab's fixed choices, which gives back the choice picked as one of them.
import type { SelectHTMLAttributes } from 'react';

type ChoiceSelectProps<Choice extends string> = Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'value' | 'onChange' | 'children'
> & {
  readonly value: Choice;
  /** Each choice with its label, in the order the select lists them. */
  readonly choices: readonly (readonly [Choice, string])[];
  readonly onChange: (choice: Choice) => void;
};

/** A select of fixed choices; a pick calls `onChange` with the choice. */
export function ChoiceSelect<Choice extends string>({
  value,
  choices,
  onChange,
  ...props
}: ChoiceSelectProps<Choice>) {
  return (
    <select
      {...props}
      value={value}
      onChange={(event) => {
        const picked = choices.find(([choice]) => choice === event.currentTarget.value);
        if (picked) onChange(picked[0]);
      }}
    >
      {choices.map(([choice, label]) => (
        <option key={choice} value={choice}>
          {label}
        </option>
      ))}
    </select>
  );
}
