// Save as: app/api/cron/deal-summaries/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { dbPromise } from '@/app/api/lib/mongodb'
import { updateDealSummary } from '@/lib/dealSummary'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = await dbPromise
  const tokens: string[] = await db.collection('analytics_sessions')
    .distinct('shareToken', { startedAt: { $gt: new Date(Date.now() - 60 * 86_400_000) } })
  for (const token of tokens) await updateDealSummary(db, token)
  return NextResponse.json({ checked: tokens.length })
}