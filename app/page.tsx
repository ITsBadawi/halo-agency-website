'use client'

import React, { useState, useEffect } from 'react'
import { Navbar } from '@/components/Navbar'
import { HeroVideo } from '@/components/HeroVideo'
import { ServiceHeroChapter } from '@/components/ServiceHeroChapter'
import { PortfolioWall } from '@/components/PortfolioWall'
import { ContactSection } from '@/components/ContactSection'
import { Footer } from '@/components/Footer'
import { RotatingBackgroundLogo } from '@/components/RotatingBackgroundLogo'

import { smoothScrollTo, isScrollAnimating, cancelSmoothScroll } from '@/lib/smoothScroll'
import { useLanguage } from '@/context/LanguageContext'
import { useSiteContent } from '@/context/SiteContentContext'

const SECTIONS = ['hero', 'graphic-design', 'photography', 'web-development', 'work', 'contact']

const EDITABLE = '[contenteditable]:not([contenteditable="false"])'

// Over text fields the wheel scrolls natively. A select is not one of them: it moves sections like the rest of the page
const WHEEL_FIELDS = `input, textarea, ${EDITABLE}`

// Fields that need the arrow keys and Space themselves
const KEY_FIELDS = `input, textarea, select, ${EDITABLE}`

// Widgets that use the arrow keys themselves
const ARROW_WIDGETS = [
  'slider', 'spinbutton', 'scrollbar', 'radio', 'listbox', 'option', 'combobox', 'textbox', 'searchbox',
  'tab', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tree', 'treeitem', 'grid', 'gridcell',
].map((role) => `[role="${role}"]`).join(', ')

// Elements that only use Space (and Enter, which is never intercepted)
const PRESSABLES = 'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"]'

// 1 = down, -1 = up
type Direction = 1 | -1

const eventElement = (e: Event) => (e.target instanceof Element ? e.target : null)

// One mouse notch is 100px in Chrome and 3 lines in Firefox
const wheelPixels = (e: WheelEvent) => {
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return (e.deltaY * 100) / 3
  if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return e.deltaY * window.innerHeight
  return e.deltaY
}

const canScrollInside = (el: Element, direction: Direction) => {
  const room = direction > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop
  return room > 1 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowY)
}

const isInsideScrollable = (target: Element | null, direction: Direction) => {
  for (let el = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (canScrollInside(el, direction)) return true
  }
  return false
}

const canScrollPage = (direction: Direction) =>
  direction > 0
    ? document.documentElement.scrollHeight - window.innerHeight - window.scrollY > 1
    : window.scrollY > 0

// A section taller than the screen that continues beyond the edge of the screen
const continuesOffScreen = (section: HTMLElement, direction: Direction) => {
  if (section.offsetHeight <= window.innerHeight + 2) return false
  return direction > 0
    ? section.offsetTop + section.offsetHeight - window.scrollY - window.innerHeight > 2
    : window.scrollY - section.offsetTop > 2
}

