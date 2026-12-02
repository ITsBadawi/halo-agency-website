export interface ImageType {
  ext: 'jpg' | 'png' | 'webp' | 'gif' | 'avif'
  mime: string
}

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'

// Decides from the file's own bytes; the name and the type sent by the browser prove nothing
export function detectImageType(bytes: Uint8Array): ImageType | null {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end))

  if (text(0, 3) === '\xff\xd8\xff') return { ext: 'jpg', mime: 'image/jpeg' }
  if (text(0, 8) === PNG_SIGNATURE && text(12, 16) === 'IHDR') return { ext: 'png', mime: 'image/png' }
  if (text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a') return { ext: 'gif', mime: 'image/gif' }
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' && /^VP8[ LX]$/.test(text(12, 16))) {
    return { ext: 'webp', mime: 'image/webp' }
  }

  // AVIF is an ISO media file: box size, 'ftyp', major brand, version, compatible brands.
  // HEIC and MP4 use the same container, so one of the brands has to say AVIF.
  if (text(4, 8) === 'ftyp') {
    const boxSize = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0)
    const end = Math.min(boxSize, bytes.length, 256)
    for (let at = 8; at + 4 <= end; at += 4) {
      if (at !== 12 && (text(at, at + 4) === 'avif' || text(at, at + 4) === 'avis')) {
        return { ext: 'avif', mime: 'image/avif' }
      }
    }
  }

  return null
}
