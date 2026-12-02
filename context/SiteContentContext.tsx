'use client'

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { defaultSiteContent, type SiteContent } from '@/lib/contentTypes'

interface SiteContentContextType {
  content: SiteContent
  isLoading: boolean
  reloadContent: () => Promise<void>
  updateContent: (newContent: SiteContent) => Promise<{ success: boolean; error?: string }>
  resetToDefaults: () => Promise<{ success: boolean; error?: string }>
}

const SiteContentContext = createContext<SiteContentContextType | undefined>(undefined)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isTextGroup = (value: unknown) =>
  isRecord(value) && Object.values(value).every((text) => typeof text === 'string')

const isImageRow = (value: unknown) =>
  Array.isArray(value) && value.every((src) => typeof src === 'string')

function isSiteContent(value: unknown): value is SiteContent {
  if (!isRecord(value) || !isTextGroup(value.contact)) return false
  const { sections, portfolioWall } = value
  return (
    isRecord(sections) &&
    Object.keys(defaultSiteContent.sections).every((key) => isTextGroup(sections[key])) &&
    isRecord(portfolioWall) &&
    Object.keys(defaultSiteContent.portfolioWall).every((key) => isImageRow(portfolioWall[key]))
  )
}

function isEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => isEqual(item, b[i]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => isEqual(a[key], b[key]))
  }
  return a === b
}

export function SiteContentProvider({
  children,
  initialContent,
}: {
  children: React.ReactNode
  initialContent?: SiteContent
}) {
  const [content, setContent] = useState<SiteContent>(initialContent ?? defaultSiteContent)
  const [isLoading, setIsLoading] = useState(!initialContent)

  // Last content known to be stored on the server; a failed save rolls back to it
  const savedContent = useRef(content)
  // Lets a slow read notice that a save started after it
  const writes = useRef(0)

  const applySaved = useCallback((next: SiteContent) => {
    savedContent.current = next
    // Keeping the previous object when nothing changed avoids a re-render
    setContent((current) => (isEqual(current, next) ? current : next))
  }, [])

  const reloadContent = useCallback(async () => {
    const writesBefore = writes.current
    try {
      const res = await fetch('/api/content', { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok || !data?.success || !isSiteContent(data.data)) {
        throw new Error('Unexpected response from /api/content')
      }
      if (writes.current === writesBefore) applySaved(data.data)
    } catch (err) {
      console.error('Failed to load site content from API, keeping current content:', err)
    } finally {
      setIsLoading(false)
    }
  }, [applySaved])

  // The HTML already holds the stored content and this changes nothing while the two are equal.
  // It only catches up when the cached HTML is older than the store, and after a client-side
  // navigation (/admin -> /), where the root layout keeps the content it started with.
  const pathname = usePathname()

  useEffect(() => {
    reloadContent()
  }, [pathname, reloadContent])

  const updateContent = async (newContent: SiteContent) => {
    writes.current++
    try {
      setContent(newContent) // Optimistic update
      const res = await fetch('/api/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newContent),
      })
      const result = await res.json()
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Failed to save')
      }
      savedContent.current = newContent
      return { success: true }
    } catch (error: any) {
      console.error('Error updating content:', error)
      // Leave newer edits alone if another update was applied in the meantime
      setContent((current) => (current === newContent ? savedContent.current : current))
      return { success: false, error: error.message || 'Error updating content' }
    }
  }

  const resetToDefaults = async () => {
    writes.current++
    try {
      const res = await fetch('/api/content', { method: 'PUT' })
      const result = await res.json()
      if (res.ok && result.success && isSiteContent(result.data)) {
        applySaved(result.data)
        return { success: true }
      }
      throw new Error(result.error || 'Failed to reset')
    } catch (error: any) {
      console.error('Error resetting content:', error)
      return { success: false, error: error.message || 'Error resetting' }
    }
  }

  return (
    <SiteContentContext.Provider
      value={{
        content,
        isLoading,
        reloadContent,
        updateContent,
        resetToDefaults,
      }}
    >
      {children}
    </SiteContentContext.Provider>
  )
}

export function useSiteContent() {
  const context = useContext(SiteContentContext)
  if (!context) {
    throw new Error('useSiteContent must be used within a SiteContentProvider')
  }
  return context
}
