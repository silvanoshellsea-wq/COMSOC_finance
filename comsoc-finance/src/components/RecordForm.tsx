import { api } from '../lib/api'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

export type Option = { value: string; label: string }
export type Field = {
  key: string; label: string; type?: 'date' | 'month' | 'money' | 'password' | 'file';
  options?: Option[]; optional?: boolean; autoComplete?: string; defaultValue?: string
}

export function RecordForm({ title, fields, resource, onSaved, label = 'Save', upload = false, children, prepare, onChange }: {
  title: string; fields: Field[]; resource: string; onSaved: () => void; label?: string; upload?: boolean
  children?: ReactNode; prepare?: (data: FormData) => Record<string, unknown> | Promise<Record<string, unknown>>
  onChange?: (data: FormData) => void
}) {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setPending(true)
    setMessage('')
    try {
      await api(resource, upload ? data : prepare ? await prepare(data) : Object.fromEntries(data.entries()))
      form.reset()
      setFailed(false)
      setMessage('Saved.')
      onSaved()
    } catch (error) {
      setFailed(true)
      setMessage(error instanceof Error ? error.message : 'The record could not be saved.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="panel">
      <h2>{title}</h2>
      <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={submit}
        onChange={onChange ? (event) => onChange(new FormData(event.currentTarget)) : undefined}>
        {fields.map((field) => (
          <label key={field.key} className="field">
            {field.label}
            {field.options ? (
              <select name={field.key} required={!field.optional} defaultValue="">
                <option value="">{field.optional ? 'None' : 'Choose an option'}</option>
                {field.options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            ) : (
              <input name={field.key} required={!field.optional} defaultValue={field.defaultValue}
                type={field.type === 'money' ? 'text' : (field.type ?? 'text')}
                inputMode={field.type === 'money' ? 'decimal' : undefined}
                pattern={field.type === 'money' ? '[0-9]{1,10}([.][0-9]{1,2})?' : undefined}
                accept={field.type === 'file' ? 'application/pdf,image/png,image/jpeg,image/gif' : undefined}
                autoComplete={field.autoComplete ?? (field.type === 'password' ? 'new-password' : undefined)} />
            )}
          </label>
        ))}
        {children}
        <button type="submit" disabled={pending} className="primary-button justify-self-start disabled:opacity-50">
          {pending ? 'Saving…' : label}
        </button>
      </form>
      {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
    </section>
  )
}
