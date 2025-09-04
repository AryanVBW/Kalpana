"use client"

import { useTheme } from "next-themes"
import { useEffect, useState } from "react"
import Image from "next/image"

export function GeneralPageLogo() {
  const { theme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    // Return dark theme logo by default to avoid hydration mismatch
    return (
      <Image
        src="/logo-dark.webp"
        alt="Kalpana"
        width={184}
        height={46}
        className="h-46 w-auto transform hover:scale-105 transition-all duration-300 drop-shadow-lg filter brightness-110 contrast-110 saturate-110"
        priority
      />
    )
  }

  const logoSrc = theme === "dark" 
    ? "/logo-dark.webp" 
    : "/logo.webp"

  return (
    <Image
      src={logoSrc}
      alt="Kalpana"
      width={184}
      height={46}
      className="h-46 w-auto transform hover:scale-105 transition-all duration-300 drop-shadow-lg filter brightness-110 contrast-110 saturate-110"
      priority
    />
  )
}