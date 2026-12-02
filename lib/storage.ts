import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { detectImageType, type ImageType } from './imageType'

// blob: Vercel Blob. file: the local disk (development, self-hosting).
// none: Vercel without a Blob store, where the disk is read-only and nothing can be saved.
export type StorageBackend = 'blob' | 'file' | 'none'

const DOCUMENT_VERSIONS_KEPT = 10
const DOCUMENT_MAX_BYTES = 1024 * 1024
const DOCUMENT_WRITE_MS = 10_000
const DOCUMENT_CLEANUP_MS = 5_000
const IMAGE_WRITE_MS = 25_000
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60

const publicMessages = {
  'not-connected': 'لم يتم الحفظ: التخزين غير متصل بالموقع. يجب ربط Vercel Blob بالمشروع ثم إعادة المحاولة',
  'private-store': 'تعذر الحفظ: مخزن Vercel Blob المتصل بالموقع خاص (Private). يجب إنشاء مخزن عام (Public) وربطه بالمشروع',
  failed: 'تعذر الحفظ في التخزين، يرجى إعادة المحاولة بعد قليل',
}

export class StorageError extends Error {
  readonly publicMessage: string

  constructor(
    reason: keyof typeof publicMessages,
    cause?: unknown,
    // The write was on its way when it failed, so the store may hold it anyway
    readonly mayHaveLanded = false
  ) {
    super(`Storage ${reason}`, { cause })
    this.publicMessage = publicMessages[reason]
  }
}

// Somebody saved after the content that is being saved was loaded
export class VersionConflictError extends Error {}

function storageFailure(error: unknown, mayHaveLanded = false): StorageError {
  // The client has no error class for this one
  const isPrivate = error instanceof Error && /private (store|access)/i.test(error.message)
  return isPrivate ? new StorageError('private-store', error) : new StorageError('failed', error, mayHaveLanded)
}

// `vercel dev` and a pulled .env set VERCEL too, but the disk there is an ordinary one
function isDeployedOnVercel(): boolean {
  return Boolean(process.env.VERCEL) && process.env.VERCEL_ENV !== 'development'
}

function readWriteToken(): string | undefined {
  return process.env.BLOB_READ_WRITE_TOKEN?.trim() || undefined
}

export function storageBackend(): StorageBackend {
  if (readWriteToken()) return 'blob'
  // A store connected through OIDC has an id and no token. On Vercel the OIDC token comes with
  // each request, so its environment variable cannot be required there.
  const hasOidc = isDeployedOnVercel() || Boolean(process.env.VERCEL_OIDC_TOKEN)
  if (process.env.BLOB_STORE_ID?.trim() && hasOidc) return 'blob'
  return isDeployedOnVercel() ? 'none' : 'file'
}

// Null means the stream is longer than maxBytes. Nothing beyond that is kept, but reading goes on
// for a while: closing the connection on a client that is still sending hides the answer from it.
export async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = stream?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes * 8) {
      await reader.cancel().catch(() => {})
      return null
    }
    if (size > maxBytes) chunks.length = 0
    else chunks.push(value)
  }
  if (size > maxBytes) return null

  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

