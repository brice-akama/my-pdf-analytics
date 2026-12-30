// Save as: app/documents/[id]/components/DealSummaryCard.tsx
'use client'
import { useEffect, useState } from 'react'

const time = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`)

export default function DealSummaryCard({ documentId }: { documentId: string }) {
  const [summaries, setSummaries] = useState<any[]>([])

  useEffect(() => {
    const load = () => fetch(`/api/documents/${documentId}/deal-summary`, { credentials: 'include' })
      .then(r => r.json()).then(d => setSummaries(d.summaries || [])).catch(() => {})
    load()
    const timer = setInterval(load, 30000)
    return () => clearInterval(timer)
  }, [documentId])

  return (
    <div className="space-y-4 py-4">
      {summaries.map(s => (
        <div key={s.shareToken} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap justify-between gap-2">
            <h3 className="font-bold text-slate-900">{s.headline}</h3>
            <span className="text-xs text-slate-500">{s.confidence} confidence</span>
          </div>
          <p className="text-sm"><b>What DocMetrics observed:</b> {s.observed}</p>
          <p className="text-sm"><b>What it may mean:</b> {s.mayMean}</p>
          <p className="rounded-lg bg-amber-50 p-3 text-sm"><b>Suggested next step:</b> {s.nextStep}</p>
          {s.overall && <p className="text-xs text-slate-600"><b>Across this link:</b> {s.overall}</p>}
          {s.people?.map((p: any, i: number) => (
            <div key={i} className="border-t border-slate-100 pt-2 text-xs text-slate-600">
              <p className="break-all font-semibold text-slate-900">{p.name}</p>
              {p.change && <p>{p.change}</p>}
              <p>
                {p.visits} visit(s) · {time(p.seconds)} · last on page {p.stoppedAt} of {s.pages} ·{' '}
                {new Date(p.lastSeen).toLocaleString()}
              </p>
            </div>
          ))}
          <p className="text-xs text-slate-500">
            Your knowledge of this prospect matters. DocMetrics sees page activity only. It does not read your document.
          </p>
        </div>
      ))}
    </div>
  )
}