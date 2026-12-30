// Save as: lib/dashboardSummaries.ts
// The dashboard uses the same summaries and visit rules as the document page.
import { buildSummary, updateDealSummary } from './dealSummary'

const DAY = 86_400_000

export async function getDashboardDeals(db: any, documentIds: string[]) {
  try {
    const since = new Date(Date.now() - 30 * DAY)
    const tokens: string[] = await db.collection('analytics_logs')
      .distinct('shareToken', { documentId: { $in: documentIds }, action: 'page_view', timestamp: { $gte: since } })
    const saved = await db.collection('deal_summaries').find({ documentId: { $in: documentIds } }).toArray()
    // Refresh up to 20 missing or old summaries. No alerts are sent from here.
    const fresh = new Set(saved.filter((s: any) => Date.now() - +new Date(s.updatedAt) < 5 * 60_000).map((s: any) => s.shareToken))
    for (const token of tokens.filter(t => t && !fresh.has(t)).slice(0, 20)) {
      await updateDealSummary(db, token, { notify: false })
    }
    const all = await db.collection('deal_summaries').find({ documentId: { $in: documentIds } }).toArray()
    return all
      .filter((s: any) => s.people?.length)
      .sort((a: any, b: any) => b.people[0].lastSeen - a.people[0].lastSeen)
      .slice(0, 10)
  } catch (error) {
    console.error('[Dashboard] deals failed:', error)
    return []
  }
}

export async function getEngagedContacts(db: any, documents: any[], userId: string, ownerEmail?: string) {
  try {
    const byId = new Map(documents.map(d => [d._id.toString(), d]))
    const logs = await db.collection('analytics_logs').find({
      documentId: { $in: [...byId.keys()] }, action: 'page_view',
      timestamp: { $gte: new Date(Date.now() - 30 * DAY) },
    }).toArray()

    // Anonymous activity joins an email only if that device used exactly one
    const deviceEmails = new Map<string, Set<string>>()
    logs.forEach((l: any) => {
      if (l.email) deviceEmails.set(l.viewerId, (deviceEmails.get(l.viewerId) || new Set()).add(l.email.toLowerCase()))
    })
    const contacts = new Map<string, Map<string, any[]>>()
    for (const l of logs) {
      const emails = deviceEmails.get(l.viewerId)
      const email = l.email?.toLowerCase() || (emails?.size === 1 ? [...emails][0] : null)
      if (email && email === ownerEmail?.toLowerCase()) continue
      const id = email || l.viewerId
      const docs = contacts.get(id) || new Map<string, any[]>()
      docs.set(l.documentId, [...(docs.get(l.documentId) || []), { ...l, email }])
      contacts.set(id, docs)
    }

    return [...contacts].map(([id, docs]) => {
      const perDoc = [...docs].map(([documentId, docLogs]) => ({
        documentId, document: byId.get(documentId),
        person: buildSummary(docLogs, byId.get(documentId)?.numPages || 1)!.people[0],
      })).sort((a, b) => b.person.lastSeen - a.person.lastSeen)
      const top = perDoc[0]
      const mine = perDoc.some(d => d.document.userId === userId && !d.document.sharedToTeam)
      const team = perDoc.some(d => d.document.sharedToTeam)
      return {
        email: top.person.email || `Anonymous (${id.substring(0, 8)})`,
        visits: perDoc.reduce((sum, d) => sum + d.person.visits, 0),
        docs: perDoc.length,
        totalTime: perDoc.reduce((sum, d) => sum + d.person.seconds, 0),
        lastSeen: new Date(top.person.lastSeen),
        topDocId: top.documentId,
        topDocName: top.document.originalFilename || top.document.filename || 'Untitled',
        // Pages of ONE document only, the latest one
        pageData: Array.from({ length: top.document.numPages || 1 }, (_, i) => ({
          page: i + 1,
          timeSpent: top.person.pageSeconds[i + 1] || 0,
          skipped: !(i + 1 in top.person.pageSeconds),
        })),
        source: mine && team ? 'both' : team ? 'team' : 'my',
      }
    }).sort((a, b) => b.visits - a.visits || b.totalTime - a.totalTime).slice(0, 50)
  } catch (error) {
    console.error('[Dashboard] contacts failed:', error)
    return []
  }
}