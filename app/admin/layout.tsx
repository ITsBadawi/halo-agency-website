import type { Metadata } from 'next'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  // Drops the home page canonical inherited from the root layout
  alternates: {},
}

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children
}
