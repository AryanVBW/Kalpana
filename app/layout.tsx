import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/app/components/theme-provider";
import DarkVeil from "@/components/DarkVeil";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Kalpana",
  description: "Re-imagine any website in seconds with AI-powered website builder.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.className} relative min-h-screen`}>
        {/* DarkVeil Background */}
        <div className="fixed inset-0 z-0">
          <DarkVeil />
        </div>
        
        {/* Glassy overlay */}
        <div className="fixed inset-0 z-[1] bg-black/20 backdrop-blur-sm"></div>
        
        {/* Main content with glassy effect */}
        <div className="relative z-10 min-h-screen bg-white/5 backdrop-blur-md">
          <ThemeProvider
            attribute="class"
            defaultTheme="dark"
            enableSystem
            disableTransitionOnChange
          >
            {children}
          </ThemeProvider>
        </div>
       </body>
     </html>
   );
}