// The Blob client retries a failing request for minutes, sleeps through an abort, and retries
// after a TimeoutError. So the deadline does not wait for it, and abort() only stops what is left.
export async function withDeadline<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Storage did not answer within ${ms} ms`))
      controller.abort()
    }, ms)
  })
  try {
    return await Promise.race([run(controller.signal), deadline])
  } finally {
    clearTimeout(timer)
  }
}

// Without an explicit token the client looks for OIDC credentials first, which can mean
// a network call and can pick a store this token does not belong to.
function blobOptions(abortSignal: AbortSignal) {
  const token = readWriteToken()
  return token ? { token, abortSignal } : { abortSignal }
}

// ---- Content document ----

// A stored document as raw text, with a name for exactly this version of it
export interface StoredDocument {
  text: string
  version: string
}

// The version of a store that holds no document yet
export const EMPTY_VERSION = 'empty'

let lastWrite: Promise<unknown> = Promise.resolve()

// Comparing the version and writing must not interleave with another save of this server.
// Between two servers a moment remains in which both can compare before either has written.
function oneAtATime<T>(write: () => Promise<T>): Promise<T> {
  const result = lastWrite.then(write)
  lastWrite = result.catch(() => {})
  return result
}

// ---- Content document in Vercel Blob ----
//
// A public blob is served through a CDN which the client cannot bypass (`useCache: false` works
// for private blobs only), so a document overwritten in place could be read stale. Every save
// therefore creates a new pathname that is never written again, and list(), which asks the Blob
// API and not the CDN, tells which one is the newest.

export interface DocumentVersion {
  version: string
  url: string
  stamp: number
}

// Previews and local runs usually share the production store, and must not edit the live site
function versionPrefix(): string {
  const environment = process.env.VERCEL_ENV
  return `content/${environment === 'production' || environment === 'preview' ? environment : 'local'}/`
}

// Pages and routes are separate bundles with separate module state. What they share is globalThis.
const shared = globalThis as { haloProcessId?: string }
const processId = (shared.haloProcessId ??= randomUUID())

// Next's data cache outlives a build, and outside Vercel it also outlives its invalidations, which
// are kept in memory. So every deployment, or every process elsewhere, has an entry of its own.
export function documentCacheKey(): string {
  const storeId = readWriteToken()?.split('_')[3] ?? process.env.BLOB_STORE_ID ?? ''
  return `${storeId}/${versionPrefix()}${process.env.VERCEL_DEPLOYMENT_ID || processId}`
}

// Newest first, in an order every reader agrees on
export async function listDocumentVersions(signal: AbortSignal): Promise<DocumentVersion[]> {
  const { list } = await import('@vercel/blob')
  const prefix = versionPrefix()
  const versions: DocumentVersion[] = []
  let cursor: string | undefined
  do {
    const page = await list({ prefix, cursor, ...blobOptions(signal) })
    for (const { pathname, url } of page.blobs) {
      const match = /^((\d{15})-[0-9a-f-]{36})\.json$/.exec(pathname.slice(prefix.length))
      if (match) versions.push({ version: match[1], url, stamp: Number(match[2]) })
    }
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  return versions.sort((a, b) => (a.version < b.version ? 1 : -1))
}

export async function readDocumentVersion(
  { version, url }: DocumentVersion,
  signal: AbortSignal
): Promise<StoredDocument> {
  const { get } = await import('@vercel/blob')
  const result = await get(url, { access: 'public', ...blobOptions(signal) })
  const bytes = result?.stream ? await readLimited(result.stream, DOCUMENT_MAX_BYTES) : null
  if (!bytes) throw new Error(`Stored content ${version} is missing or too large`)
  return { text: new TextDecoder().decode(bytes), version }
}

async function settleAndPrune(saved: string, signal: AbortSignal): Promise<void> {
  const { del } = await import('@vercel/blob')
  let versions = await listDocumentVersions(signal)
  // Nothing promises that list() sees a write at once, and the pages are rendered again as soon
  // as the save returns. Waiting briefly keeps them from rendering the version before.
  for (let attempt = 0; attempt < 3 && !versions.some(({ version }) => version === saved); attempt++) {
    await delay(300)
    versions = await listDocumentVersions(signal)
  }
  const old = versions.slice(DOCUMENT_VERSIONS_KEPT).map(({ url }) => url)
  if (old.length > 0) await del(old, blobOptions(signal))
}

async function addDocumentVersion(text: string, expected?: string): Promise<string> {
  let sent = false
  let version: string
  try {
    version = await withDeadline(DOCUMENT_WRITE_MS, async (signal) => {
      const { put } = await import('@vercel/blob')
      const newest = (await listDocumentVersions(signal))[0]
      if (expected !== undefined && expected !== (newest?.version ?? EMPTY_VERSION)) {
        // A save that was answered with an error can have landed: repeating it is not a conflict
        if (!newest || (await readDocumentVersion(newest, signal)).text !== text) throw new VersionConflictError()
        return newest.version
      }

      // Counting on from the newest version keeps saves in order when two servers' clocks differ.
      // Two saves at the same moment get different names, and the same one wins for every reader.
      const stamp = Math.max(Date.now(), (newest?.stamp ?? 0) + 1)
      const name = `${String(stamp).padStart(15, '0')}-${randomUUID()}`
      signal.throwIfAborted()
      sent = true
      await put(`${versionPrefix()}${name}.json`, text, {
        access: 'public',
        contentType: 'application/json; charset=utf-8',
        addRandomSuffix: false,
        // The name is unique, so this only lets the client repeat a request whose answer was lost
        allowOverwrite: true,
        ...blobOptions(signal),
      })
      return name
    })
  } catch (error) {
    throw error instanceof VersionConflictError ? error : storageFailure(error, sent)
  }

  if (sent) {
    try {
      await withDeadline(DOCUMENT_CLEANUP_MS, (signal) => settleAndPrune(version, signal))
    } catch (error) {
      console.warn('The content was saved, but removing old versions failed:', error)
    }
  }
  return version
}

// Returns the new version. With `expected`, writes only if that is still the newest one.
export function writeDocumentVersion(text: string, expected?: string): Promise<string> {
  return oneAtATime(() => addDocumentVersion(text, expected))
}

// ---- Content document on the local disk ----

const documentFile = path.join(process.cwd(), 'data', 'site-content.json')

function errorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined
}

// Windows refuses a rename while another process (a reader, a virus scanner) has the target open
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fs.rename(from, to)
    } catch (error) {
      if (attempt === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(String(errorCode(error)))) throw error
      await delay(attempt * 20)
    }
  }
}

// Readers see the old file or the new one, never half of it
async function writeFileAtomically(file: string, data: string | Uint8Array): Promise<void> {
  const temporary = path.join(path.dirname(file), `.${randomUUID()}.tmp`)
  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(temporary, data, { flag: 'wx', flush: true })
    await renameWithRetry(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw storageFailure(error)
  }
}

function fileVersion(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

// Synchronous on purpose: an asynchronous read keeps the file open across several turns of the
// event loop, and on Windows a save cannot replace the file while a visitor has it open.
export async function readDocumentFile(): Promise<StoredDocument | null> {
  try {
    const text = readFileSync(documentFile, 'utf-8')
    return { text, version: fileVersion(text) }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

async function replaceDocumentFile(text: string, expected?: string): Promise<string> {
  if (expected !== undefined) {
    const stored = await readDocumentFile().catch((error) => {
      throw storageFailure(error)
    })
    if (expected !== (stored?.version ?? EMPTY_VERSION)) {
      if (stored?.text !== text) throw new VersionConflictError()
      return stored.version
    }
  }
  await writeFileAtomically(documentFile, text)
  return fileVersion(text)
}

// Returns the new version. With `expected`, writes only if that is still the stored one.
export function writeDocumentFile(text: string, expected?: string): Promise<string> {
  return oneAtATime(() => replaceDocumentFile(text, expected))
}

// ---- Images ----

// Not path.join: the build follows it and would copy every uploaded image into every function
const uploadsDir = [process.cwd(), 'data', 'uploads'].join(path.sep)
// Where uploads were kept before. `next start` serves only the files that were there when it
// started, so the uploads route covers the rest.
const legacyUploadsDir = [process.cwd(), 'public', 'uploads'].join(path.sep)

const uploadName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp|gif|avif)$/
const legacyUploadName = /^\d{13}-[A-Za-z0-9_-]{0,30}\.(?:jpe?g|png|webp|gif|avif)$/i

// Stores the image and returns the URL that shows it
export async function saveImage(bytes: Uint8Array<ArrayBuffer>, type: ImageType): Promise<string> {
  const name = `${randomUUID()}.${type.ext}`

  switch (storageBackend()) {
    case 'none':
      throw new StorageError('not-connected')
    case 'file':
      await writeFileAtomically([uploadsDir, name].join(path.sep), bytes)
      return `/uploads/${name}`
    case 'blob':
      try {
        return await withDeadline(IMAGE_WRITE_MS, async (signal) => {
          const { put } = await import('@vercel/blob')
          const { url } = await put(`uploads/${name}`, Buffer.from(bytes), {
            access: 'public',
            contentType: type.mime,
            addRandomSuffix: false,
            allowOverwrite: true,
            cacheControlMaxAge: ONE_YEAR_SECONDS,
            ...blobOptions(signal),
          })
          return url
        })
      } catch (error) {
        throw storageFailure(error)
      }
  }
}

// Null for every name that is not one this site could have created
export async function readLocalImage(
  name: string
): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: ImageType } | null> {
  const dir = uploadName.test(name) ? uploadsDir : legacyUploadName.test(name) ? legacyUploadsDir : null
  if (!dir) return null
  try {
    const bytes = new Uint8Array(await fs.readFile([dir, name].join(path.sep)))
    const type = detectImageType(bytes)
    return type && { bytes, type }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}
