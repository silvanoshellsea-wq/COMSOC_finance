import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { Entry, Statement } from './statementModel'

type StoredStatement = Omit<Statement, 'entries'> & {
  entries: (Omit<Entry, 'receipts'> & { receipts?: { id: string; name: string; type: string; items: number[]; number?: string }[] })[]
}

export function useStatements() {
  const [statements, setStatements] = useState<Statement[]>([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(0)
  const [error, setError] = useState('')
  const current = useRef(statements)
  const versions = useRef(new Map<string, number>())
  const uploaded = useRef(new WeakSet<File>())
  const queue = useRef(Promise.resolve())
  const failed = useRef(false)

  async function reload(signal?: AbortSignal) {
    setLoading(true)
    try {
      const rows = await api<{ revision: number; statement: StoredStatement }[]>('statements')
      const results = rows.map(({ statement }) => ({
        ...statement,
        entries: statement.entries.map(({ receipts, ...entry }) => ({
          ...entry,
          receipts: receipts?.map(({ id, name, type, items, number }) => ({
            id, items, number, file: { name, type, url: '/api/statements/' + statement.id + '/' + entry.id + '/' + id },
          })),
        })),
      }))
      if (signal?.aborted) return
      versions.current = new Map(rows.map(({ revision, statement }) => [statement.id, revision]))
      current.current = results
      setStatements(results)
      failed.current = false
      setError('')
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : 'Could not load saved statements.')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void reload(controller.signal)
    return () => controller.abort()
  }, [])

  function change(id: string, update: (statement: Statement | undefined) => Statement | undefined) {
    if (loading || failed.current) return
    const previous = current.current.find((row) => row.id === id)
    const next = update(previous)
    const rows = previous
      ? current.current.flatMap((row) => row.id === id ? (next ? [next] : []) : [row])
      : next ? [...current.current, next] : current.current
    current.current = rows
    setStatements(rows)

    setPending((count) => count + 1)
    queue.current = queue.current.then(async () => {
      if (failed.current) return
      const form = new FormData()
      const files: File[] = []
      form.set('revision', String(versions.current.get(id) ?? 0))
      if (next) {
        form.set('statement', JSON.stringify({
          ...next,
          entries: next.entries.map(({ receipts, ...entry }) => ({
            ...entry,
            receipts: receipts?.map(({ id: receiptId, file, items, number }) => {
              if (file instanceof File && !uploaded.current.has(file)) {
                form.set('receipt:' + entry.id + ':' + receiptId, file)
                files.push(file)
              }
              return { id: receiptId, items, number }
            }),
          })),
        }))
      } else form.set('delete', 'yes')
      const result = await api<{ revision: number }>('statements/' + id, form)
      versions.current.set(id, result.revision)
      for (const file of files) uploaded.current.add(file)
    }).catch((failure: unknown) => {
      failed.current = true
      setError(failure instanceof Error ? failure.message : 'Could not save the statement.')
    }).finally(() => setPending((count) => count - 1))
  }

  return { statements, change, loading, pending, error, reload }
}
