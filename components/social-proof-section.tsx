"use client"

import Image from "next/image"
import { useEffect, useRef, useState } from "react"

const SLIDES = [
  {
    id: "upload",
    label: "Upload documents",
    text: "Add your proposal and turn it into a secure link you control.",
    image: "/assets/feature-upload.webp",
  },
  {
    id: "access",
    label: "Control access",
    text: "Set passwords, NDAs, expiry dates and download rules before you share.",
    image: "/assets/permissions.png",
  },
  {
    id: "track",
    label: "Track buyer activity",
    text: "See who opened it, which pages they read and when they came back.",
    image: "/assets/combines.png",
  },
  {
    id: "dataroom",
    label: "Create a data room",
    text: "Keep every file for a deal in one place and see what gets attention.",
    image: "/assets/datarooms.png",
  },
]

// Shape of your screenshots (width / height).
// If you take new, taller screenshots at 1600 x 1000, change this to "1600 / 1000".
const SCREENSHOT_RATIO = "1792 / 772"

export function SocialProofSection() {
  const [active, setActive] = useState(0)
  const frameRef = useRef<HTMLDivElement>(null)

  // The screenshot grows from 88% to 100% as the visitor scrolls to it
  useEffect(() => {
    const frame = frameRef.current
    const wrapper = frame?.parentElement
    if (!frame || !wrapper) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const update = () => {
      const { top } = wrapper.getBoundingClientRect()
      const h = window.innerHeight
      const progress = Math.min(Math.max((h - top) / (h * 0.7), 0), 1)
      frame.style.transform = `scale(${0.88 + 0.12 * progress})`
    }

    update()
    window.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      window.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [])

  return (
    <section className="w-full bg-white py-16 sm:py-24">
      <style>{`@keyframes tabProgress { from { width: 0% } to { width: 100% } }`}</style>

      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <h2 className="mx-auto max-w-3xl text-center text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Share your proposal. See what happens next.
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-center text-lg text-slate-600">
          {SLIDES[active].text}
        </p>

        <div className="mt-10">
          <div
            ref={frameRef}
            className="origin-top overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            {/* Tabs on top */}
            <div className="grid grid-cols-1 gap-1 border-b border-slate-200 p-2 sm:grid-cols-2 lg:grid-cols-4">
              {SLIDES.map((slide, i) => (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-pressed={active === i}
                  className={`relative rounded-lg px-4 py-4 text-base font-semibold transition-colors ${
                    active === i
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {slide.label}
                  {active === i && (
                    <span className="absolute inset-x-4 bottom-1 block h-0.5 bg-blue-100">
                      {/* When the line is full, move to the next tab */}
                      <span
                        className="block h-full w-full bg-blue-600 motion-safe:animate-[tabProgress_6s_linear_forwards]"
                        onAnimationEnd={() => setActive((i + 1) % SLIDES.length)}
                      />
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Screenshot */}
            <div className="relative w-full bg-slate-50" style={{ aspectRatio: SCREENSHOT_RATIO }}>
              {SLIDES.map((slide, i) => (
                <Image
                  key={slide.id}
                  src={slide.image}
                  alt={slide.label}
                  fill
                  quality={100}
                  sizes="(max-width: 1152px) 100vw, 1088px"
                  className={`object-contain transition-opacity duration-500 ${
                    active === i ? "opacity-100" : "opacity-0"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}