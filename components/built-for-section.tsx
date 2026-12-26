"use client"

import Image from "next/image"
import Link from "next/link"
import { useRef, useState } from "react"

// Put your photos in public/images/ with these names
const ITEMS = [
  {
    tab: "For sales teams",
    title: "Understand proposal engagement",
     href: "/solutions/sales",
    text: "See how prospects engage with your proposals and use those insights to make more informed follow-ups.",
    points: [
      "Recipient activity and repeat visits",
      "Page-by-page engagement",
      "Video explanations and reader feedback",
      "Better context for follow-up conversations",
    ],
    image: "/images/use-sales.jpg",
  },
  {
    tab: "For fundraising",
    title: "Understand investor engagement",
    href: "/solutions/fundraising",
    text: "Share your pitch deck securely and see which sections attract investors' attention.",
    points: [
      "Page-by-page engagement",
      "Repeat visits and viewer activity",
      "Password and NDA protection",
      "Link expiry controls",
    ],
    image: "/images/use-fundraising.jpg",
  },
  {
    tab: "For client work",
    title: "Share client documents with control",
    href: "/solutions/enterprise",
    text: "Give clients a professional way to access shared documents while keeping control over how they are accessed.",
    points: [
      "Branded sharing links",
      "Organized document spaces",
      "Access and download controls",
      "Document engagement visibility",
    ],
    image: "/images/use-clients.jpg",
  },
]

export function BuiltForSection() {
  const [active, setActive] = useState(0)
  const tabsRef = useRef<HTMLDivElement>(null)
  const slidesRef = useRef<HTMLDivElement>(null)

  // Keep the active button in view on phones
  const showTab = (i: number) => {
    const row = tabsRef.current
    const button = row?.children[i] as HTMLElement | undefined
    if (row && button) row.scrollTo({ left: button.offsetLeft - 16, behavior: "smooth" })
  }

  const select = (i: number) => {
    setActive(i)
    showTab(i)
    const slides = slidesRef.current
    if (slides) slides.scrollTo({ left: i * slides.clientWidth, behavior: "smooth" })
  }

  // When the visitor swipes the images, update the buttons too
  const onSwipe = () => {
    const slides = slidesRef.current
    if (!slides || !slides.clientWidth) return
    const i = Math.round(slides.scrollLeft / slides.clientWidth)
    if (i !== active) {
      setActive(i)
      showTab(i)
    }
  }

  return (
    <section className="w-full bg-white py-16 sm:py-24">
      <div className="mx-auto max-w-7xl px-4">
        <h2 className="mb-8 text-center text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
        One platform for sharing and understanding important documents.
        </h2>

        <div className="flex flex-col gap-4 lg:flex-row">
          {/* Buttons: swipe sideways on small screens, stacked on large */}
          <div
            ref={tabsRef}
            className="relative flex snap-x gap-3 overflow-x-auto [scrollbar-width:none] lg:w-72 lg:shrink-0 lg:flex-col lg:overflow-visible [&::-webkit-scrollbar]:hidden"
          >
            {ITEMS.map((item, i) => (
              <button
                key={item.tab}
                type="button"
                onClick={() => select(i)}
                aria-pressed={active === i}
                className={`w-[68%] shrink-0 snap-start rounded-2xl border px-6 py-5 text-left text-lg font-bold transition-colors sm:w-[42%] lg:w-full lg:flex-1 lg:text-xl ${
                  active === i
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-slate-900"
                }`}
              >
                {item.tab}
              </button>
            ))}
          </div>

          {/* Images: swipe on small screens */}
          <div
            ref={slidesRef}
            onScroll={onSwipe}
            className="flex min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] lg:block lg:overflow-hidden [&::-webkit-scrollbar]:hidden"
          >
            {ITEMS.map((item, i) => (
              <div
                key={item.tab}
                className={`w-full shrink-0 snap-center lg:relative lg:h-[560px] ${
                  active === i ? "lg:block" : "lg:hidden"
                }`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl lg:absolute lg:inset-0 lg:aspect-auto">
                  <Image
                    src={item.image}
                    alt={item.title}
                    fill
                    sizes="(max-width: 1024px) 100vw, 960px"
                    className="object-cover"
                  />
                </div>

                {/* Under the image on small screens, on top of it on large */}
                <div className="mt-3 rounded-xl border border-slate-200 bg-white p-5 lg:absolute lg:left-5 lg:top-5 lg:mt-0 lg:max-w-sm">
                  <p className="font-bold text-slate-900">{item.title}</p>
                  <p className="mt-1 text-slate-600">{item.text}</p>
                  <p className="mt-4 font-bold text-slate-900">What you get:</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">
                    {item.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                  <Link
  href={item.href}
  className="mt-5 inline-flex items-center gap-2 font-semibold text-blue-600 transition-colors hover:text-blue-800"
>
  Learn more
  <span aria-hidden="true">→</span>
</Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}