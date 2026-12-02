'use client'

import React from 'react'
import { MotionConfig } from 'framer-motion'

// Visitors who asked their system for less motion still see the text fade in, without the movement
export function MotionPreferences({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
