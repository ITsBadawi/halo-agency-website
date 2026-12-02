import { readLocalImage } from '@/lib/storage'

// Images uploaded to the local disk. Files that were in public/uploads at build time never get
// here, and neither do images in Vercel Blob, which have a URL of their own.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  const image = await readLocalImage(name)
  if (!image) {
    return new Response('Not found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  return new Response(image.bytes, {
    headers: {
      'Content-Type': image.type.mime,
      'Content-Length': String(image.bytes.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  })
}
