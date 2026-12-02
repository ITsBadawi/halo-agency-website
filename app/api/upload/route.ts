import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth'
import { detectImageType } from '@/lib/imageType'
import { StorageError, readLimited, saveImage, storageBackend } from '@/lib/storage'

export const maxDuration = 60

// Vercel refuses request bodies above 4.5 MB before they reach this code
const MAX_IMAGE_BYTES = 4 * 1024 * 1024
// Room for the multipart boundaries and headers around the file
const MAX_BODY_BYTES = MAX_IMAGE_BYTES + 64 * 1024

const tooLarge = 'حجم الصورة أكبر من الحد المسموح (4 ميغابايت)'

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function fail(error: string, status: number) {
  return reply({ success: false, error }, status)
}

function uploadFailed(error: unknown) {
  console.error('Error handling upload:', error)
  return error instanceof StorageError
    ? fail(error.publicMessage, 503)
    : fail('حدث خطأ غير متوقع ولم يتم رفع الصورة', 500)
}

export async function POST(req: Request) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  if (storageBackend() === 'none') return uploadFailed(new StorageError('not-connected'))

  const contentType = req.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data\s*;/i.test(contentType)) return fail('لم يتم إرسال أي صورة', 400)

  let file: FormDataEntryValue | null
  try {
    const body = await readLimited(req.body, MAX_BODY_BYTES)
    if (!body) return fail(tooLarge, 413)
    const form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData()
    file = form.get('file')
  } catch {
    return fail('تعذرت قراءة الملف المرسل', 400)
  }

  if (!file || typeof file === 'string' || file.size === 0) return fail('لم يتم إرسال أي صورة', 400)
  if (file.size > MAX_IMAGE_BYTES) return fail(tooLarge, 413)

  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = detectImageType(bytes)
    if (!type) return fail('صيغة الملف غير مدعومة. الصيغ المسموحة: JPG و PNG و WebP و GIF و AVIF', 400)
    return reply({ success: true, url: await saveImage(bytes, type) })
  } catch (error) {
    return uploadFailed(error)
  }
}
