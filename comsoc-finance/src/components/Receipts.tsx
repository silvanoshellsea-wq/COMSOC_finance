import { money } from '../lib/format'
import { prepareReceipt, receiptTypes } from '../lib/receiptImage'
import { maxReceipts, receiptItems } from '../lib/statementModel'
import type { Change, Entry, Receipt, ReceiptFile } from '../lib/statementModel'
import { Dialog } from './Dialog'
import { Sheet } from './Sheet'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'

export function ReceiptPreview({ file }: { file: ReceiptFile }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | undefined
    setUrl('')
    setError(false)
    async function load() {
      try {
        let blob: Blob
        if (file instanceof File) blob = file
        else {
          const response = await fetch(file.url, { signal: controller.signal })
          if (!response.ok) throw new Error('Receipt unavailable.')
          blob = await response.blob()
        }
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    }
    void load()
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [file])
  return <div className="demo-receipt">
    {error && <p className="demo-error" role="alert">The receipt could not be loaded.</p>}
    {url && (file.type === 'application/pdf'
      ? <iframe title={file.name} src={url} />
      : <img src={url} alt={'Receipt preview: ' + file.name} />)}
  </div>
}

export const receiptLabel = (receipt: Pick<Receipt, 'number'>, index: number) =>
  receipt.number ? 'No. ' + receipt.number : 'Receipt ' + (index + 1)

// Shows the receipt's label; the photo or PDF opens in a pop-up only when clicked.
export function ReceiptButton({ file, label }: { file: ReceiptFile; label: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="demo-link demo-receipt-link" aria-haspopup="dialog" title={label} onClick={() => setOpen(true)}>
      <span aria-hidden="true">🧾</span> {label}
    </button>
    {open && <Dialog title={label} close={() => setOpen(false)}>{() => <ReceiptPreview file={file} />}</Dialog>}
  </>
}

export function ReceiptItems({ entry, receipt }: { entry: Entry; receipt: Receipt }) {
  return <Sheet title="Items linked to receipt" columns={['Item', 'Quantity', 'Unit Price', 'Amount']}
    rows={receiptItems(entry, receipt).map((item, index) => ({
      id: String(index), cells: [item.name, item.quantity, money(item.price), money(item.quantity * item.price)],
    }))} />
}

export const receiptNames = (entry: Entry) => entry.receipts?.map(receiptLabel).join(' / ') ?? ''

const fileAccept = receiptTypes.join(',')

// skip: keys of the items this receipt does not cover.
export type ReceiptDraft = { id: string; file: File; skip: string[]; number: string }

export const toReceipts = (drafts: ReceiptDraft[], keys: string[]): Receipt[] => drafts.map(({ id, file, skip, number }) =>
  ({ id, file, number: number.trim() || undefined, items: keys.flatMap((key, index) => skip.includes(key) ? [] : [index]) }))

export function ReceiptPicker({ items, drafts, setDrafts, room, receiptLimit, onError, onBusy }: {
  items: { key: string; label: string }[]; drafts: ReceiptDraft[]; setDrafts: (update: (drafts: ReceiptDraft[]) => ReceiptDraft[]) => void
  room: number; receiptLimit: number; onError: (message: string) => void; onBusy: (busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const left = room - drafts.length
  return <div className="demo-span grid gap-3">
    {left > 0 && <label>Receipt photos or PDFs ({left} more allowed)<input type="file" multiple accept={fileAccept} disabled={busy} onChange={async (e) => {
      const input = e.currentTarget
      const chosen = [...(input.files ?? [])]
      input.value = ''
      onError('')
      if (!chosen.length) return
      if (chosen.length > left) { onError('Choose up to ' + left + ' more receipts for this transaction.'); return }
      setBusy(true)
      onBusy(true)
      try {
        const prepared: ReceiptDraft[] = []
        for (const file of chosen) prepared.push({ id: crypto.randomUUID(), file: await prepareReceipt(file, receiptLimit), skip: [], number: '' })
        setDrafts((current) => [...current, ...prepared])
      } catch (failure) { onError((failure as Error).message) }
      finally { setBusy(false); onBusy(false) }
    }} /></label>}
    {busy && <p role="status">Preparing photos…</p>}
    {drafts.map((draft, index) => <div className="demo-item grid gap-3" key={draft.id}>
      <div className="demo-receipt-head">
        <ReceiptButton file={draft.file} label={'Preview receipt ' + (index + 1)} />
        <label>Receipt number<input value={draft.number} maxLength={60} placeholder="e.g. 004512" onChange={(e) => {
          const number = e.target.value
          setDrafts((current) => current.map((row) => row.id === draft.id ? { ...row, number } : row))
        }} /></label>
      </div>
      <fieldset className="demo-receipt-items">
        <legend>Items covered by receipt {index + 1}</legend>
        {items.map((item) => <label key={item.key}>
          <input type="checkbox" checked={!draft.skip.includes(item.key)} onChange={(e) => {
            const checked = e.target.checked
            setDrafts((current) => current.map((row) => row.id === draft.id
              ? { ...row, skip: checked ? row.skip.filter((key) => key !== item.key) : [...row.skip, item.key] } : row))
          }} />{item.label}
        </label>)}
      </fieldset>
      <button type="button" className="demo-link" onClick={() => setDrafts((current) => current.filter((row) => row.id !== draft.id))}>Remove receipt {index + 1}</button>
    </div>)}
  </div>
}

export function AttachReceipts({ entry, change, receiptLimit }: { entry: Entry; change: Change; receiptLimit: number }) {
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<ReceiptDraft[]>([])
  const [busy, setBusy] = useState(false)
  const keys = entry.items.map((_, index) => String(index))

  function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const receipts = toReceipts(drafts, keys)
    if (!receipts.length || busy) { setError('Choose a receipt file.'); return }
    if (receipts.some(({ items }) => !items.length)) { setError('Select at least one item covered by each receipt.'); return }
    change((current) => ({
      ...current,
      entries: current.entries.map((row) => row.id === entry.id
        ? { ...row, receipts: [...(row.receipts ?? []), ...receipts].slice(0, maxReceipts) } : row),
    }))
    setDrafts([])
  }

  return <form className="demo-item grid gap-3" onSubmit={attach}>
    <h3 className="font-semibold">Add receipts</h3>
    <ReceiptPicker items={entry.items.map((item, index) => ({ key: keys[index], label: item.name }))} drafts={drafts} setDrafts={setDrafts}
      room={maxReceipts - (entry.receipts?.length ?? 0)} receiptLimit={receiptLimit} onError={setError} onBusy={setBusy} />
    {error && <p className="demo-error" role="alert">{error}</p>}
    <button className="demo-primary" type="submit" disabled={busy || !drafts.length}>
      {drafts.length > 1 ? 'Attach ' + drafts.length + ' receipts' : 'Attach receipt'}</button>
  </form>
}
