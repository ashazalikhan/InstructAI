import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

type AppRole = 'admin' | 'technician'

const LOGIN_PATH = '/tech'

function isAppRole(role: unknown): role is AppRole {
  return role === 'admin' || role === 'technician'
}

function redirectToLoginWithSessionCookies(
  request: NextRequest,
  supabaseResponse: NextResponse
) {
  const redirectResponse = NextResponse.redirect(new URL(LOGIN_PATH, request.url))
  supabaseResponse.cookies.getAll().forEach(({ name, value }) => {
    redirectResponse.cookies.set(name, value)
  })
  return redirectResponse
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const pathname = request.nextUrl.pathname

  // Protect admin and tech routes
  const isAdminRoute = pathname.startsWith('/admin')
  // The login page itself must stay open, or signed-out people would loop.
  const isTechRoute = pathname.startsWith('/tech') && pathname !== LOGIN_PATH

  if (isAdminRoute || isTechRoute) {
    if (!user) {
      return NextResponse.redirect(new URL(LOGIN_PATH, request.url))
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profileError || !profile || !isAppRole(profile.role)) {
      await supabase.auth.signOut()
      return redirectToLoginWithSessionCookies(request, supabaseResponse)
    }

    const role = profile.role

    if (isAdminRoute && role !== 'admin') {
      return NextResponse.redirect(new URL('/tech/queue', request.url))
    }

    if (isTechRoute && role !== 'technician') {
      return NextResponse.redirect(new URL('/admin/dashboard', request.url))
    }
  } else if (pathname === LOGIN_PATH && user) {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profileError || !profile || !isAppRole(profile.role)) {
      await supabase.auth.signOut()
      return supabaseResponse
    }

    if (profile.role === 'admin') {
      return NextResponse.redirect(new URL('/admin/dashboard', request.url))
    }

    return NextResponse.redirect(new URL('/tech/queue', request.url))
  }

  return supabaseResponse
}