import { NextResponse } from 'next/server'
import { clearSessionCookie, rejectForeignOrigin } from '@/lib/auth'

export async function POST(req: Request) {
  const rejected = rejectForeignOrigin(req)
  if (rejected) return rejected

  const res = NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } })
  clearSessionCookie(req, res)
  return res
}
