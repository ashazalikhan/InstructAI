import { type NextRequest } from 'next/server'
import { updateSession } from './utils/supabase/middleware'

export async function proxy(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - / (the home page only: public, and must open even if Supabase is down)
     * - speed-test.bin (a login check would slow the measurement)
     * - audio-processor.js (calls need no login, so they must not wait on Supabase)
     * - api/call (same reason)
     * Feel free to modify this pattern to include more paths.
     */
    '/((?!$|_next/static|_next/image|favicon.ico|speed-test\\.bin$|audio-processor\\.js$|api/call$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