export default function Home() {
  const [activeSection, setActiveSection] = useState('hero')

  useEffect(() => {
    let lastSection: string | null = null
    let contactVisible = false

    const handleScroll = () => {
      const scrollPos = window.scrollY + window.innerHeight * 0.4

      // In a short desktop window #contact scrolls inside: it starts at its top again on the next visit
      const contact = document.getElementById('contact')
      if (contact) {
        const wasVisible = contactVisible
        contactVisible = window.scrollY + window.innerHeight > contact.offsetTop + 1
        if (wasVisible && !contactVisible && window.innerWidth >= 1024) contact.scrollTop = 0
      }

      for (const section of SECTIONS) {
        const el = document.getElementById(section)
        if (el) {
          const top = el.offsetTop
          const height = el.offsetHeight
          if (scrollPos >= top && scrollPos < top + height) {
            if (section !== lastSection) {
              lastSection = section
              setActiveSection(section)
            }
            break
          }
        }
      }
    }

    const getCurrentSectionIndex = () => {
      const currentScrollY = window.scrollY
      let closestIdx = 0
      let minDistance = Infinity

      SECTIONS.forEach((id, idx) => {
        const el = document.getElementById(id)
        if (el) {
          const dist = Math.abs(el.offsetTop - currentScrollY)
          if (dist < minDistance) {
            minDistance = dist
            closestIdx = idx
          }
        }
      })
      return closestIdx
    }

    // Intercept mouse wheel to slow down and smooth out section transitions (1200ms)
    const handleWheel = (e: WheelEvent) => {
      // Ctrl/Cmd + wheel zooms the page, Shift + wheel scrolls sideways
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return

      const target = eventElement(e)
      if (target?.closest(WHEEL_FIELDS)) return

      // If already animating, prevent default to avoid queueing/jitter
      if (isScrollAnimating()) {
        if (e.deltaY !== 0 && e.cancelable) e.preventDefault()
        return
      }

      // Filter out small trackpad vibrations
      const delta = wheelPixels(e)
      if (Math.abs(delta) < 25) return

      const direction: Direction = delta > 0 ? 1 : -1
      if (isInsideScrollable(target, direction)) return

      const currentIdx = getCurrentSectionIndex()
      const section = document.getElementById(SECTIONS[currentIdx])
      if (section && continuesOffScreen(section, direction)) return

      const next = SECTIONS[currentIdx + direction]
      // Nowhere to go and nothing to scroll: leave the event to the browser
      if (!next && !canScrollPage(direction)) return

      if (e.cancelable) e.preventDefault()
      if (next) smoothScrollTo(next, 1200)
    }

    // Keyboard navigation (Arrow keys / PageUp / PageDown / Space)
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return

      let direction: Direction
      if (e.code === 'Space') {
        direction = e.shiftKey ? -1 : 1
      } else if (e.code === 'ArrowDown' || e.code === 'PageDown') {
        direction = 1
      } else if (e.code === 'ArrowUp' || e.code === 'PageUp') {
        direction = -1
      } else {
        return
      }

      const target = eventElement(e)
      if (target?.closest(`${KEY_FIELDS}, ${ARROW_WIDGETS}`)) return
      if (e.code === 'Space' && target?.closest(PRESSABLES)) return

      if (isScrollAnimating()) {
        e.preventDefault()
        return
      }

      const currentIdx = getCurrentSectionIndex()
      const section = document.getElementById(SECTIONS[currentIdx])

      if (section && canScrollInside(section, direction)) {
        // With the focus outside the section the browser would scroll the page instead of the section
        e.preventDefault()
        const distance = e.code.startsWith('Arrow') ? 40 : section.clientHeight * 0.875
        section.scrollBy({ top: direction * distance, behavior: 'smooth' })
        return
      }
      if (section && continuesOffScreen(section, direction)) return

      const next = SECTIONS[currentIdx + direction]
      if (!next && !canScrollPage(direction)) return

      e.preventDefault()
      if (next) smoothScrollTo(next, 1200)
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    window.addEventListener('wheel', handleWheel, { passive: false })
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('scroll', handleScroll)
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeyDown)
      cancelSmoothScroll()
    }
  }, [])

  const { t, isRTL } = useLanguage()
  const { content } = useSiteContent()

  const c1 = content?.sections?.chapter1
  const c2 = content?.sections?.chapter2
  const c3 = content?.sections?.chapter3

  const ch1Category = isRTL ? (c1?.categoryAr || t.chapters.c1.category) : (c1?.categoryEn || t.chapters.c1.category)
  const ch1Title = isRTL ? (c1?.titleAr || t.chapters.c1.title) : (c1?.titleEn || t.chapters.c1.title)
  const ch1Highlight = isRTL ? (c1?.highlightAr || t.chapters.c1.highlight) : (c1?.highlightEn || t.chapters.c1.highlight)
  const ch1Phrase = isRTL ? (c1?.phraseAr || t.chapters.c1.phrase) : (c1?.phraseEn || t.chapters.c1.phrase)

  const ch2Category = isRTL ? (c2?.categoryAr || t.chapters.c2.category) : (c2?.categoryEn || t.chapters.c2.category)
  const ch2Title = isRTL ? (c2?.titleAr || t.chapters.c2.title) : (c2?.titleEn || t.chapters.c2.title)
  const ch2Highlight = isRTL ? (c2?.highlightAr || t.chapters.c2.highlight) : (c2?.highlightEn || t.chapters.c2.highlight)
  const ch2Phrase = isRTL ? (c2?.phraseAr || t.chapters.c2.phrase) : (c2?.phraseEn || t.chapters.c2.phrase)

  const ch3Category = isRTL ? (c3?.categoryAr || t.chapters.c3.category) : (c3?.categoryEn || t.chapters.c3.category)
  const ch3Title = isRTL ? (c3?.titleAr || t.chapters.c3.title) : (c3?.titleEn || t.chapters.c3.title)
  const ch3Highlight = isRTL ? (c3?.highlightAr || t.chapters.c3.highlight) : (c3?.highlightEn || t.chapters.c3.highlight)
  const ch3Phrase = isRTL ? (c3?.phraseAr || t.chapters.c3.phrase) : (c3?.phraseEn || t.chapters.c3.phrase)

  return (
    <div className="relative min-h-screen bg-[#09090b] text-[#f4f4f6] selection:bg-purple-500 selection:text-white font-sans antialiased overflow-x-hidden w-full max-w-full">
      {/* Signature Rotating Background Emblem */}
      <RotatingBackgroundLogo />

      {/* Main Header / Sticky Navigation */}
      <Navbar activeSection={activeSection} />

      {/* 1. Main Hero: Full-Screen Cinematic Video */}
      <HeroVideo />

      {/* 2. Graphic Design Hero Chapter */}
      <ServiceHeroChapter
        id="graphic-design"
        chapterNumber="01"
        category={ch1Category}
        title={ch1Title}
        highlightWord={ch1Highlight}
        phrase={ch1Phrase}
        videoSrc="/videos/graphic-design.mp4"
        align="start"
      />

      {/* 3. Photography Hero Chapter */}
      <ServiceHeroChapter
        id="photography"
        chapterNumber="02"
        category={ch2Category}
        title={ch2Title}
        highlightWord={ch2Highlight}
        phrase={ch2Phrase}
        videoSrc="/videos/photography.mp4"
        align="end"
      />

      {/* 4. Web Development Hero Chapter */}
      <ServiceHeroChapter
        id="web-development"
        chapterNumber="03"
        category={ch3Category}
        title={ch3Title}
        highlightWord={ch3Highlight}
        phrase={ch3Phrase}
        videoSrc="/videos/web-development.mp4"
        align="start"
      />

      {/* 5. Portfolio / Our Works: Visual-Only Horizontal Showcase */}
      <PortfolioWall />

      {/* 6. Contact & Footer: Final Full-Screen Snap Section */}
      <section
        id="contact"
        className="snap-section relative w-full min-h-screen lg:h-screen lg:h-[100dvh] overflow-x-hidden overflow-y-visible lg:overflow-y-auto lg:[scrollbar-width:none] lg:[&::-webkit-scrollbar]:hidden bg-transparent flex flex-col justify-between pt-16 sm:pt-20 pb-4 sm:pb-6"
      >
        <div className="flex-1 flex items-center justify-center w-full my-auto py-6 lg:py-0">
          <ContactSection />
        </div>
        <Footer />
      </section>
    </div>
  )
}
