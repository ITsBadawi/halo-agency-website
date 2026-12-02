import { defaultSiteContent, type SiteContent } from './contentTypes'

const SHORT_TEXT = 300
const LONG_TEXT = 2000
const MAX_IMAGES_PER_ROW = 60
const MAX_URL = 2048

const longFields = new Set(['subtitleEn', 'subtitleAr', 'phraseEn', 'phraseAr'])

// Tab and line breaks are fine in a text. The other control characters never are, and a NUL
// would make the server HTML differ from what React renders in the browser.
const textControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const loneSurrogate = /\p{Surrogate}/u
const urlForbidden = /[\u0000-\u001f\u007f-\u009f\\]/

class InvalidContent extends Error {}

type Fields = Record<string, unknown>

function asObject(value: unknown, path: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidContent(`محتوى غير صالح: القسم (${path}) مفقود أو ليس بالصيغة الصحيحة`)
  }
  return value as Fields
}

// Own properties only, so nothing is ever read from a prototype
function own(fields: Fields, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined
}

function parseText(value: unknown, path: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw new InvalidContent(`قيمة الحقل (${path}) يجب أن تكون نصاً`)
  }
  if (value.length > maxLength) {
    throw new InvalidContent(`نص الحقل (${path}) أطول من الحد المسموح (${maxLength} حرف)`)
  }
  if (textControls.test(value) || loneSurrogate.test(value)) {
    throw new InvalidContent(`نص الحقل (${path}) يحتوي على رموز غير مسموحة`)
  }
  return value
}

// The defaults name every known field: whatever else the input carries is dropped, and a field
// the input does not have keeps its default text.
function parseGroup<T extends object>(value: unknown, defaults: T, path: string): T {
  const input = asObject(value, path)
  const texts: Record<string, string> = {}
  for (const [key, fallback] of Object.entries(defaults) as [string, string][]) {
    const given = own(input, key)
    texts[key] = given === undefined
      ? fallback
      : parseText(given, `${path}.${key}`, longFields.has(key) ? LONG_TEXT : SHORT_TEXT)
  }
  return texts as T
}

function isHttpsUrl(value: string): boolean {
  if (!/^https:\/\//i.test(value) || urlForbidden.test(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

function isSitePath(value: string): boolean {
  return value.startsWith('/') && !value.includes('//') && !urlForbidden.test(value)
}

function parseImageRow(value: unknown, fallback: string[], path: string): string[] {
  if (value === undefined) return [...fallback]
  if (!Array.isArray(value)) {
    throw new InvalidContent(`قائمة الصور (${path}) غير صالحة`)
  }
  if (value.length > MAX_IMAGES_PER_ROW) {
    throw new InvalidContent(`قائمة الصور (${path}) تتجاوز الحد المسموح (${MAX_IMAGES_PER_ROW} صورة)`)
  }
  return Array.from(value, (src: unknown, index) => {
    const isUrl = typeof src === 'string' && src.length <= MAX_URL && (isHttpsUrl(src) || isSitePath(src))
    if (!isUrl || loneSurrogate.test(src)) {
      throw new InvalidContent(
        `رابط الصورة رقم ${index + 1} في (${path}) غير صالح: يجب أن يبدأ بـ https:// أو أن يكون مساراً داخل الموقع`
      )
    }
    return src
  })
}

function parse(input: unknown): SiteContent {
  const root = asObject(input, 'content')
  const defaults = defaultSiteContent

  const contact = parseGroup(own(root, 'contact'), defaults.contact, 'contact')
  if (contact.instagram && !isHttpsUrl(contact.instagram)) {
    throw new InvalidContent('رابط انستغرام (contact.instagram) يجب أن يبدأ بـ https:// أو يُترك فارغاً')
  }

  const sections = asObject(own(root, 'sections'), 'sections')
  const section = <K extends keyof SiteContent['sections']>(key: K): SiteContent['sections'][K] => {
    const given = own(sections, key)
    return parseGroup(given === undefined ? {} : given, defaults.sections[key], `sections.${key}`)
  }

  const wall = asObject(own(root, 'portfolioWall'), 'portfolioWall')
  const row = (key: keyof SiteContent['portfolioWall']) =>
    parseImageRow(own(wall, key), defaults.portfolioWall[key], `portfolioWall.${key}`)

  return {
    contact,
    sections: {
      hero: section('hero'),
      chapter1: section('chapter1'),
      chapter2: section('chapter2'),
      chapter3: section('chapter3'),
      works: section('works'),
      contact: section('contact'),
      footer: section('footer'),
    },
    portfolioWall: {
      row1: row('row1'),
      row2: row('row2'),
      row3: row('row3'),
      row4: row('row4'),
    },
  }
}

export function parseSiteContent(
  input: unknown
): { ok: true; data: SiteContent } | { ok: false; error: string } {
  try {
    return { ok: true, data: parse(input) }
  } catch (error) {
    if (error instanceof InvalidContent) return { ok: false, error: error.message }
    throw error
  }
}
