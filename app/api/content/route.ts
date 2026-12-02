import { setTimeout as delay } from 'node:timers/promises'
import { NextResponse, after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { isLoggedIn, requireAdmin } from '@/lib/auth'
import { parseSiteContent } from '@/lib/contentSchema'
import {
  CONTENT_READ_MS,
  defaultSiteContent,
  getPublicContent,
  getSiteContentForEditing,
  isCacheBehind,
  saveSiteContent,
  type SiteContent,
} from '@/lib/contentStore'
import { StorageError, VersionConflictError, readLimited } from '@/lib/storage'

// A slow save, plus the second refresh that follows its answer
export const maxDuration = 60

const MAX_BODY_BYTES = 256 * 1024
const VERSION_HEADER = 'x-content-version'

const messages = {
  unreadable: 'تعذرت قراءة المحتوى المحفوظ من التخزين، يرجى إعادة المحاولة بعد قليل',
  conflict: 'قام شخص آخر بحفظ محتوى أحدث. صدّر نسخة احتياطية من تعديلاتك، ثم أعد تحميل الصفحة وطبّقها من جديد',
}

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

function fail(error: string, status: number) {
  return reply({ success: false, error }, status)
}

function isJson(req: Request): boolean {
  return /^application\/json\s*(;|$)/i.test(req.headers.get('content-type') ?? '')
}

function refreshPages() {
  const refresh = () => revalidatePath('/', 'layout')
  try {
    refresh()
    // A read that began before the save ends after this refresh and puts the old content back into
    // the cache. It cannot outlast CONTENT_READ_MS, so a second refresh removes whatever it left,
    // and also covers a list() that is slow to show the save or a write that lands late.
    after(async () => {
      await delay(CONTENT_READ_MS + 1_000)
      refresh()
    })
  } catch (error) {
    // The content is already stored, and pages also refresh on their own after a while
    console.error('Error revalidating pages after a save:', error)
  }
}

async function save(content: SiteContent, expectedVersion: string | undefined, body: Record<string, unknown>) {
  try {
    const version = await saveSiteContent(content, expectedVersion)
    refreshPages()
    return reply({ success: true, ...body, version })
  } catch (error) {
    if (error instanceof VersionConflictError) return fail(messages.conflict, 409)

    console.error('Error saving site content:', error)
    if (!(error instanceof StorageError)) return fail('حدث خطأ غير متوقع ولم يتم حفظ التعديلات', 500)
    if (error.mayHaveLanded) refreshPages()
    return fail(error.publicMessage, 503)
  }
}

export async function GET(req: Request) {
  try {
    if (!isLoggedIn(req)) return reply({ success: true, data: await getPublicContent() })

    const { content, version } = await getSiteContentForEditing()
    if (version === null) return reply({ success: true, data: content })
    // Nobody may have noticed a write that landed after its save was answered with an error
    if (await isCacheBehind(version)) refreshPages()
    // The dashboard saves back only what came with `fresh`, and sends the version along
    return reply({ success: true, data: content, fresh: true, version })
  } catch (error) {
    console.error('Error reading site content:', error)
    return fail(messages.unreadable, 503)
  }
}

export async function POST(req: Request) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  if (!isJson(req)) return fail('يجب إرسال المحتوى بصيغة JSON', 415)

  let input: unknown
  try {
    const bytes = await readLimited(req.body, MAX_BODY_BYTES)
    if (!bytes) return fail('حجم المحتوى أكبر من الحد المسموح (256 كيلوبايت)', 413)
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return fail('المحتوى المرسل ليس بتنسيق JSON صحيح', 400)
  }

  const parsed = parseSiteContent(input)
  if (!parsed.ok) return fail(parsed.error, 400)

  const expectedVersion = req.headers.get(VERSION_HEADER)
  if (!expectedVersion) return fail(messages.conflict, 409)

  return save(parsed.data, expectedVersion, { message: 'Content saved successfully' })
}

// Reset to default
export async function PUT(req: Request) {
  const denied = await requireAdmin(req)
  if (denied) return denied

  // A reset has no body, and a browser cannot send a cross-site PUT without a CORS preflight,
  // so only a body of another type has to be refused
  if (req.headers.has('content-type') && !isJson(req)) return fail('يجب إرسال الطلب بصيغة JSON', 415)

  return save(defaultSiteContent, undefined, {
    message: 'Reset to defaults successfully',
    data: defaultSiteContent,
  })
}
