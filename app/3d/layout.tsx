import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  // Drops the home page canonical inherited from the root layout
  alternates: {},
}

// An unfinished prototype, kept in the code but hidden from visitors: only `next dev` shows it
export default function ThreeDLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (process.env.NODE_ENV !== 'development') notFound()
  return children
}
