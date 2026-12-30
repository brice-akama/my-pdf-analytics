// Save as: lib/dealSummary.ts
// Rule-based. One summary per share link, shared by the dashboard, email, Slack, Teams and HubSpot.
import { sendEmail } from './email'
import { sendSlackNotification } from './integrations/slack'
import { syncSummaryNoteToHubSpot, isHubSpotConnected } from './integrations/hubspotSync'
import { sendTeamsNotification } from '@/app/api/integrations/teams/notify/route'

const DAY = 86_400_000
const MEANINGFUL = 30 // seconds of total reading before we interpret a reader
export const NOTE = 'Your knowledge of this prospect matters. DocMetrics sees page activity only. It does not read your document.'

type Visit = { start: number; end: number; seconds: number; pages: number[]; stoppedAt: number }
export type Person = {
  name: string; email: string | null; visits: number; seconds: number
  mainPage: number; stoppedAt: number; firstSeen: number; lastSeen: number
  pageSeconds: Record<number, number>; gapDays: number; newPages: number[]; change: string
}

const time = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const day = (t: number) => new Date(t).toISOString().slice(0, 10)

// A visit ends when a new session starts more than 2 minutes later, or after 30 idle minutes
function toVisits(logs: any[]): Visit[] {
  const groups: any[][] = []
  for (const log of [...logs].sort((a, b) => +new Date(a.timestamp) - +new Date(b.timestamp))) {
    const group = groups[groups.length - 1]
    const prior = group?.[group.length - 1]
    const gap = prior ? +new Date(log.timestamp) - (+new Date(prior.timestamp) + (prior.viewTime || 0) * 1000) : 0
    if (prior && gap < 30 * 60_000 && (log.sessionId === prior.sessionId || gap < 2 * 60_000)) group.push(log)
    else groups.push([log])
  }
  return groups.map(g => ({
    start: +new Date(g[0].timestamp),
    end: +new Date(g[g.length - 1].timestamp) + (g[g.length - 1].viewTime || 0) * 1000,
    seconds: g.reduce((sum, l) => sum + Math.min(l.viewTime || 0, 300), 0),
    pages: [...new Set<number>(g.map(l => l.pageNumber))],
    stoppedAt: g[g.length - 1].pageNumber,
  }))
}

function toPerson(logs: any[]): Person {
  const visits = toVisits(logs)
  const latest = visits[visits.length - 1]
  const previous = visits[visits.length - 2]
  const pageSeconds: Record<number, number> = {}
  logs.forEach(l => { pageSeconds[l.pageNumber] = (pageSeconds[l.pageNumber] || 0) + Math.min(l.viewTime || 0, 300) })
  const email = logs.find(l => l.email)?.email?.toLowerCase() || null
  const seen = new Set(visits.slice(0, -1).flatMap(v => v.pages))
  const person: Person = {
    email, name: email || 'Anonymous reader', visits: visits.length,
    seconds: Object.values(pageSeconds).reduce((a, b) => a + b, 0),
    mainPage: Number(Object.entries(pageSeconds).sort((a, b) => b[1] - a[1])[0][0]),
    stoppedAt: latest.stoppedAt, firstSeen: visits[0].start, lastSeen: latest.end,
    gapDays: previous ? Math.floor((latest.start - previous.end) / DAY) : 0,
    newPages: previous ? latest.pages.filter(p => !seen.has(p)).sort((a, b) => a - b) : [],
    pageSeconds, change: '',
  }

  if (person.seconds < MEANINGFUL) person.change = 'Brief activity only. Too little to interpret.'
  else if (!previous) person.change = `First visit: ${time(latest.seconds)}, most time on page ${person.mainPage}.`
  else {
    const parts = [person.gapDays >= 3 ? `Returned after ${person.gapDays} days.` : `Returned (visit ${person.visits}).`]
    if (person.newPages.length) parts.push(`Opened page ${person.newPages.join(', ')} for the first time.`)
    if (latest.seconds >= previous.seconds * 1.5 && latest.seconds - previous.seconds >= 30) parts.push('Spent longer than on the previous visit.')
    if (latest.seconds <= previous.seconds * 0.5 && previous.seconds - latest.seconds >= 30) parts.push('Spent less time than on the previous visit.')
    person.change = parts.join(' ')
  }
  return person
}

