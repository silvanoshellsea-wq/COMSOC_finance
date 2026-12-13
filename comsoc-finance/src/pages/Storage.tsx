import { api } from '../lib/api'
import { useEffect, useState } from 'react'

export type ReceiptMetrics = { enabled: boolean; bytesUsed: number; fileCount: number; storageLimit: number; fileLimit: number }

export function ReceiptStorage() {
  const [metrics, setMetrics] = useState<ReceiptMetrics>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let ignore = false
    api<ReceiptMetrics>('receipt-metrics').then((value) => {
      if (!ignore) setMetrics(value)
    }).catch((failure: unknown) => {
      if (!ignore) setError(failure instanceof Error ? failure.message : 'Could not load receipt usage.')
    })
    return () => { ignore = true }
  }, [refresh])

  const mb = (bytes: number) => (bytes / 1_000_000).toLocaleString('en-PH', { maximumFractionDigits: 2 }) + ' MB'
  return <section className="demo-panel grid gap-3">
    <div className="demo-actions justify-between">
      <h2>Receipt storage</h2>
      <button onClick={() => { setError(''); setMetrics(undefined); setRefresh((value) => value + 1) }}>Refresh usage</button>
    </div>
    {error ? <p className="demo-error" role="alert">{error}</p> :
      !metrics ? <p role="status">Loading receipt usage…</p> : !metrics.enabled ? <p>D1 receipt storage is disabled on this installation.</p> :
      <>
        <p><strong>{mb(metrics.bytesUsed)}</strong> of {mb(metrics.storageLimit)} used across saved workspaces · {metrics.fileCount} stored files</p>
        <progress aria-label="D1 receipt storage used" value={metrics.bytesUsed} max={metrics.storageLimit} />
        <p>{mb(metrics.storageLimit - metrics.bytesUsed)} available · {mb(metrics.fileLimit)} per file</p>
        {metrics.bytesUsed >= metrics.storageLimit * .8 && <p className="demo-error" role="status">Receipt storage is nearing its cap.</p>}
        <p className="text-sm">This counts receipt files stored in D1, Deleting a statement frees its receipt files.</p>
      </>}
    <p className="text-sm">For account-wide request counts, database usage, and billing, check
      {' '}<a className="underline" href="https://dash.cloudflare.com/" target="_blank" rel="noreferrer">Cloudflare’s dashboard</a>.</p>
  </section>
}
