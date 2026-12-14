
// app/pricing/page.tsx
//  Server Component — Google indexes all content
//  PricingContent isolated as its own client component
import type { Metadata } from "next"
import { JSX } from "react"
import { PricingContent } from "@/components/pricing-content"
import { PLANS, PRICING_FAQS } from "@/lib/plans"

// ── METADATA ──────────────────────────────────────────────────
export const metadata: Metadata = {
  title: "Pricing — Simple Plans for Every Team",
  description:
    "Start free and scale as you grow. DocMetrics plans from $0 to $99/month — document tracking, e-signatures and secure data rooms, with bulk send on Pro and above.",
  alternates: {
    canonical: "https://docmetrics.io/pricing",
  },
  openGraph: {
    title: "DocMetrics Pricing — Simple Plans. No Surprises.",
    description:
      "Start free and scale as you grow. Every plan includes document analytics, share links, and e-signatures. Upgrade when you need more.",
    url: "https://docmetrics.io/pricing",
    siteName: "DocMetrics",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "DocMetrics Pricing Plans",
      },
    ],
  },
}

// ── JSON-LD ───────────────────────────────────────────────────
// Generated from lib/plans.ts, so the numbers here always match the plan cards.
const productSchema = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "DocMetrics",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  url: "https://docmetrics.io",
  description:
    "Document tracking, analytics, e-signatures and secure data rooms — for teams that close deals with documents.",
  offers: PLANS.map((plan) => ({
    "@type": "Offer",
    name: plan.name,
    price: String(plan.monthlyPrice),
    priceCurrency: "USD",
    ...(plan.monthlyPrice > 0
      ? {
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: String(plan.monthlyPrice),
            priceCurrency: "USD",
            unitText: "MONTH",
          },
        }
      : {}),
    description: plan.features.join(", "),
    url: "https://docmetrics.io/signup",
  })),
}

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: PRICING_FAQS.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.a,
    },
  })),
}

// ── PAGE ──────────────────────────────────────────────────────
export default function PricingPage(): JSX.Element {
  return (
    <div className="min-h-screen bg-white">

      {/* JSON-LD */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      {/* ── Hero ── */}
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pt-16 pb-12 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-indigo-500 mb-4">
          Pricing
        </p>
        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold text-slate-900 leading-tight mb-5">
          Simple pricing.{" "}
          <span className="text-indigo-600">No surprises.</span>
        </h1>
        <p className="text-base sm:text-lg text-slate-500 leading-relaxed max-w-2xl mx-auto mb-10">
          Start free and scale as you grow. Every plan includes the core
          features you need to track, share, and close deals faster.
        </p>
      </div>

      {/*  Only this part is client-side */}
      <PricingContent />

    </div>
  )
}