// people must be sorted by latest activity first
function judge(people: Person[], pages: number) {
  const readers = people.filter(p => p.seconds >= MEANINGFUL)
  if (!readers.length) return {
    key: 'brief', headline: 'Not enough activity to interpret yet', confidence: 'Low',
    observed: `${plural(people.length, 'reader')} opened the link for under ${MEANINGFUL} seconds each.`,
    mayMean: 'Nothing reliable can be said yet.', nextStep: 'Wait for more activity.',
  }

  const focus = readers[0]
  const who = focus.name
  const quiet = Math.floor((Date.now() - people[0].lastSeen) / DAY)
  const stop = focus.stoppedAt < pages ? ` They were last on page ${focus.stoppedAt} of ${pages}.` : ''
  // The page that the most readers spent at least 15 seconds on
  const shared = Array.from({ length: pages }, (_, i) => ({
    page: i + 1, count: readers.filter(p => (p.pageSeconds[i + 1] || 0) >= 15).length,
  })).sort((a, b) => b.count - a.count)[0]

  if (quiet >= 7) return {
    key: `quiet:${day(people[0].lastSeen)}`, headline: `No activity for ${quiet} days`, confidence: 'Low',
    observed: `The last meaningful reader, ${who}, was last on page ${focus.stoppedAt} of ${pages}.`,
    mayMean: 'Timing or priorities may have changed. Silence alone does not show the deal is lost.',
    nextStep: 'Consider one short check-in asking whether this is still under consideration.',
  }
  if (focus.visits === 1 && people.some(p => p !== focus && p.firstSeen < focus.firstSeen)) return {
    key: `new:${who}`, headline: 'A new viewer opened the proposal', confidence: 'Medium',
    observed: `${who} read for ${time(focus.seconds)}, mostly on page ${focus.mainPage}.${stop}`,
    mayMean: 'Someone else has this link. Their role and relationship to your contact are not known.',
    nextStep: 'Consider asking your main contact whether anyone else is reviewing the proposal.',
  }
  if (focus.visits > 1 && focus.gapDays >= 3) return {
    key: `back:${who}:${focus.visits}`, headline: `Reader returned after ${focus.gapDays} days`, confidence: 'Medium',
    observed: `${who}: ${focus.change} Most time overall is on page ${focus.mainPage}.${stop}`,
    mayMean: `The proposal may still be under consideration. This does not show why they came back.`,
    nextStep: `Consider asking whether they need anything clarified about what is on page ${focus.mainPage}.`,
  }
  if (readers.length > 1 && shared.count > 1) return {
    key: `shared:${shared.page}:${shared.count}`, headline: `${shared.count} readers spent time on page ${shared.page}`, confidence: 'Medium',
    observed: `${shared.count} of ${people.length} readers spent 15 seconds or more on page ${shared.page}.`,
    mayMean: 'That page may matter to more than one reader. It does not show they are working together.',
    nextStep: `Consider offering to explain or expand on what is on page ${shared.page}.`,
  }
  if (focus.visits > 1) return {
    key: `return:${who}:${focus.visits}`, headline: 'Returning reader revisited the proposal', confidence: 'Medium',
    observed: `${who}: ${focus.change}${stop}`,
    mayMean: 'They may still be reviewing it.',
    nextStep: `Check what is on page ${focus.mainPage}, then offer to answer questions about it.`,
  }
  return {
    key: `first:${who}`, headline: 'First meaningful visit', confidence: 'Low',
    observed: `${who} read for ${time(focus.seconds)}, mostly on page ${focus.mainPage}.${stop}`,
    mayMean: 'They have started looking at it.', nextStep: 'No need to act yet. A return visit would tell you more.',
  }
}

function overallFacts(people: Person[], logs: any[]) {
  const named = people.filter(p => p.email).length
  const facts = [
    `${plural(named, 'identified reader')}${people.length > named ? ` and ${plural(people.length - named, 'anonymous device')}` : ''}`,
    `${people.filter(p => p.visits > 1).length} returned`,
  ]
  const top = new Map<number, number>()
  logs.forEach(l => top.set(l.pageNumber, (top.get(l.pageNumber) || 0) + Math.min(l.viewTime || 0, 300)))
  const best = [...top].sort((a, b) => b[1] - a[1])[0]
  if (best?.[1]) facts.push(`most combined time on page ${best[0]} (${time(best[1])})`)
  // Trend needs two full weeks of history
  const starts = people.length ? logs.map(l => +new Date(l.timestamp)) : []
  if (starts.length && Date.now() - Math.min(...starts) >= 14 * DAY) {
    const sessions = (from: number, to: number) => new Set(logs.filter(l => {
      const age = Date.now() - +new Date(l.timestamp)
      return age >= from && age < to
    }).map(l => l.sessionId)).size
    const now = sessions(0, 7 * DAY), before = sessions(7 * DAY, 14 * DAY)
    facts.push(now > before ? 'more visits than the week before' : now < before ? 'fewer visits than the week before' : 'visits level with the week before')
  }
  return facts.join(' · ')
}

