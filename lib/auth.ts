import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

interface AdminCredentials {
  username: string
  password: string
}

type TokenKind = 'session' | 'device'

// `device` outlives the session and grants no access. It marks a browser that has
// logged in before, so the global login limit cannot be used to lock it out.
const tokens = {
  session: { cookie: 'halo_admin', maxAge: 8 * 60 * 60 },
  device: { cookie: 'halo_admin_device', maxAge: 180 * 24 * 60 * 60 },
}

const messages = {
  unconfigured: 'لوحة التحكم غير مهيأة: لم يتم ضبط بيانات الدخول على الخادم',
  foreignOrigin: 'تم رفض الطلب لأنه لم يصدر من الموقع نفسه',
  unauthenticated: 'انتهت الجلسة، يرجى تسجيل الدخول من جديد',
}

export function adminError(error: string, status: number, headers?: Record<string, string>) {
  return NextResponse.json(
    { success: false, error },
    { status, headers: { 'Cache-Control': 'no-store', ...headers } }
  )
}

// There are deliberately no fallback credentials: without both variables nobody gets in.
// `echo value | vercel env add` stores a trailing line break that nobody could ever type.
function getCredentials(): AdminCredentials | null {
  const username = process.env.ADMIN_USERNAME?.trim()
  const password = process.env.ADMIN_PASSWORD?.replace(/[\r\n]+$/, '')
  if (!username || !password?.trim()) return null
  return { username, password }
}

// Hashing first gives timingSafeEqual the equal lengths it needs
function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(a), digest(b))
}

let derivedKey: { source: string; key: Buffer } | null = null

// The credentials are always part of the key, so changing either of them (or
// ADMIN_SESSION_SECRET) ends every session. scrypt is slow on purpose: without a
// secret, a token holder could otherwise guess the password offline.
function getSigningKey({ username, password }: AdminCredentials): Buffer {
  const source = JSON.stringify([username, password, process.env.ADMIN_SESSION_SECRET ?? ''])
  if (derivedKey?.source !== source) {
    derivedKey = {
      source,
      key: scryptSync(source, 'halo-admin-token-v1', 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }),
    }
  }
  return derivedKey.key
}

function sign(payload: string, credentials: AdminCredentials): string {
  return createHmac('sha256', getSigningKey(credentials)).update(payload).digest('base64url')
}

function createToken(kind: TokenKind, credentials: AdminCredentials): string {
  const expires = Math.floor(Date.now() / 1000) + tokens[kind].maxAge
  const payload = `${kind}.${expires}.${randomBytes(16).toString('base64url')}`
  return `${payload}.${sign(payload, credentials)}`
}

// Returns the token's random id, or null when it is malformed, forged or expired
function verifyToken(kind: TokenKind, token: string, credentials: AdminCredentials): string | null {
  const match = /^(session|device)\.(\d{10})\.([\w-]{22})\.([\w-]{43})$/.exec(token)
  if (!match || match[1] !== kind) return null

  const [, , expires, id, signature] = match
  if (!safeEqual(signature, sign(`${kind}.${expires}.${id}`, credentials))) return null
  return Number(expires) > Date.now() / 1000 ? id : null
}

function isSecureRequest(req: Request): boolean {
  const forwarded = req.headers.get('x-forwarded-proto')?.split(',')[0].trim()
  return forwarded ? forwarded === 'https' : req.url.startsWith('https:')
}

// Browsers only accept the __Host- prefix together with Secure, and plain HTTP has
// to keep working for `next start` on 127.0.0.1
function cookieName(kind: TokenKind, secure: boolean): string {
  return secure ? `__Host-${tokens[kind].cookie}` : tokens[kind].cookie
}

function readToken(req: Request, kind: TokenKind): string {
  const name = cookieName(kind, isSecureRequest(req))
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim()
    }
  }
  return ''
}

function setTokenCookie(req: Request, res: NextResponse, kind: TokenKind, value: string, maxAge: number) {
  const secure = isSecureRequest(req)
  res.cookies.set({
    name: cookieName(kind, secure),
    value,
    maxAge,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure,
  })
}

export function setLoginCookies(req: Request, res: NextResponse) {
  const credentials = getCredentials()
  if (!credentials) return
  for (const kind of ['session', 'device'] as const) {
    setTokenCookie(req, res, kind, createToken(kind, credentials), tokens[kind].maxAge)
  }
}

// Tokens are stateless, so this ends the session in this browser only. Changing the
// password or ADMIN_SESSION_SECRET is what revokes every token at once.
export function clearSessionCookie(req: Request, res: NextResponse) {
  setTokenCookie(req, res, 'session', '', 0)
}

export function isLoggedIn(req: Request): boolean {
  const credentials = getCredentials()
  return credentials !== null && verifyToken('session', readToken(req, 'session'), credentials) !== null
}

export function getDeviceId(req: Request): string | null {
  const credentials = getCredentials()
  return credentials && verifyToken('device', readToken(req, 'device'), credentials)
}

export function credentialsMatch(username: string, password: string): boolean {
  const credentials = getCredentials()
  if (!credentials) return false
  const usernameMatches = safeEqual(username, credentials.username)
  const passwordMatches = safeEqual(password, credentials.password)
  return usernameMatches && passwordMatches
}

function isSameOrigin(req: Request): boolean {
  const fetchSite = req.headers.get('sec-fetch-site')
  if (fetchSite === 'cross-site') return false

  const origin = req.headers.get('origin')
  if (!origin) return fetchSite === 'same-origin'

  // A page on another site cannot set x-forwarded-host without a CORS preflight,
  // so it is safe to prefer it over the internal host a proxy may have put in `host`
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host')
  if (!host) return false
  try {
    const { protocol, host: originHost } = new URL(origin)
    if (isSecureRequest(req) && protocol !== 'https:') return false
    // Parsing both sides drops the default port and evens out the letter case
    return originHost !== '' && new URL(`${protocol}//${host}`).host === originHost
  } catch {
    return false
  }
}

export function rejectForeignOrigin(req: Request): Response | null {
  return isSameOrigin(req) ? null : adminError(messages.foreignOrigin, 403)
}

export function rejectUnconfigured(): Response | null {
  return getCredentials() ? null : adminError(messages.unconfigured, 503)
}

// Guard for admin-only routes: null lets the request through, otherwise return the response as is
export async function requireAdmin(req: Request): Promise<Response | null> {
  const rejected = rejectUnconfigured()
  if (rejected) return rejected

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const foreign = rejectForeignOrigin(req)
    if (foreign) return foreign
  }

  return isLoggedIn(req) ? null : adminError(messages.unauthenticated, 401)
}
