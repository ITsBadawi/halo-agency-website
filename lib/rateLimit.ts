import { isIP } from 'node:net'

export interface RateLimitResult {
  ok: boolean
  retryAfterSeconds: number
}

interface RateLimiterOptions {
  limit: number
  windowMs: number
  maxKeys: number
}

// Sliding window kept in memory. Every server instance has its own copy and a
// cold start begins empty, so on Vercel the real ceiling is `limit` times the
// number of live instances. A hard global limit would need shared storage.
export function createRateLimiter({ limit, windowMs, maxKeys }: RateLimiterOptions) {
  const attempts = new Map<string, number[]>()

  return {
    // Counts the attempt before it is checked, so parallel requests cannot slip
    // past the limit. A refused attempt is not counted: hammering a locked key
    // never extends the lock.
    take(key: string): RateLimitResult {
      const now = Date.now()
      const recent = (attempts.get(key) ?? []).filter((time) => now - time < windowMs)

      if (recent.length >= limit) {
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) }
      }

      // Re-inserting keeps the Map ordered by last attempt, so the first key is the stalest
      attempts.delete(key)
      if (attempts.size >= maxKeys) {
        const stalest = attempts.keys().next()
        if (!stalest.done) attempts.delete(stalest.value)
      }
      attempts.set(key, [...recent, now])
      return { ok: true, retryAfterSeconds: 0 }
    },

    // Gives back the latest attempt
    refund(key: string) {
      const remaining = (attempts.get(key) ?? []).slice(0, -1)
      if (remaining.length > 0) attempts.set(key, remaining)
      else attempts.delete(key)
    },

    clear(key: string) {
      attempts.delete(key)
    },
  }
}

// One IPv6 customer usually controls a whole /64, so addresses inside it share a key
function networkOf(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return mapped[1]
  if (isIP(ip) === 4) return ip

  const [head, tail] = ip.toLowerCase().split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(':') : []
    while (groups.length + tailGroups.length < 8) groups.push('0')
    groups.push(...tailGroups)
  }
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')
}

// Vercel's proxy writes x-vercel-forwarded-for and x-real-ip itself; the first one
// also survives another proxy placed in front of Vercel. Anywhere else these are
// plain client input, and only the right-most x-forwarded-for entry comes from the
// nearest proxy. With no proxy at all even that one can be forged, which is why the
// login route also has a global limit.
export function getClientNetwork(req: Request): string {
  const raw = process.env.VERCEL
    ? req.headers.get('x-vercel-forwarded-for') ?? req.headers.get('x-real-ip')
    : req.headers.get('x-forwarded-for')
  const ip = (raw ?? '').split(',').pop()?.trim() ?? ''
  return isIP(ip) ? networkOf(ip) : 'unknown'
}
