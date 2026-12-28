// Save as: lib/dealSummary.ts
// One set of rules for the dashboard, email, Slack, Teams and HubSpot. One summary per share link.
import { sendEmail } from './email'
import { sendSlackNotification } from './integrations/slack'
import { syncSummaryNoteToHubSpot, isHubSpotConnected } from './integrations/hubspotSync'
import { sendTeamsNotification } from '@/app/api/integrations/teams/notify/route'

const DAY = 86_400_000
export const NOTE = 'Your knowledge of this prospect matters. DocMetrics only sees page activity, not  what the prospect is thinking.'

type Person = {
  name: string; email: string | null; visits: number; seconds: number
  mainPage: number; stoppedAt: number; furthest: number; lastSeen: number; gapDays: number
}

const time = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`)

function toPerson(logs: any[]): Person {
  logs.sort((a, b) => +new Date(a.timestamp) - +new Date(b.timestamp))
  // Page loads less than 30 minutes apart count as one visit
  const visits: any[][] = []
   for (const log of logs) {
    const visit = visits[visits.length - 1]
    const prior = visit?.[visit.length - 1]
    const gap = prior ? +new Date(log.timestamp) - +new Date(prior.timestamp) : 0

    if (prior && gap < 30 * 60_000 && (log.sessionId === prior.sessionId || gap < 2 * 60_000)) {
      visit.push(log)
    } else {
      visits.push([log])
    }
  }
  const perPage = new Map<number, number>()
  logs.forEach(l => perPage.set(l.pageNumber, (perPage.get(l.pageNumber) || 0) + (l.viewTime || 0)))
  const latest = visits[visits.length - 1]
  const last = latest[latest.length - 1]
  const previous = visits[visits.length - 2]
  const email = logs.find(l => l.email)?.email?.toLowerCase() || null
  return {
    email,
    name: email || 'Anonymous reader',
    visits: visits.length,
    seconds: [...perPage.values()].reduce((a, b) => a + b, 0),
    mainPage: [...perPage].sort((a, b) => b[1] - a[1])[0][0],
    stoppedAt: last.pageNumber,
    furthest: Math.max(...latest.map(l => l.pageNumber)),
    lastSeen: +new Date(last.timestamp),
    gapDays: previous ? Math.floor((+new Date(latest[0].timestamp) - +new Date(previous[previous.length - 1].timestamp)) / DAY) : 0,
  }
}

function judge(people: Person[], pages: number) {
  const latest = people[0]
  const quietDays = Math.floor((Date.now() - latest.lastSeen) / DAY)
  const readers = people.filter(p => p.seconds >= 30)
  const who = latest.name
  const day = new Date(latest.lastSeen).toISOString().slice(0, 10)

  if (!readers.length) return {
    key: 'brief', headline: 'Not enough to interpret yet', confidence: 'Low',
    observed: `${who} opened it briefly.`, mayMean: 'They may only have glanced at it.', nextStep: 'Wait for another visit.',
  }
  if (quietDays >= 7) return {
    key: `quiet:${day}`, headline: `No visits for ${quietDays} days`, confidence: 'Low',
    observed: `The last reader was ${who}, who stopped on page ${latest.stoppedAt} of ${pages}.`,
    mayMean: 'Priorities or timing may have changed. It is not necessarily lost.',
    nextStep: `Send one useful point, perhaps about what is on page ${latest.stoppedAt}.`,
  }
  if (latest.visits > 1 && latest.furthest < pages) return {
    key: `stop:${who}:${latest.visits}:${latest.stoppedAt}`, headline: `Came back and stopped on page ${latest.stoppedAt}`, confidence: 'Medium',
    observed: `${who} returned (visit ${latest.visits}) and reached page ${latest.furthest} of ${pages}. They were on page ${latest.stoppedAt} when last seen.`,
    mayMean: 'They may have found what they needed, have a question, or been interrupted.',
    nextStep: `Check what is on page ${latest.stoppedAt}, then offer to answer questions about it.`,
  }
  if (latest.visits > 1 && latest.gapDays >= 7) return {
    key: `back:${who}:${day}`, headline: `Back after ${latest.gapDays} quiet days`, confidence: 'Medium',
    observed: `${who} returned and spent the most time on page ${latest.mainPage}.`,
    mayMean: 'It may be under consideration again.', nextStep: 'Send a short check-in.',
  }
  if (readers.length > 1) return {
    key: `people:${readers.length}`, headline: 'Several people are reading this link', confidence: 'Medium',
    observed: `${readers.length} readers spent 30 seconds or more. ${who} was the latest and spent the most time on page ${latest.mainPage}.`,
    mayMean: 'It may be getting wider review. Their relationship is not confirmed.',
    nextStep: 'Ask your contact whether anyone else has questions.',
  }
  return {
    key: `read:${who}:${latest.visits}`, headline: latest.visits > 1 ? 'Your reader came back' : 'First read', confidence: latest.visits > 1 ? 'Medium' : 'Low',
    observed: `${who} visited ${latest.visits} time(s), mostly on page ${latest.mainPage}, and reached page ${latest.furthest} of ${pages}.`,
    mayMean: 'They may be reviewing it.', nextStep: `Offer to go through page ${latest.mainPage}.`,
  }
}

const toText = (s: any) => [
  `${s.headline} (${s.confidence} confidence)`, `Document: ${s.documentName}`, '',
  `What DocMetrics observed: ${s.observed}`, `What it may mean: ${s.mayMean}`, `Suggested next step: ${s.nextStep}`, '',
  ...s.people.map((p: Person) => `• ${p.name}: ${p.visits} visit(s), ${time(p.seconds)}, stopped on page ${p.stoppedAt} of ${s.pages}`),
  '', NOTE, `${process.env.NEXT_PUBLIC_APP_URL}/documents/${s.documentId}`,
].join('\n')

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Recalculates one link's summary. Alerts only when something meaningful changed. Never throws.
export async function updateDealSummary(db: any, shareToken: string, { notify = true } = {}) {
  try {
    const share = await db.collection('shares').findOne({ shareToken })
    if (!share) return
    const document = await db.collection('documents').findOne({ _id: share.documentId })
    const owner = await db.collection('profiles').findOne({ user_id: share.userId })
    if (!document) return

    const logs = await db.collection('analytics_logs').find({ shareToken, action: 'page_view' }).toArray()
    // One person per email. Visits from the same device without an email join that person.
    const emailByDevice = new Map(logs.filter((l: any) => l.email).map((l: any) => [l.viewerId, l.email.toLowerCase()]))
    const groups = new Map<string, any[]>()
    for (const l of logs) {
      const id = (l.email?.toLowerCase() || emailByDevice.get(l.viewerId) || l.viewerId) as string
      if (id === owner?.email?.toLowerCase()) continue
      groups.set(id, [...(groups.get(id) || []), { ...l, email: l.email || emailByDevice.get(l.viewerId) }])
    }
    if (!groups.size) return

    const people = [...groups.values()].map(toPerson).sort((a, b) => b.lastSeen - a.lastSeen)
    const pages = document.numPages || 1
    const summary = {
      ...judge(people, pages), shareToken, people, pages,
      documentId: document._id.toString(), userId: share.userId,
      documentName: document.originalFilename || 'Your document',
    }

        const { key, ...display } = summary
    if (!notify || key === 'brief') {
      await db.collection('deal_summaries').updateOne(
        { shareToken }, { $set: { ...display, updatedAt: new Date() } }, { upsert: true })
      return
    }

    // Save, and see what we had before in one step, so two requests cannot both alert
    const before = await db.collection('deal_summaries').findOneAndUpdate(
      { shareToken }, { $set: { ...summary, updatedAt: new Date() } }, { upsert: true, returnDocument: 'before' })
    const previous = before?.value !== undefined ? before.value : before
    if (previous?.key === summary.key) return

    const text = toText(summary)
    const userId = share.userId
    const results = await Promise.allSettled([
      owner?.email && sendEmail({
        to: owner.email, subject: `${summary.headline}: ${summary.documentName}`,
        html: `<div style="font-family:sans-serif;line-height:1.6">${esc(text).replace(/\n/g, '<br>')}</div>`,
        from: 'DocMetrics <noreply@docmetrics.io>',
      }),
      sendSlackNotification({ userId, message: text }),
      sendTeamsNotification({ userId, event: 'deal_insight', documentName: summary.documentName, documentId: summary.documentId, extraInfo: text }),
      people[0].email && (await isHubSpotConnected(userId))
        ? syncSummaryNoteToHubSpot({ userId, viewerEmail: people[0].email, text: esc(text).replace(/\n/g, '<br>') })
        : null,
    ])
    results.forEach(r => { if (r.status === 'rejected') console.error('[DealSummary] send failed:', r.reason) })
  } catch (error) {
    console.error('[DealSummary] failed:', error)
  }
}