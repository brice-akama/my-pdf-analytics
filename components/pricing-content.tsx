// components/pricing-content.tsx
"use client"
import { useState } from "react"
import Link from "next/link"
import { Check } from "lucide-react"
import { PLANS, COMPARE_SECTIONS, PRICING_FAQS, type CompareValue } from "@/lib/plans"

// One cell of the compare table: tick, dash, or text
const CompareCell = ({ value }: { value: CompareValue }) => {
  if (value === true) return <Check className="w-5 h-5 text-indigo-600" />
  if (value === false || value === "—" || value === "-") {
    return <span className="text-slate-300 text-lg">—</span>
  }
  return <span className="text-sm text-slate-700 text-center">{value}</span>
}

const CompareRow = ({
  name,
  values,
  isLast = false,
}: {
  name: string
  values: CompareValue[]
  isLast?: boolean
}) => (
  <div
    className={`grid grid-cols-5 gap-4 items-center py-3 ${
      !isLast ? "border-b border-slate-100" : ""
    }`}
  >
    <div className="col-span-1">
      <span className="text-sm text-slate-700">{name}</span>
    </div>
    {values.map((value, idx) => (
      <div key={idx} className="flex justify-center">
        <CompareCell value={value} />
      </div>
    ))}
  </div>
)

export function PricingContent() {
  const [billing, setBilling] = useState<"monthly" | "yearly">("monthly")

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-24">

      {/* Billing toggle */}
      <div className="flex justify-center mb-12">
        <div className="inline-flex items-center gap-1 bg-slate-100 rounded-xl p-1">
          <button
            onClick={() => setBilling("monthly")}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-all ${
              billing === "monthly"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            Monthly
          </button>
          <button
            onClick={() => setBilling("yearly")}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
              billing === "yearly"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            Yearly
            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-xs font-bold rounded-full">
              Save 20%
            </span>
          </button>
        </div>
      </div>

      {/* ── Plans ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {PLANS.map((plan) => (
          <div
            key={plan.id}
            className={`relative bg-white rounded-2xl overflow-hidden flex flex-col ${
              plan.popular
                ? "ring-2 ring-indigo-600 shadow-xl"
                : "border border-slate-200 shadow-sm"
            }`}
          >
            {plan.popular && (
              <div className="bg-indigo-600 text-white text-xs font-semibold text-center py-2 tracking-wide">
                Most Popular
              </div>
            )}
            <div className="p-7 flex flex-col flex-1">
              <div className="mb-6">
                <h3 className="text-lg font-semibold text-slate-900 mb-1">{plan.name}</h3>
                <p className="text-sm text-slate-500">{plan.description}</p>
              </div>
              <div className="mb-8">
                <div className="flex items-baseline gap-1">
                  <span className="text-4xl font-bold text-slate-900">
                    ${billing === "monthly" ? plan.monthlyPrice : plan.yearlyPrice}
                  </span>
                  <span className="text-slate-500 text-sm">/{plan.period}</span>
                </div>
                {billing === "yearly" && plan.monthlyPrice > 0 && (
                  <p className="text-xs text-emerald-600 mt-1 font-medium">
                    Save ${(plan.monthlyPrice - plan.yearlyPrice) * 12}/year
                  </p>
                )}
                {plan.monthlyPrice === 0 && (
                  <p className="text-xs text-slate-400 mt-1">No credit card required</p>
                )}
              </div>
              <Link
                href={plan.href}
                className={`w-full py-3 px-4 rounded-xl font-semibold text-sm text-center transition-all mb-8 ${
                  plan.popular
                    ? "bg-indigo-600 text-white hover:bg-indigo-700"
                    : plan.monthlyPrice === 0
                    ? "bg-slate-900 text-white hover:bg-slate-800"
                    : "bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-200"
                }`}
              >
                {plan.cta}
              </Link>
              <div className="space-y-3 flex-1">
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-4">
                  What is included
                </p>
                {plan.features.map((feature, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <div className="flex-shrink-0 h-5 w-5 rounded-full bg-indigo-50 flex items-center justify-center mt-0.5">
                      <Check className="w-3 h-3 text-indigo-600" />
                    </div>
                    <span className="text-sm text-slate-600 leading-relaxed">{feature}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Trial explanation — one clear sentence about how the trial works */}
      <p className="text-center text-sm text-slate-500 mt-8">
        Every new account starts with a 14-day Pro trial. After it ends you move to the Free
        plan unless you subscribe.
      </p>

      {/* ── Compare plans ── */}
      <div className="mt-24">
        <h2 className="text-2xl sm:text-3xl font-semibold text-slate-900 text-center mb-3">
          Compare all plans
        </h2>
        <p className="text-center text-slate-500 mb-12 text-sm">
          See exactly what is included in each plan
        </p>

        {/* Header */}
        <div className="bg-slate-50 rounded-xl overflow-hidden mb-2">
          <div className="grid grid-cols-5 gap-4 px-6 py-4 border-b border-slate-200">
            <div className="col-span-1" />
            {PLANS.map((plan) => (
              <div key={plan.id} className="text-center">
                <p className="font-semibold text-slate-900 text-sm">{plan.name}</p>
                <p className="text-xs text-slate-500">
                  ${billing === "monthly" ? plan.monthlyPrice : plan.yearlyPrice}
                  {plan.monthlyPrice > 0 ? "/mo" : " free"}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Sections — every row is generated from lib/planLimits.ts */}
        {COMPARE_SECTIONS.map((section) => (
          <div
            key={section.title}
            className="bg-white rounded-xl border border-slate-200 overflow-hidden mb-4"
          >
            <div className="p-6">
              <h3 className="text-sm font-semibold text-slate-900 mb-4 pb-3 border-b border-slate-100 uppercase tracking-wide">
                {section.title}
              </h3>
              <div className="space-y-1">
                {section.rows.map((row, i) => (
                  <CompareRow
                    key={row.name}
                    name={row.name}
                    values={row.values}
                    isLast={i === section.rows.length - 1}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* ── FAQ ── */}
      <div className="mt-24">
        <h2 className="text-2xl sm:text-3xl font-semibold text-slate-900 text-center mb-12">
          Frequently asked questions
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl mx-auto">
          {PRICING_FAQS.map((item, i) => (
            <div key={i} className="bg-white rounded-xl border border-slate-200 p-6">
              <h4 className="font-semibold text-slate-900 mb-2 text-sm">{item.q}</h4>
              <p className="text-sm text-slate-500 leading-relaxed">{item.a}</p>
            </div>
          ))}
        </div>
      </div>

      {/* ── CTA ── */}
      <div className="mt-16">
        <div className="rounded-2xl bg-indigo-600 px-8 py-14 sm:px-14 text-center">
          <h2 className="text-2xl sm:text-3xl font-semibold text-white mb-4">
            Start for free today.
          </h2>
          <p className="text-base text-white/80 max-w-xl mx-auto mb-8">
            No credit card required. Upload your first document and see real analytics in under two minutes.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/signup"
              className="inline-flex items-center gap-2 bg-white text-indigo-600 font-semibold px-8 py-3 rounded-xl hover:bg-indigo-50 transition-colors shadow-sm text-sm"
            >
              Get started free
            </Link>
            <Link
              href="/contact"
              className="inline-flex items-center gap-2 border border-white/40 text-white font-medium px-8 py-3 rounded-xl hover:bg-white/10 transition-colors text-sm"
            >
              Contact us
            </Link>
          </div>
          <p className="text-xs text-white/60 mt-5">No credit card required · Cancel anytime</p>
        </div>
      </div>

    </div>
  )
}