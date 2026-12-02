import { NextResponse } from 'next/server'
import { isLoggedIn } from '@/lib/auth'

// Always 200: "not logged in" is a normal answer for the login page, not an error
export async function GET(req: Request) {
  return NextResponse.json(
    { success: true, data: { authenticated: isLoggedIn(req) } },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
