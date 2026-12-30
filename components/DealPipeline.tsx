// Save as: components/DealPipeline.tsx
'use client'
import { useRouter } from 'next/navigation'

export default function DealPipeline({ deals }: { deals: any[] }) {
  const router = useRouter()
  if (!deals.length) return null

  return (
    <div className="border-b border-slate-100 px-6 py-5">
      <h2 className="text-sm font-semibold text-slate-900">What changed on your proposals</h2>
      <p className="mb-4 text-xs text-slate-400">Latest activity first</p>
      <div className="space-y-2">
        {deals.map(d => (
          <button key={d.shareToken} type="button" onClick={() => router.push(`/documents/${d.documentId}`)}
            className="block w-full rounded-xl border border-slate-200 px-4 py-3 text-left hover:bg-slate-50">
            <p className="text-sm font-bold text-slate-900">{d.headline}</p>
            <p className="break-all text-[11px] text-slate-400">
              {d.documentName} · {d.people[0].name}
              {d.people.length > 1 && ` +${d.people.length - 1} more`} · {new Date(d.people[0].lastSeen).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-600">{d.observed}</p>
            <p className="mt-1 text-xs text-slate-900"><b>Next step:</b> {d.nextStep}</p>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">Your knowledge of the prospect matters. DocMetrics sees page activity only.</p>
    </div>
  )
}