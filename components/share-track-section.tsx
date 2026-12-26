"use client"

import { useState } from "react"

const TABS = ["1. Share", "2. Track", "3. Follow up"]

const COPY = [
  {
    title: "Share with confidence",
    text: "Turn your proposal into a secure link. Control who can access it and how they interact with your document."
  },
  {
    title: "Understand buyer engagement",
    text: "See who views your proposal, when they return, and which pages capture their attention."
  },
  {
    title: "Follow up with better context",
    text: "Understand overall engagement and explore individual pages to identify what may need attention in your next conversation."
  },
]

const SETTINGS = ["Require a password", "Require an NDA", "Allow downloads", "Set an expiry date"]

const VIEWS = [
  ["Dana", "Opened the proposal", "just now"],
  ["Sam", "Read the pricing page", "2 min later"],
  ["Lee", "Opened on a phone", "5 min later"],
]

// [page name, seconds spent reading]
const PAGES: [string, number][] = [
  ["Cover", 12], ["Summary", 40], ["Problem", 55], ["Solution", 48],
  ["Scope", 80], ["Pricing", 245], ["Timeline", 50], ["Terms", 65],
]

// One example suggestion per page, in the same order as PAGES
const SUGGESTIONS = [
  "A quick look at the cover says little on its own. Check the other pages before following up.",
  "They may be getting the overview. A short recap could help them share it.",
  "The problem may matter to them. Ask which part is most urgent.",
  "They may be weighing your approach. Offer a short walkthrough.",
  "They may be checking what is included. Ask if the scope fits their needs.",
  "They may be weighing cost or budget. Offer to walk through the options.",
  "Timing may be on their mind. Confirm when they hope to start.",
  "They may have questions about the terms. Ask if anything needs clarifying.",
]

const primary = "rounded-xl bg-blue-600 px-6 py-3 font-bold text-white hover:bg-blue-700"

export function ShareTrackSection() {
  const [step, setStep] = useState(0)
  const [checked, setChecked] = useState([true, false, false, true])
  const [sent, setSent] = useState(false)
  const [page, setPage] = useState(5)

  const longest = Math.max(...PAGES.map(([, s]) => s))
  const [pageName, seconds] = PAGES[page]

  return (
    <section className="w-full bg-white py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4">
        <h2 className="mx-auto mb-8 max-w-3xl text-center text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Don’t just send your proposal. Understand what happens next.
        </h2>

        <div className="overflow-hidden rounded-3xl border border-slate-200">
          <div className="grid grid-cols-3 gap-2 border-b border-slate-200 p-3 sm:flex">
            {TABS.map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setStep(i)}
                aria-pressed={step === i}
                className={`rounded-full px-2 py-3 text-sm font-bold sm:px-6 sm:text-base ${
                  step === i ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid gap-8 p-5 sm:p-10 md:grid-cols-2">
            <div>
              <h3 className="text-2xl font-bold text-slate-900 sm:text-3xl">{COPY[step].title}</h3>
              <p className="mt-4 text-lg text-slate-600">{COPY[step].text}</p>
              <div className="mt-6 flex gap-6 font-bold text-blue-600">
                {step > 0 && (
                  <button type="button" onClick={() => setStep(step - 1)}>← Back</button>
                )}
                {step < 2 && (
                  <button type="button" onClick={() => setStep(step + 1)}>Next step →</button>
                )}
              </div>
              <p className="mt-6 text-sm text-slate-500">Demo with sample data</p>
            </div>

            <div className="rounded-2xl border border-slate-200 p-5 shadow-xl">
              {step === 0 && (
                <>
                  <p className="border-b border-slate-200 pb-3 font-bold">Acme proposal.pdf</p>
                  {SETTINGS.map((label, i) => (
                    <label key={label} className="flex items-center justify-between border-b border-slate-200 py-4">
                      {label}
                      <input
                        type="checkbox"
                        checked={checked[i]}
                        onChange={() => setChecked(checked.map((v, j) => (j === i ? !v : v)))}
                        className="h-5 w-5 accent-blue-600"
                      />
                    </label>
                  ))}
                  <button type="button" onClick={() => setStep(1)} className={`mt-5 ${primary}`}>
                    Create secure link
                  </button>
                </>
              )}

              {step === 1 && (
                <>
                  <p className="font-bold">Your link is ready</p>
                  <button type="button" onClick={() => setSent(true)} className={`my-4 ${primary}`}>
                    {sent ? "Sent" : "Send to 3 buyers"}
                  </button>
                  {sent &&
                    VIEWS.map(([name, action, when]) => (
                      <div key={name} className="flex justify-between gap-3 border-t border-slate-200 py-3">
                        <span><b>{name}</b><br />{action}</span>
                        <span className="text-sm text-slate-500">{when}</span>
                      </div>
                    ))}
                </>
              )}

              {step === 2 && (
                <>
                  <div className="mb-5 rounded-lg border border-blue-200 bg-blue-50 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-bold text-slate-900">Overall engagement</p>
                      <span className="rounded-full bg-blue-600 px-3 py-1 text-sm font-bold text-white">High</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-600">
                      2 return visits · 3 viewers · most time on Pricing
                    </p>
                   <p className="mt-2 text-slate-700">
  <b>Interpretation:</b> The proposal has received repeat visits from multiple viewers, with the most attention on pricing.
</p>
<p className="mt-1 text-slate-700">
  <b>Suggested next step:</b> Consider checking whether the pricing meets their expectations and whether other stakeholders have questions.
</p>
                  </div>
                  <p className="font-bold">Time on each page · Dana</p>
                  <div className="mt-4 flex h-48 items-end gap-2">
                    {PAGES.map(([name, s], i) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setPage(i)}
                        aria-label={`Page ${i + 1}: ${name}`}
                        className="flex h-full flex-1 flex-col items-center justify-end gap-1 text-xs"
                      >
                        <span
                          className={`block w-full rounded-t-md ${page === i ? "bg-blue-600" : "bg-blue-200"}`}
                          style={{ height: `${Math.max((s / longest) * 85, 8)}%` }}
                        />
                        {i + 1}
                      </button>
                    ))}
                  </div>
                  <p className="mt-4 rounded-lg bg-slate-100 p-3">
                    <b>Page {page + 1}: {pageName}</b> · {Math.floor(seconds / 60)}m{" "}
                    {String(seconds % 60).padStart(2, "0")}s reading time
                  </p>
                  <div className="mt-3 rounded-lg bg-amber-50 p-4">
                    <p className="text-sm font-bold text-slate-900">Page-level insight</p>
                    <p className="mt-1 text-slate-700">{SUGGESTIONS[page]}</p>
                   <p className="mt-2 text-sm text-slate-500">
  Based on page engagement. Use your knowledge of the prospect to guide your follow-up.
</p>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}