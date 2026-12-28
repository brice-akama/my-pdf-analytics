// Save as: app/documents/[id]/components/DealSummaryCard.tsx
'use client'
import { useEffect, useState } from 'react'

export default function DealSummaryCard({ documentId }: { documentId: string }) {
  const [summaries, setSummaries] = useState<any[]>([])

  useEffect(() => {
    fetch(`/api/documents/${documentId}/deal-summary`, { credentials: 'include' })
      .then(r => r.json()).then(d => setSummaries(d.summaries || [])).catch(() => {})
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
          {s.people.map((p: any, i: number) => (
            <p key={i} className="border-t border-slate-100 pt-2 text-xs text-slate-600">
              <b>{p.name}</b> · {p.visits} visit(s) · {Math.floor(p.seconds / 60)}m {p.seconds % 60}s ·
              stopped on page {p.stoppedAt} of {s.pages} · last seen {new Date(p.lastSeen).toLocaleDateString()}
            </p>
          ))}
          <p className="text-xs text-slate-500">
            Your knowledge of this prospect matters. DocMetrics only sees page activity, not what the prospect is thinking.
          </p>
        </div>
      ))}
    </div>
  )
}