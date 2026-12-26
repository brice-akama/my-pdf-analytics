"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { MainNav } from "@/components/main-nav";
import { MobileNav } from "./mobile-nav";
import { UserNav } from "./user-nav";

export function Navbar() {
  const [isClient, setIsClient] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    setIsClient(true);

    const handleScroll = () => {
      setScrolled(window.scrollY > 10);
    };
    handleScroll(); // correct colour if the page loads already scrolled
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const isLoggedIn = false;

  // Dark style: only at the top of the homepage, on tablet and larger (md:)
  const overHero = pathname === "/" && !scrolled;

  return (
    <header
      className={`sticky top-0 z-[100] w-full transition-all duration-300 ${
        scrolled
          ? "bg-white/90 backdrop-blur-md border-b border-slate-200/60 shadow-sm"
          : overHero
            ? "bg-white md:bg-transparent"
            : "bg-white"
      }`}
    >
      <div className="container mx-auto max-w-7xl flex h-16 items-center justify-between px-4">
        {/* Logo */}
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center space-x-2">
            <div className="h-8 w-8">
              <svg
                viewBox="0 0 200 200"
                xmlns="http://www.w3.org/2000/svg"
                className="h-full w-full"
              >
                <defs>
                  <linearGradient id="mainGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" style={{ stopColor: "#8B5CF6", stopOpacity: 1 }} />
                    <stop offset="100%" style={{ stopColor: "#3B82F6", stopOpacity: 1 }} />
                  </linearGradient>
                  <linearGradient id="accentGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" style={{ stopColor: "#60A5FA", stopOpacity: 1 }} />
                    <stop offset="100%" style={{ stopColor: "#A78BFA", stopOpacity: 1 }} />
                  </linearGradient>
                </defs>
                <path d="M 60 50 L 60 150 L 140 150 L 140 70 L 120 50 Z" fill="url(#mainGradient)" />
                <path d="M 120 50 L 120 70 L 140 70 Z" fill="url(#accentGradient)" opacity="0.7" />
                <rect x="75" y="100" width="12" height="30" fill="white" opacity="0.9" rx="2" />
                <rect x="94" y="85" width="12" height="45" fill="white" opacity="0.9" rx="2" />
                <rect x="113" y="70" width="12" height="60" fill="white" opacity="0.9" rx="2" />
                <path d="M 75 105 L 88 90 L 100 92 L 113 78 L 125 75" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8" />
                <circle cx="81" cy="97" r="3" fill="white" />
                <circle cx="94" cy="91" r="3" fill="white" />
                <circle cx="107" cy="85" r="3" fill="white" />
                <circle cx="119" cy="76" r="3" fill="white" />
              </svg>
            </div>
            <span className={`text-xl font-bold text-blue-600 ${overHero ? "md:text-white" : ""}`}>
              DocMetrics
            </span>
          </Link>

          {isClient && (
            <nav
              className={`hidden md:flex items-center gap-4 ${
                overHero
                  ? "[&_button]:bg-transparent [&_button]:text-white [&_button:hover]:bg-white/10 [&_button:hover]:text-white [&_button:focus]:bg-white/10 [&_button:focus]:text-white [&_button[data-state=open]]:bg-white/10"
                  : ""
              }`}
            >
              <MainNav />
              <Link
                href="/pricing"
                className={`text-sm font-medium transition-colors ${
                  overHero ? "text-white hover:text-white/80" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Pricing
              </Link>
            </nav>
          )}
        </div>

        {/* Right Side */}
        <div className="flex items-center gap-4">
          {isClient && isLoggedIn ? (
            <UserNav />
          ) : (
            isClient && (
              <>
                <Link href="/login" className="hidden md:block">
                  <Button
                    variant="ghost"
                    size="sm"
                    className={overHero ? "text-white hover:bg-white/10 hover:text-white" : ""}
                  >
                    Login
                  </Button>
                </Link>
                <Link href="/signup">
                  <Button size="sm" className="hidden md:block bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 transition-colors">
                    Start Free Trial
                  </Button>
                </Link>
              </>
            )
          )}
          {isClient && <MobileNav />}
        </div>
      </div>
    </header>
  );
}