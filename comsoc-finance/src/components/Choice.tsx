import { useId } from 'react'

// A row of tap buttons for a short list of choices (native radio buttons underneath).
export function Choice<T extends string>({ label, options, value, onChange, labels = {} }: {
  label: string; options: readonly T[]; value: T; onChange: (value: T) => void; labels?: Partial<Record<T, string>>
}) {
  const name = useId()
  return <fieldset className="demo-choice">
    <legend>{label}</legend>
    <div>{options.map((option) => <label key={option}>
      <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} />
      <span>{labels[option] ?? option}</span>
    </label>)}</div>
  </fieldset>
}
