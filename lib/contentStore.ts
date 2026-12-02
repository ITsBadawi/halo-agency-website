import { unstable_cache } from 'next/cache'
import bundledDocument from '@/data/site-content.json'
import { parseSiteContent } from './contentSchema'
import { defaultSiteContent, type SiteContent } from './contentTypes'
import {
  EMPTY_VERSION,
  StorageError,
  documentCacheKey,
  listDocumentVersions,
  readDocumentFile,
  readDocumentVersion,
  storageBackend,
  withDeadline,
  writeDocumentFile,
  writeDocumentVersion,
  type StoredDocument,
} from './storage'

export * from './contentTypes'

// No read of the stored content, and so nothing that reads it into a cache, takes longer
export const CONTENT_READ_MS = 4_000

interface StoredContent {
  content: SiteContent
  version: string
}

// Importing the JSON puts it into the server bundle, whatever files the deployment carries
function getBundledContent(): SiteContent {
  const bundled = parseSiteContent(bundledDocument)
  return bundled.ok ? bundled.data : structuredClone(defaultSiteContent)
}

function parseStored({ text, version }: StoredDocument): SiteContent | null {
  let error = 'not JSON'
  try {
    const parsed = parseSiteContent(JSON.parse(text))
    if (parsed.ok) return parsed.data
    error = parsed.error
  } catch {}
  console.error(`Stored content ${version} is invalid and was skipped: ${error}`)
  return null
}

async function readBlobContent(): Promise<StoredContent | null> {
  return withDeadline(CONTENT_READ_MS, async (signal) => {
    const versions = await listDocumentVersions(signal)
    if (versions.length === 0) return null
    for (const candidate of versions.slice(0, 3)) {
      const content = parseStored(await readDocumentVersion(candidate, signal))
      // An older version stands in for an invalid one, but a save still replaces the newest
      if (content) return { content, version: versions[0].version }
    }
    throw new Error('None of the newest stored versions is valid')
  })
}

async function readFileContent(): Promise<StoredContent | null> {
  const stored = await readDocumentFile()
  if (!stored) return null
  const content = parseStored(stored)
  if (!content) throw new Error('The stored content file is invalid')
  return { content, version: stored.version }
}

// list() is a metered operation and every visitor needs the content, so reads share Next's cache.
// Saving expires it at once; the six hours only bound a missed invalidation. A read that throws is
// never stored. Next keys the entry by the function's source, which each bundle minifies in its own
// way: the fixed name lets pages and the API share one entry.
const readCachedBlobContent = unstable_cache(
  Object.assign((_cacheKey: string) => readBlobContent(), { toString: () => 'readBlobContent' }),
  ['halo-site-content'],
  { revalidate: 6 * 60 * 60 }
)

// Null means that nothing is stored. Throws when the store could not be read or holds nothing valid.
async function readStoredContent(): Promise<StoredContent | null> {
  switch (storageBackend()) {
    case 'none':
      return null
    case 'file':
      return readFileContent()
    case 'blob':
      return readBlobContent()
  }
}

// The last content this server read or saved, for when the store cannot be reached. It is never
// used while reads work, so it cannot hide what another server saved.
const memory = globalThis as { haloLastGoodContent?: SiteContent }

// For visitors. Throws when the stored content could not be read.
export async function getPublicContent(): Promise<SiteContent> {
  // .next/cache survives builds, and a build must not bake in what it remembers
  const building = process.env.NEXT_PHASE === 'phase-production-build'
  const stored =
    storageBackend() === 'blob' && !building
      ? await readCachedBlobContent(documentCacheKey())
      : await readStoredContent()
  return (memory.haloLastGoodContent = stored?.content ?? getBundledContent())
}

// A page takes over the shortest lifetime of the cached reads it makes
const keepPageBriefly = unstable_cache(async () => null, ['halo-read-failed'], { revalidate: 15 })

// For pages. Never throws.
export async function getSiteContent(): Promise<SiteContent> {
  try {
    return await getPublicContent()
  } catch (error) {
    console.error('Reading the stored content failed, using the last known content instead:', error)
    await keepPageBriefly().catch(() => {})
    return memory.haloLastGoodContent ?? getBundledContent()
  }
}

// For the editor: no cache and no fallback, because saving what they returned would overwrite the
// real content. Throws when the store cannot be read. The version is null when there is no store.
export async function getSiteContentForEditing(): Promise<{ content: SiteContent; version: string | null }> {
  const stored = await readStoredContent()
  return {
    content: stored?.content ?? getBundledContent(),
    version: storageBackend() === 'none' ? null : stored?.version ?? EMPTY_VERSION,
  }
}

// Whether visitors are being served another version than the one that was just read from the store
export async function isCacheBehind(version: string): Promise<boolean> {
  if (storageBackend() !== 'blob') return false
  try {
    const cached = await readCachedBlobContent(documentCacheKey())
    return (cached?.version ?? EMPTY_VERSION) !== version
  } catch {
    return false
  }
}

// Returns the new version and throws unless the content was durably stored. With `expectedVersion`,
// throws VersionConflictError when the store holds another version by now.
export async function saveSiteContent(content: SiteContent, expectedVersion?: string): Promise<string> {
  const parsed = parseSiteContent(content)
  if (!parsed.ok) throw new Error(parsed.error)
  const text = JSON.stringify(parsed.data, null, 2)

  const backend = storageBackend()
  if (backend === 'none') throw new StorageError('not-connected')
  const write = backend === 'blob' ? writeDocumentVersion : writeDocumentFile
  const version = await write(text, expectedVersion)
  memory.haloLastGoodContent = parsed.data
  return version
}
