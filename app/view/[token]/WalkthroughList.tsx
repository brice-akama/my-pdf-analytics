// Save as: app/view/[token]/WalkthroughList.tsx
'use client'
import { useState } from 'react'

export default function WalkthroughList({ videos, watched, activePage, onSelect }: {
  videos: Record<number, string>
  watched: string[]
  activePage?: number
  onSelect: (page: number, url: string) => void
}) {
  const [open, setOpen] = useState(false)
  const pages = Object.keys(videos).map(Number).sort((a, b) => a - b)
  const seen = pages.filter(p => watched.includes(videos[p])).length

  return (
    <div className="flex flex-col items-end gap-2">
      {open && (
        <div className="max-h-64 w-60 overflow-y-auto rounded-xl border border-white/10 bg-[#1e2533] p-2 shadow-2xl">
          {pages.map(page => (
            <button
              key={page}
              type="button"
              onClick={() => { setOpen(false); onSelect(page, videos[page]) }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-white hover:bg-white/10 ${
                activePage === page ? 'bg-indigo-500/30' : ''
              }`}
            >
              <span>{page === 0 ? 'Introduction' : `Page ${page}`}</span>
              <span className={watched.includes(videos[page]) ? 'text-green-400' : 'text-amber-300'}>
                {watched.includes(videos[page]) ? '✓ Watched' : 'New'}
              </span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="rounded-full bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-lg"
      >
        Walkthroughs · {seen}/{pages.length} watched
      </button>
    </div>
  )
}