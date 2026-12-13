export type Row = Record<string, string | number | null>
export type User = { username: string; display_name: string; role: 'treasurer' | 'auditor' }
export type Session = { user: User | null; setupRequired: boolean; receiptUploads: boolean; databaseReceipts: boolean; browserPasswordDerivation: string | null }

export async function passwordFields(data: FormData, publicSalt: string | null, fields: Record<string, string>) {
  const values = Object.fromEntries(data)
  if (!publicSalt) return values
  const encoder = new TextEncoder()
  for (const [field, username] of Object.entries(fields)) {
    const value = String(values[field] ?? '')
    if (!value.trim() || value.length < 12 || value.length > 128) throw new Error('Use a password of 12 to 128 characters.')
    const key = await crypto.subtle.importKey('raw', encoder.encode(value), 'PBKDF2', false, ['deriveBits'])
    const salt = encoder.encode('comsoc-finance:v2:' + publicSalt + ':' + username)
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, key, 256)
    values[field] = Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  return values
}

export async function api<T>(resource: string, data?: FormData | Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const isUpload = data instanceof FormData
  const response = await fetch('/api/' + resource, data === undefined ? { signal } : {
    signal,
    method: 'POST',
    headers: isUpload ? undefined : { 'Content-Type': 'application/json' },
    body: isUpload ? data : JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Request failed.')
  return result as T
}

export function money(value: number) {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(value / 100)
}
