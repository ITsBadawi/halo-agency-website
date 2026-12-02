'use client'

import ErrorPage from './error'

// Replaces the root layout, so it brings its own document and cannot rely on globals.css
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body style={{ margin: 0, fontFamily: 'sans-serif', background: '#09090b' }}>
        <ErrorPage error={error} retry={retry} />
      </body>
    </html>
  )
}
