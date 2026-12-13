import { json } from './http.js'

export const receiptFileLimit = 1_000_000
const receiptStorageLimit = 200_000_000

export async function receiptMetrics(db: D1Database, enabled: boolean) {
  const usage = await db.prepare('SELECT bytes_used, file_count FROM statement_receipt_usage WHERE id = 1')
    .first<{ bytes_used: number; file_count: number }>()
  return json({
    enabled, bytesUsed: usage?.bytes_used ?? 0, fileCount: usage?.file_count ?? 0,
    storageLimit: receiptStorageLimit, fileLimit: receiptFileLimit,
  })
}