export function buildSummary(logs: any[], pages: number, ownerEmail?: string) {
  // One person per email. Anonymous activity joins an email only if that device used exactly one.
  const deviceEmails = new Map<string, Set<string>>()
  logs.filter(l => l.email).forEach(l => {
    deviceEmails.set(l.viewerId, (deviceEmails.get(l.viewerId) || new Set()).add(l.email.toLowerCase()))
  })
  const groups = new Map<string, any[]>()
  for (const l of logs) {
    const emails = deviceEmails.get(l.viewerId)
    const email = l.email?.toLowerCase() || (emails?.size === 1 ? [...emails][0] : null)
    if (email && email === ownerEmail?.toLowerCase()) continue
    const id = email || l.viewerId
    groups.set(id, [...(groups.get(id) || []), { ...l, email }])
  }
  if (!groups.size) return null
  const people = [...groups.values()].map(toPerson).sort((a, b) => b.lastSeen - a.lastSeen)
  return { ...judge(people, pages), overall: overallFacts(people, [...groups.values()].flat()), people, pages }
}

const toText = (s: any) => [
  `${s.headline} (${s.confidence} confidence)`, `Document: ${s.documentName}`, '',
  `What DocMetrics observed: ${s.observed}`, `What it may mean: ${s.mayMean}`, `Suggested next step: ${s.nextStep}`, '',
  `Across this link: ${s.overall}`,
  ...s.people.slice(0, 8).map((p: Person) => `• ${p.name}: ${p.change} ${plural(p.visits, 'visit')}, ${time(p.seconds)} in total, last on page ${p.stoppedAt} of ${s.pages}.`),
  '', NOTE, `${process.env.NEXT_PUBLIC_APP_URL}/documents/${s.documentId}`,
].join('\n')

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Recalculates one link's summary. Alerts only when the event changes. Never throws.
export async function updateDealSummary(db: any, shareToken: string, { notify = true } = {}) {
  try {
    const share = await db.collection('shares').findOne({ shareToken })
    if (!share) return
    const document = await db.collection('documents').findOne({ _id: share.documentId })
    if (!document) return
    const owner = await db.collection('profiles').findOne({ user_id: share.userId })
    const logs = await db.collection('analytics_logs').find({ shareToken, action: 'page_view' }).toArray()
    const built = buildSummary(logs, document.numPages || 1, owner?.email)
    if (!built) return

    const { key, ...display } = {
      ...built, shareToken, userId: share.userId, documentId: document._id.toString(),
      documentName: document.originalFilename || 'Your document',
    }
    const summaries = db.collection('deal_summaries')
    if (!notify || key === 'brief') {
      await summaries.updateOne({ shareToken }, { $set: { ...display, updatedAt: new Date() } }, { upsert: true })
      return
    }
    const before = await summaries.findOneAndUpdate(
      { shareToken }, { $set: { ...display, key, updatedAt: new Date() } }, { upsert: true, returnDocument: 'before' })
    const previous = before?.value !== undefined ? before.value : before
       if (previous?.sentKeys?.includes(key)) return
    await summaries.updateOne({ shareToken }, { $addToSet: { sentKeys: key } })

    const text = toText(display)
    const userId = share.userId
    const email = display.people.find((p: Person) => p.email && p.seconds >= MEANINGFUL)?.email
    const results = await Promise.allSettled([
      owner?.email && sendEmail({
        to: owner.email, subject: `${display.headline}: ${display.documentName}`,
        html: `<div style="font-family:sans-serif;line-height:1.6">${esc(text).replace(/\n/g, '<br>')}</div>`,
        from: 'DocMetrics <noreply@docmetrics.io>',
      }),
      sendSlackNotification({ userId, message: text }),
      sendTeamsNotification({ userId, event: 'deal_insight', documentName: display.documentName, documentId: display.documentId, extraInfo: text }),
      email && (await isHubSpotConnected(userId))
        ? syncSummaryNoteToHubSpot({ userId, viewerEmail: email, text: esc(text).replace(/\n/g, '<br>') })
        : null,
    ])
    results.forEach(r => { if (r.status === 'rejected') console.error('[DealSummary] send failed:', r.reason) })
  } catch (error) {
    console.error('[DealSummary] failed:', error)
  }
}