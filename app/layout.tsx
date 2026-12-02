import type { Metadata, Viewport } from 'next'
import { DM_Serif_Display, IBM_Plex_Sans_Arabic, Inter, Noto_Naskh_Arabic } from 'next/font/google'
import './globals.css'
import { MotionPreferences } from '@/components/MotionPreferences'
import { LanguageProvider } from '@/context/LanguageContext'
import { SiteContentProvider } from '@/context/SiteContentContext'
import { getSiteContent } from '@/lib/contentStore'
import { siteUrl } from '@/lib/siteUrl'

// Saving in /admin revalidates on demand; this bounds staleness if that call is ever missed
export const revalidate = 300

// The fonts the design names (Inter, DM Serif Display), plus Arabic families for the letters they
// lack, served from this site
const inter = Inter({ subsets: ['latin'] })
const dmSerif = DM_Serif_Display({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'] })
const arabic = IBM_Plex_Sans_Arabic({ weight: ['400', '500', '600', '700'], subsets: ['arabic'] })
// Only the highlighted words use it
const arabicSerif = Noto_Naskh_Arabic({ subsets: ['arabic'], preload: false })

// next/font names each family as "'Name', 'Name Fallback'". Every fallback is a local Arial or
// Times New Roman, which have Arabic letters, and the Arabic families also carry Latin ones. So
// the stacks list Inter or DM Serif first, then the Arabic family, and only then the fallbacks.
function fontStack(latin: string, arabicFamily: string, generic: string) {
  const [latinName, latinFallback] = latin.split(',').map((name) => name.trim())
  const [arabicName] = arabicFamily.split(',').map((name) => name.trim())
  return [latinName, arabicName, latinFallback, generic].filter(Boolean).join(', ')
}

const fontVariables = {
  '--font-body': fontStack(inter.style.fontFamily, arabic.style.fontFamily, 'Arial, sans-serif'),
  '--font-display': fontStack(dmSerif.style.fontFamily, arabicSerif.style.fontFamily, 'Georgia, serif'),
} as React.CSSProperties

// Without JavaScript the entrance animations never run, and their first frame is invisible
const noScriptStyles =
  '<style>[style*="opacity:0"]{opacity:1!important;transform:none!important;filter:none!important}</style>'

const title = 'HALO — Marketing Agency | Ideas with gravity'
const description = 'Halo is an independent creative studio crafting visual identities, digital products, and cinematic experiences for ambitious brands.'

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    url: '/',
    title,
    description,
    images: [{ url: '/logo.png', width: 1419, height: 1109, type: 'image/png' }],
  },
  twitter: {
    card: 'summary',
    title,
    description,
    images: ['/logo.png'],
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#09090b',
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const content = await getSiteContent()

  return (
    <html
      lang="ar"
      dir="rtl"
      className="dark scroll-smooth"
      style={fontVariables}
    >
      <body className="antialiased bg-[#09090b] text-[#f4f4f6] font-sans selection:bg-purple-500 selection:text-white">
        <noscript dangerouslySetInnerHTML={{ __html: noScriptStyles }} />
        <SiteContentProvider initialContent={content}>
          <LanguageProvider>
            <MotionPreferences>{children}</MotionPreferences>
          </LanguageProvider>
        </SiteContentProvider>
      </body>
    </html>
  )
}
