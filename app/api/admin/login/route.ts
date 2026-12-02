import { NextResponse } from 'next/server'
import {
  adminError,
  credentialsMatch,
  getDeviceId,
  rejectForeignOrigin,
  rejectUnconfigured,
  setLoginCookies,
} from '@/lib/auth'
import { createRateLimiter, getClientNetwork } from '@/lib/rateLimit'

const WINDOW_MS = 15 * 60 * 1000
const MAX_BODY_BYTES = 4096
const MAX_USERNAME_LENGTH = 200
const MAX_PASSWORD_LENGTH = 1000
const GLOBAL_KEY = 'all'

const perClient = createRateLimiter({ limit: 5, windowMs: WINDOW_MS, maxKeys: 2000 })

// Caps guessing from many (or forged) addresses. It lifts by itself as old attempts
// leave the window, and browsers that logged in before are not subject to it, so
// flooding the form cannot keep the real admin out of those.
const everyone = createRateLimiter({ limit: 50, windowMs: WINDOW_MS, maxKeys: 1 })

async function readCappedBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) return null
  if (!req.body) return ''

  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks).toString('utf8')
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
}

function parseLogin(raw: string): { username: string; password: string } | null {
  try {
    const { username, password } = JSON.parse(raw)
    if (typeof username !== 'string' || typeof password !== 'string') return null
    if (!username || username.length > MAX_USERNAME_LENGTH) return null
    if (!password || password.length > MAX_PASSWORD_LENGTH) return null
    return { username, password }
  } catch {
    return null
  }
}

function tooManyAttempts(retryAfterSeconds: number) {
  const minutes = Math.ceil(retryAfterSeconds / 60)
  return adminError(`محاولات دخول كثيرة، يرجى المحاولة مجدداً بعد ${minutes} دقيقة`, 429, {
    'Retry-After': String(retryAfterSeconds),
  })
}

export async function POST(req: Request) {
  const rejected = rejectForeignOrigin(req) ?? rejectUnconfigured()
  if (rejected) return rejected

  const raw = await readCappedBody(req).catch(() => '')
  if (raw === null) return adminError('بيانات الدخول أكبر من الحد المسموح', 413)

  const login = parseLogin(raw)
  if (!login) return adminError('بيانات الدخول غير صالحة', 400)

  // No await from here on: the attempt is counted and the credentials checked in one go
  const deviceId = getDeviceId(req)
  const clientKey = deviceId ? `device:${deviceId}` : `network:${getClientNetwork(req)}`

  const clientResult = perClient.take(clientKey)
  if (!clientResult.ok) return tooManyAttempts(clientResult.retryAfterSeconds)

  if (!deviceId) {
    const globalResult = everyone.take(GLOBAL_KEY)
    if (!globalResult.ok) {
      perClient.refund(clientKey)
      return tooManyAttempts(globalResult.retryAfterSeconds)
    }
  }

  if (!credentialsMatch(login.username, login.password)) {
    return adminError('اسم المستخدم أو كلمة المرور غير صحيحة', 401)
  }

  perClient.clear(clientKey)
  if (!deviceId) everyone.refund(GLOBAL_KEY)

  const res = NextResponse.json(
    { success: true, message: 'Authenticated successfully' },
    { headers: { 'Cache-Control': 'no-store' } }
  )
  setLoginCookies(req, res)
  return res
}
