"use client"

import { useTheme } from "next-themes"
import { useEffect, useState } from "react"
import Image from "next/image"

export function HomePageLogo() {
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
        width={220}
        height={55}
        className="h-55 w-auto transform hover:scale-110 transition-all duration-500 drop-shadow-2xl filter brightness-125 contrast-125 saturate-125 hover:drop-shadow-[0_0_30px_rgba(255,165,0,0.6)]"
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
      width={220}
      height={55}
      className="h-55 w-auto transform hover:scale-110 transition-all duration-500 drop-shadow-2xl filter brightness-125 contrast-125 saturate-125 hover:drop-shadow-[0_0_30px_rgba(255,165,0,0.6)]"
      priority
    />
  )
}