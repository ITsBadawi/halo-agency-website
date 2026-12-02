'use client'

import React, { useEffect, useRef } from 'react'

interface LazyVideoProps {
  src: string
  className?: string
}

// Distance from the viewport, in viewport heights, at which a video is downloaded and played.
// Just under 100% and 0 because touching the edge already counts as inside.
const DOWNLOAD_MARGIN = '95% 0px'
const PLAY_MARGIN = '-1px 0px'

/**
 * Muted background video that is downloaded one section ahead and paused out of view. Until then only
 * its beginning is fetched (`preload="metadata"`), so a jump to a far section never finds it empty.
 */
export function LazyVideo({ src, className }: LazyVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    // Playing without a gesture depends on the property, which `muted` in the markup may not set
    video.muted = true

    let isVisible = false

    const download = () => {
      // iOS holds back the data of a video that neither plays nor has autoplay
      video.autoplay = true
      video.preload = 'auto'
    }
    const updatePlayback = () => {
      if (isVisible) {
        download()
        if (video.paused) video.play()?.catch(() => {})
      } else if (!video.paused) {
        video.pause()
      }
    }

    if (typeof IntersectionObserver === 'undefined') {
      isVisible = true
      updatePlayback()
      return
    }

    // Depending on its autoplay policy, a browser may start the video before it is in view
    video.addEventListener('play', updatePlayback)

    const observe = (rootMargin: string, onChange: (isInside: boolean) => void) => {
      const observer = new IntersectionObserver(
        (entries) => onChange(entries[entries.length - 1].isIntersecting),
        { rootMargin }
      )
      observer.observe(video)
      return observer
    }

    const observers = [
      observe(DOWNLOAD_MARGIN, (isInside) => {
        if (isInside) download()
      }),
      observe(PLAY_MARGIN, (isInside) => {
        isVisible = isInside
        updatePlayback()
      }),
    ]

    return () => {
      video.removeEventListener('play', updatePlayback)
      observers.forEach((observer) => observer.disconnect())
    }
  }, [])

  return (
    <video ref={videoRef} loop muted playsInline preload="metadata" className={className}>
      <source src={src} type="video/mp4" />
    </video>
  )
}
