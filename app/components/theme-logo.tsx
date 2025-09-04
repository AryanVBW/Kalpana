"use client"

import { useTheme } from "next-themes"
import { useEffect, useState } from "react"

export function ThemeLogo() {
  const { theme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    // Return light theme logo by default to avoid hydration mismatch
    return (
    <img
      src="/logo.webp"
      alt="Kalpana"
      className="h-20 w-auto transform hover:scale-105 transition-all duration-300 drop-shadow-2xl filter brightness-110 contrast-110 saturate-110"
    />
  )
  }

  const logoSrc = theme === "dark" 
    ? "/logo-dark.webp" 
    : "/logo-dark.webp"

  return (
    <img
      src={logoSrc}
      alt="Kalpana"
      className="h-45 w-auto transform hover:scale-105 transition-all duration-300 drop-shadow-2xl filter brightness-110 contrast-110 saturate-110"
    />
  )
}
