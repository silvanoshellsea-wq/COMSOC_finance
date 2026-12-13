export const databaseReceiptLimit = 1_000_000
export const localReceiptLimit = 5 * 1024 * 1024
export const receiptTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']

export async function prepareReceipt(file: File, limit: number) {
  if (!file.size || !receiptTypes.includes(file.type)) throw new Error('Choose an image or PDF.')
  if (limit !== databaseReceiptLimit || file.size <= 500_000 || ['application/pdf', 'image/gif'].includes(file.type)) {
    if (file.size > limit) throw new Error(limit === databaseReceiptLimit ? 'This file must be 1 MB or less.' : 'This file must be under 5 MB.')
    return file
  }

  const image = await createImageBitmap(file).catch(() => { throw new Error('This image could not be opened for compression.') })
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image compression is unavailable in this browser.')
    let smallest: Blob = file
    const firstSize = Math.min(2200, Math.max(image.width, image.height))
    for (const maxSide of [firstSize, Math.round(firstSize * .82)]) {
      const scale = maxSide / Math.max(image.width, image.height)
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of [.85, .72, .6]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
        if (!blob) continue
        if (blob.size < smallest.size) smallest = blob
        if (smallest.size <= 500_000) break
      }
      if (smallest.size <= 500_000) break
    }
    if (smallest.size > limit) throw new Error('The photo is still over 1 MB after compression. Try cropping it or using a smaller photo.')
    return smallest === file ? file : new File([smallest], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } finally { image.close() }
}
