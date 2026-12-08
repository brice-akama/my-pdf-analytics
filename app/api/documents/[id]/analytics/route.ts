// app/api/documents/[id]/analytics/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { dbPromise } from '@/app/api/lib/mongodb';
import { verifyUserFromRequest } from '@/lib/auth';
import { ObjectId } from 'mongodb';
import { canAccessDocument } from '@/lib/teamAccess';
import { checkAccess } from '@/lib/checkAccess';
import { getAnalyticsLevel } from '@/lib/planLimits';




export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // ── Auth + plan via checkAccess ──────────────────────────────
    const access = await checkAccess(request)
    if (!access.ok) return access.response

    const analyticsLevel = getAnalyticsLevel(access.plan)
    // 'basic'    → free plan    → view counts only
    // 'full'     → starter/pro  → per-viewer breakdown, charts
    // 'advanced' → business     → everything + compliance

    const db = await dbPromise;
    const documentId = new ObjectId(id);

    const document = await db.collection('documents').findOne({ _id: documentId });
    if (!document) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

    const hasAccess = await canAccessDocument(db, document, access.userId);
    if (!hasAccess) return NextResponse.json({ error: 'Access denied' }, { status: 403 });

    // ── Self-heal: some documents were saved with a wrong page count (1).
    // pageDimensions is read straight from the PDF's page list, so its length is the real count.
    try {
      const realPageCount = Array.isArray(document.pageDimensions) ? document.pageDimensions.length : 0;
      if (realPageCount > 0 && realPageCount !== document.numPages) {
        document.numPages = realPageCount;
        await db.collection('documents').updateOne(
          { _id: documentId },
          { $set: { numPages: realPageCount } }
        );
      }
    } catch (err) {
      console.error('Page count self-heal failed (non-fatal):', err);
    }

     

    const ownerProfile = await db.collection('profiles').findOne({
      user_id: document.userId
    });

    const tracking = document.tracking || {};
    const analyticsData = document.analytics || {};

    // ── Core views (always computed — needed even for basic) ──────
    const allSessions = await db.collection('analytics_sessions')
      .find({ documentId: id })
      .toArray();

    const oldViews = await db.collection('document_views')
      .find({ documentId })
      .sort({ viewedAt: -1 })
      .toArray();

    const analyticsLogs = await db.collection('analytics_logs')
      .find({
        documentId: id,
        action: { $in: ['document_viewed', 'page_view'] }
      })
      .toArray();

    const totalViews = Math.max(
      tracking.views || 0,
      oldViews.length,
      analyticsLogs.filter((l: any) => l.action === 'document_viewed').length,
      allSessions.length
    );

    const uniqueViewerEmails = new Set<string>();
    oldViews.forEach((v: any) => {
      if (v.viewerEmail) uniqueViewerEmails.add(v.viewerEmail);
      else if (v.viewerId) uniqueViewerEmails.add(v.viewerId);
    });

    analyticsLogs.forEach((l: any) => {
      if (l.email) uniqueViewerEmails.add(l.email);
      else if (l.viewerId) uniqueViewerEmails.add(l.viewerId);
    });
    allSessions.forEach((s: any) => {
      if (s.email) uniqueViewerEmails.add(s.email);
      else if (s.viewerId) uniqueViewerEmails.add(s.viewerId);
    });

    // ── Anonymous fingerprint grouping ───────────────────────────────
    // Group sessions that share the same viewerId — same device across
    // sessions — so anonymous viewers appear as one person, not many.
    const anonFingerprintMap = new Map<string, {
      viewerId: string
      sessionCount: number
      firstSeen: Date
      lastSeen: Date
      pagesViewed: Set<number>
      totalTime: number
    }>();

    for (const session of allSessions) {
      if (session.email) continue; // identified — skip
      const vid = session.viewerId;
      if (!vid) continue;

      const existing = anonFingerprintMap.get(vid);
      const sessionStart = new Date(session.startedAt);
      const sessionEnd = session.endedAt ? new Date(session.endedAt) : sessionStart;

      if (!existing) {
        anonFingerprintMap.set(vid, {
          viewerId: vid,
          sessionCount: 1,
          firstSeen: sessionStart,
          lastSeen: sessionEnd,
          pagesViewed: new Set(session.pagesViewed || []),
          totalTime: session.duration || 0,
        });
      } else {
        existing.sessionCount++;
        existing.totalTime += session.duration || 0;
        (session.pagesViewed || []).forEach((p: number) => existing.pagesViewed.add(p));
        if (sessionStart < existing.firstSeen) existing.firstSeen = sessionStart;
        if (sessionEnd > existing.lastSeen) existing.lastSeen = sessionEnd;
      }
    }

    const uniqueViewers = Math.max(
      tracking.uniqueVisitors?.length || 0,
      uniqueViewerEmails.size
    );

    // ── Buying committee growth detection ─────────────────────────
    // ── Free email providers are not buying committees ────────────
    const FREE_EMAIL_DOMAINS = new Set([
      'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com',
      'icloud.com', 'me.com', 'aol.com', 'protonmail.com',
      'mail.com', 'live.com', 'msn.com', 'googlemail.com',
    ]);

    // ── Functional mailbox heuristic — cheap signal for role, no enrichment API ──
const FUNCTIONAL_MAILBOX_PATTERNS: Record<string, string> = {
  legal: 'Legal', procurement: 'Procurement', finance: 'Finance',
  security: 'Security', compliance: 'Compliance', accounting: 'Accounting',
  it: 'IT', purchasing: 'Purchasing',
};

function detectFunctionalMailbox(email: string): string | null {
  const localPart = email.split('@')[0]?.toLowerCase() || '';
  for (const [pattern, label] of Object.entries(FUNCTIONAL_MAILBOX_PATTERNS)) {
    if (localPart === pattern || localPart.startsWith(`${pattern}.`) || localPart.startsWith(`${pattern}-`)) {
      return label;
    }
  }
  return null;
}

    const uniqueDomainViewers = allSessions
      .filter((s: any) => s.email)
      .reduce((acc: Record<string, string[]>, s: any) => {
        const domain = s.email?.split('@')[1];
        // Skip free providers — they are individuals not organisations
        if (!domain || FREE_EMAIL_DOMAINS.has(domain.toLowerCase())) return acc;
        if (!acc[domain]) acc[domain] = [];
        if (!acc[domain].includes(s.email)) acc[domain].push(s.email);
        return acc;
      }, {});

    const committeeSize = Math.max(
      ...Object.values(uniqueDomainViewers).map((v: any) => v.length),
      1
    );
    const committeeGrowing = committeeSize >= 2;
    const prospectDomain = Object.keys(uniqueDomainViewers)[0] || 'the prospect company';

    // ── Fallback committee detection — for free email providers ───
    // Domain matching misses cases where someone forwards a share link
    // to a personal Gmail/Outlook address. If 2+ distinct identified
    // viewers used the SAME share link, that is still internal sharing —
    // it just cannot be confirmed as the same company by domain alone.
    const identifiedEmailsByShare = new Map<string, Set<string>>();
    allSessions.forEach((s: any) => {
      if (!s.email || !s.shareToken) return;
      if (!identifiedEmailsByShare.has(s.shareToken)) {
        identifiedEmailsByShare.set(s.shareToken, new Set());
      }
      identifiedEmailsByShare.get(s.shareToken)!.add(s.email);
    });

    const maxSharedLinkViewers = Math.max(
      ...Array.from(identifiedEmailsByShare.values()).map(set => set.size),
      0
    );

    // True if multiple distinct people opened the SAME link, even on free email
    const sharedLinkMultiViewer = maxSharedLinkViewers >= 2;

    // Final committee signal — domain match OR same-link multi-viewer
    const committeeSizeFinal = Math.max(committeeSize, maxSharedLinkViewers);
    const committeeGrowingFinal = committeeGrowing || sharedLinkMultiViewer;

    // Distinguish HOW we know — domain-confirmed vs link-only
    const committeeConfidence: 'domain_confirmed' | 'link_only' | 'none' =
      committeeGrowing ? 'domain_confirmed'
        : sharedLinkMultiViewer ? 'link_only'
          : 'none';

    // ── Committee sharing velocity — cluster detection + ongoing arrivals ──
    function formatGap(ms: number): string {
      const hours = ms / (1000 * 60 * 60);
      if (hours < 24) {
        const h = Math.max(1, Math.round(hours));
        return `${h} hour${h !== 1 ? 's' : ''}`;
      }
      const days = Math.round(hours / 24);
      return `${days} day${days !== 1 ? 's' : ''}`;
    }

    type SharingVelocityResult = {
      hasCluster: boolean;
      clusterSize: number;
      clusterWindowLabel: string | null;
      postClusterArrivals: { gapLabel: string }[];
      fallbackGaps: { gapLabel: string }[];
      narrative: string | null;
    };

    function computeSharingVelocity(sortedTimestamps: number[]): SharingVelocityResult {
      const WINDOW_MS = 72 * 60 * 60 * 1000; // 72-hour cluster window

      const empty: SharingVelocityResult = {
        hasCluster: false,
        clusterSize: 0,
        clusterWindowLabel: null,
        postClusterArrivals: [],
        fallbackGaps: [],
        narrative: null,
      };

      try {
        if (!sortedTimestamps || sortedTimestamps.length < 2) return empty;

        // Find the largest cluster where every member falls within 72h of the first member of that cluster
        let bestStart = 0;
        let bestEnd = 0;
        for (let i = 0; i < sortedTimestamps.length; i++) {
          let j = i;
          while (
            j + 1 < sortedTimestamps.length &&
            sortedTimestamps[j + 1] - sortedTimestamps[i] <= WINDOW_MS
          ) {
            j++;
          }
          if (j - i > bestEnd - bestStart) {
            bestStart = i;
            bestEnd = j;
          }
        }

        const clusterSize = bestEnd - bestStart + 1;

        // ── No real cluster (max group size is 1) — report individual gaps instead ──
        if (clusterSize < 2) {
          const fallbackGaps = sortedTimestamps.slice(1).map((t, idx) => ({
            gapLabel: formatGap(t - sortedTimestamps[idx]),
          }));
          const narrative = fallbackGaps.length > 0
            ? `Viewers have opened this one at a time, spaced ${fallbackGaps.map(g => g.gapLabel).join(', then ')} apart — no tight cluster yet.`
            : null;
          return { ...empty, fallbackGaps, narrative };
        }

        // ── Cluster found — report its size, then any arrivals after it ──
        const clusterWindowMs = sortedTimestamps[bestEnd] - sortedTimestamps[bestStart];
        const clusterWindowLabel = formatGap(clusterWindowMs);

        const postClusterTimestamps = sortedTimestamps.slice(bestEnd + 1);
        const postClusterArrivals = postClusterTimestamps.map((t, idx) => {
          const prevTime = idx === 0 ? sortedTimestamps[bestEnd] : postClusterTimestamps[idx - 1];
          return { gapLabel: formatGap(t - prevTime) };
        });

        let narrative = `${clusterSize} people opened this within ${clusterWindowLabel}.`;
        postClusterArrivals.forEach((arrival, idx) => {
          narrative += ` ${idx === 0 ? 'A new person' : 'Another new person'} opened it ${arrival.gapLabel} after that${idx === 0 ? ' cluster' : ''}.`;
        });

        return {
          hasCluster: true,
          clusterSize,
          clusterWindowLabel,
          postClusterArrivals,
          fallbackGaps: [],
          narrative,
        };
      } catch {
        // Never let a velocity bug affect the rest of analytics
        return empty;
      }
    }

    const domainEmails = uniqueDomainViewers[prospectDomain] || [];
    const domainFirstSeenTimes = domainEmails
      .map((e: string) => {
        const viewerSessions = allSessions.filter((s: any) => s.email === e);
        const times = viewerSessions
          .map((s: any) => new Date(s.startedAt).getTime())
          .filter((t: number) => !isNaN(t) && t > 0);
        return times.length > 0 ? Math.min(...times) : null;
      })
      .filter((t): t is number => t !== null)
      .sort((a, b) => a - b);

    const sharingVelocity = computeSharingVelocity(domainFirstSeenTimes);

    const primaryViewerEmail = allSessions

      .filter((s: any) => s.email)

      .sort((a: any, b: any) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())[0]?.email || null;

    // ── Week-over-week comparison — only meaningful once a deal has enough history ──
    let weekOverWeek: { thisWeekViews: number; lastWeekViews: number; trend: 'increasing' | 'decreasing' | 'flat' } | null = null;

    try {
      const validTimes = allSessions
        .map((s: any) => new Date(s.startedAt).getTime())
        .filter((t: number) => !isNaN(t) && t > 0);

      if (validTimes.length > 0) {
        const firstSessionTime = Math.min(...validTimes);
        const daysSinceFirstSession = Math.floor((Date.now() - firstSessionTime) / (1000 * 60 * 60 * 24));

        if (daysSinceFirstSession >= 7) {
          const now = Date.now();
          const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
          const fourteenDaysAgo = now - 14 * 24 * 60 * 60 * 1000;

          const thisWeekViews = validTimes.filter((t: number) => t >= sevenDaysAgo).length;
          const lastWeekViews = validTimes.filter((t: number) => t >= fourteenDaysAgo && t < sevenDaysAgo).length;

          const trend = thisWeekViews > lastWeekViews ? 'increasing'
            : thisWeekViews < lastWeekViews ? 'decreasing'
              : 'flat';

          weekOverWeek = { thisWeekViews, lastWeekViews, trend };
        }
      }
    } catch {
      weekOverWeek = null;
    }

    // ── Reawakening detector — silence, then a return, on a specific section ──
    // Self-contained: computes its own "top re-read page" from analyticsLogs,
    // which is already fetched earlier in this route. Does not depend on
    // any variable defined later in the file (recipientPageTracking, dealInsight).
    let reawakening: {
      narrative: string;
      daysSilent: number;
      page: number | null;
      reReadCount: number;
      stakeholderCount: number;
    } | null = null;

    try {
      const validSessionTimes = allSessions
        .map((s: any) => new Date(s.startedAt).getTime())
        .filter((t: number) => !isNaN(t) && t > 0)
        .sort((a: number, b: number) => a - b);

      if (validSessionTimes.length >= 2) {
        const mostRecent = validSessionTimes[validSessionTimes.length - 1];
        const secondMostRecent = validSessionTimes[validSessionTimes.length - 2];
        const gapDays = Math.floor((mostRecent - secondMostRecent) / (1000 * 60 * 60 * 24));

        if (gapDays >= 7) {
          // Build a top-level "which page gets re-read the most" from page_view logs,
          // grouped by page number, counting distinct sessions per page.
          const pageSessionMap = new Map<number, Set<string>>();
          analyticsLogs
            .filter((l: any) => l.action === 'page_view' && l.pageNumber)
            .forEach((l: any) => {
              if (!pageSessionMap.has(l.pageNumber)) pageSessionMap.set(l.pageNumber, new Set());
              if (l.sessionId) pageSessionMap.get(l.pageNumber)!.add(l.sessionId);
            });

          const reReadCandidates = Array.from(pageSessionMap.entries())
            .map(([page, sessions]) => ({ page, count: sessions.size }))
            .filter(p => p.count >= 2)
            .sort((a, b) => b.count - a.count);

          const topReReadPage = reReadCandidates[0] || null;

          if (topReReadPage) {
            const stakeholderCount = committeeSizeFinal || 1;
            reawakening = {
              narrative: `Deal re-engaging: page ${topReReadPage.page} revisited ${topReReadPage.count} time${topReReadPage.count > 1 ? 's' : ''} by ${stakeholderCount} stakeholder${stakeholderCount > 1 ? 's' : ''} after ${gapDays} days of inactivity.`,
              daysSilent: gapDays,
              page: topReReadPage.page,
              reReadCount: topReReadPage.count,
              stakeholderCount,
            };
          }
        }
      }
    } catch {
      reawakening = null;
    }


    // ── New-viewer return signal — medium (appeared once) vs strong (appeared, then returned after quiet) ──
    // Distinct from `reawakening`: this tracks a SPECIFIC new person's own return pattern,
    // not the whole document going quiet. Lighter weight — only needs 2 signals, not 3.
    let newViewerSignal: {
      strength: 'medium' | 'strong';
      narrative: string;
      email: string | null;
      daysBetweenVisits: number | null;
    } | null = null;

    try {
      // Identify the most recently arrived new viewer (by domain, excluding the primary/original viewer)
      const domainEmailsForNewViewer = uniqueDomainViewers[prospectDomain] || [];
      const nonPrimaryEmails = domainEmailsForNewViewer.filter((e: string) => e !== primaryViewerEmail);

      if (nonPrimaryEmails.length > 0) {
        // Most recently-arrived secondary viewer = the one whose first session started latest
        let mostRecentNewViewer: { email: string; firstSeen: number; sessionTimes: number[] } | null = null;

        for (const email of nonPrimaryEmails) {
          const viewerSessions = allSessions
            .filter((s: any) => s.email === email)
            .map((s: any) => new Date(s.startedAt).getTime())
            .filter((t: number) => !isNaN(t) && t > 0)
            .sort((a: number, b: number) => a - b);

          if (viewerSessions.length === 0) continue;
          const firstSeen = viewerSessions[0];

          if (!mostRecentNewViewer || firstSeen > mostRecentNewViewer.firstSeen) {
            mostRecentNewViewer = { email, firstSeen, sessionTimes: viewerSessions };
          }
        }

        if (mostRecentNewViewer) {
          if (mostRecentNewViewer.sessionTimes.length === 1) {
            // ── MEDIUM: appeared once, no return yet ──
            newViewerSignal = {
              strength: 'medium',
              narrative: `DocMetrics observed a new viewer, ${mostRecentNewViewer.email}, opening this document for the first time.`,
              email: mostRecentNewViewer.email,
              daysBetweenVisits: null,
            };
          } else {
            // ── STRONG: appeared, then returned — check the gap before their return ──
            const [first, second] = mostRecentNewViewer.sessionTimes;
            const gapDays = Math.floor((second - first) / (1000 * 60 * 60 * 24));

                   const functionalLabel = detectFunctionalMailbox(mostRecentNewViewer.email);
        const functionalNote = functionalLabel ? ` This address appears to route to ${functionalLabel}.` : '';

        newViewerSignal = {
          strength: 'strong',
          narrative: `DocMetrics observed a new viewer, ${mostRecentNewViewer.email}, open this document and then return again ${gapDays} day${gapDays !== 1 ? 's' : ''} later.${functionalNote}`,
          email: mostRecentNewViewer.email,
          daysBetweenVisits: gapDays,
        };
          }
        }
      }
    } catch {
      newViewerSignal = null;
    }

    // ── Active driver — the most engaged viewer among the committee, by recency + depth ──
    // Language rule: never say "internally" or imply process knowledge we don't have —
    // only state what the data shows: engagement level and last activity date.
    let activeDriver: {
      email: string;
      narrative: string;
      totalTimeSeconds: number;
      daysSinceLastActivity: number;
    } | null = null;

    try {
      const domainEmailsForDriver = uniqueDomainViewers[prospectDomain] || [];

      if (domainEmailsForDriver.length >= 2) {
        const candidates = domainEmailsForDriver.map((email: string) => {
          const viewerSessions = allSessions.filter((s: any) => s.email === email);
          const viewerLogs = analyticsLogs.filter((l: any) => l.email === email && l.action === 'page_view');
          const totalTimeSeconds = viewerLogs.reduce((sum: number, l: any) => sum + (l.viewTime || 0), 0);

          const sessionTimes = viewerSessions
            .map((s: any) => new Date(s.startedAt).getTime())
            .filter((t: number) => !isNaN(t) && t > 0);

          const lastActivityTime = sessionTimes.length > 0 ? Math.max(...sessionTimes) : null;
          const daysSinceLastActivity = lastActivityTime
            ? Math.floor((Date.now() - lastActivityTime) / (1000 * 60 * 60 * 24))
            : null;

          return { email, totalTimeSeconds, daysSinceLastActivity };
        }).filter(c => c.daysSinceLastActivity !== null);

        if (candidates.length > 0) {
          const topDriver = candidates.sort((a, b) => b.totalTimeSeconds - a.totalTimeSeconds)[0];

          const narrative = topDriver.daysSinceLastActivity! <= 1
            ? `${topDriver.email} is the most engaged viewer on this document, with activity as recently as today.`
            : `${topDriver.email} has been the most engaged viewer, though the most recent activity from anyone was ${topDriver.daysSinceLastActivity} day${topDriver.daysSinceLastActivity !== 1 ? 's' : ''} ago.`;

          activeDriver = {
            email: topDriver.email,
            narrative,
            totalTimeSeconds: topDriver.totalTimeSeconds,
            daysSinceLastActivity: topDriver.daysSinceLastActivity!,
          };
        }
      }
    } catch {
      activeDriver = null;
    }



    // ── Secondary viewer engagement quality scoring ───────────────
    // Izzy insight: a viewer spending 8 minutes on pricing is
    // categorically different from one who opens for 12 seconds.
    // We score each secondary viewer by time spent to separate
    // passive opens from active evaluation.



    const secondaryViewerEngagement = committeeGrowing
      ? await Promise.all(
        (uniqueDomainViewers[prospectDomain] || [])
          .filter((email: string) => email !== primaryViewerEmail)
          .map(async (email: string) => {
            const viewerLogs = await db.collection('analytics_logs').find({
              documentId: id,
              action: 'page_view',
              email,
            }).toArray();

            const totalTime = viewerLogs.reduce(
              (sum: number, l: any) => sum + (l.viewTime || 0), 0
            );

            const pagesViewed = new Set(viewerLogs.map((l: any) => l.pageNumber)).size;

            const engagementQuality = totalTime >= 300
              ? 'high'
              : totalTime >= 60
                ? 'medium'
                : 'low';

            return {
              email,
              totalTimeSeconds: totalTime,
              pagesViewed,
              engagementQuality,
            };
          })
      )
      : [];

    const hasHighQualitySecondaryViewer = secondaryViewerEngagement.some(
      (v: any) => v.engagementQuality === 'high'
    );

    const hasMediumQualitySecondaryViewer = secondaryViewerEngagement.some(
      (v: any) => v.engagementQuality === 'medium'
    );

    // Build recommended action based on committee size AND engagement quality
    const velocityNote = sharingVelocity.narrative ? ` ${sharingVelocity.narrative}` : '';

    const recommendedAction = committeeConfidence === 'domain_confirmed'
      ? hasHighQualitySecondaryViewer
        ? `Signal detected (high confidence): ${committeeSizeFinal} people from ${prospectDomain} have opened your proposal and at least one secondary viewer spent significant time engaging with specific sections.${velocityNote} This is not a passive forward. Someone beyond your original contact is actively evaluating this. Ask your champion who else is now involved and what each person cares about most before sending any follow up.`
        : hasMediumQualitySecondaryViewer
          ? `Signal detected (high confidence): ${committeeSizeFinal} people from ${prospectDomain} have opened your proposal. Secondary viewers show moderate engagement. The proposal is circulating internally but evaluation depth varies. Consider asking your champion who else is involved before following up.`
          : `Signal detected (medium confidence): ${committeeSizeFinal} people from ${prospectDomain} have opened your proposal but secondary viewers opened briefly. This may be a passive forward rather than active internal evaluation. Monitor for return visits from secondary viewers before acting.`
      : committeeConfidence === 'link_only'
        ? `Signal detected (medium confidence): ${committeeSizeFinal} different people have opened this document using the same share link. Their email addresses do not share a company domain, so this may be a personal email being used for business, or the link being forwarded outside the original company. Either way, more than one person is now looking at this document. Asking your contact who else has seen it may clarify the picture.`
        : `Signal detected (low confidence): Engagement from a single viewer only. No internal sharing detected yet. Context-based follow up may be appropriate depending on your sales stage.`;

    const shares = await db.collection('shares')
      .find({ documentId })
      .toArray();

    const totalShares = tracking.shares || shares.length;
    const downloads = tracking.downloads || oldViews.filter((v: any) => v.downloaded).length;

    // ── BASIC plan response — return only counts, nothing personal ─
    // Free users see: total views, unique viewers, completion rate,
    // share count, last viewed date — and an upgrade prompt.
    // Everything else is stripped before it leaves the server.
    if (analyticsLevel === 'basic') {
      const completedSessionsCount = allSessions.filter((s: any) => {
        return (s.pagesViewed?.length || 0) >= document.numPages;
      }).length;

      const completionRate = totalViews
        ? Math.round((completedSessionsCount / totalViews) * 100)
        : 0;

      const today = new Date();
      const viewsByDate = Array.from({ length: 30 }, (_, i) => {
        const date = new Date(today);
        date.setDate(today.getDate() - (29 - i));
        const start = new Date(date.setHours(0, 0, 0, 0));
        const end = new Date(date.setHours(23, 59, 59, 999));
        const count = oldViews.filter((v: any) => {
          const viewedAt = new Date(v.viewedAt);
          return viewedAt >= start && viewedAt <= end;
        }).length;
        return { date: `${date.getMonth() + 1}/${date.getDate()}`, views: count };
      });

      return NextResponse.json({
        success: true,
        analyticsLevel: 'basic',   // ← frontend reads this to show upgrade prompt
        analytics: {
          // ✅ Allowed on basic
          totalViews,
          uniqueViewers,
          committeeGrowing: committeeGrowingFinal,
          committeeSize: committeeSizeFinal,
          committeeConfidence,
          weekOverWeek,
          reawakening,
          newViewerSignal,
          committeeSharingVelocity: sharingVelocity,
          activeDriver,
          recommendedAction,

          completionRate,
          downloads,
          shares: totalShares,
          lastViewed: tracking.lastViewed || null,
          viewsByDate,
          averageTime: '—',
          avgTimePerSession: '—',
          avgTotalTimePerViewer: '—',

          // ✅ Empty/null — frontend shows locked state for these
          pageEngagement: [],
          topViewers: [],
          recipientPageTracking: [],
          bounceAnalytics: null,
          revisitData: null,
          intentScores: [],
          realTimeViewers: [],
          liveViewerCount: 0,
          devices: {},
          locations: [],
          eSignature: { totalRecipients: 0, completedCount: 0, completionRate: 0 },
          signatureFriction: [],
          declineReasons: [],
          declinePatterns: null,
          intentData: null,
          reminderEffectiveness: [],
          deadDeal: null,
          ndaAcceptances: [],
          videoStats: [],
          viewerVideoStats: [],
          clarityByPage: {},
          dealIntentResponses: [],
          intentSummary: {},
          heatmapByPage: {},
          contentQuality: {},
          documentInfo: {
            filename: document.originalFilename,
            numPages: document.numPages,
            size: document.size,
            createdAt: document.createdAt,
          },
          sharingInfo: {
            isPublic: document.isPublic || false,
            shares: totalShares,
          },
        },
      });
    }

    // ── FULL / ADVANCED plan — compute everything ─────────────────
    // From here down is identical to your original code.


    const totalTimeFromOldViews = oldViews.reduce(
      (sum: number, v: any) => sum + (v.timeSpent || 0), 0
    );
    const totalTimeFromLogs = analyticsLogs
      .filter((l: any) => l.action === 'page_view')
      .reduce((sum: number, l: any) => sum + (l.viewTime || 0), 0);

    const sessionsWithDuration = allSessions.filter((s: any) => s.duration > 0);
    const avgTimePerSession = sessionsWithDuration.length > 0
      ? Math.round(
        sessionsWithDuration.reduce((sum: number, s: any) => sum + s.duration, 0)
        / sessionsWithDuration.length
      )
      : totalTimeFromLogs > 0
        ? Math.round(totalTimeFromLogs / Math.max(allSessions.length, 1))
        : Math.round(totalTimeFromOldViews / (oldViews.length || 1));

    const allPageTimeLogs = await db.collection('analytics_logs').find({
      documentId: id,
      action: 'page_view',
    }).toArray();

    const viewerTotalTimes = new Map<string, number>();
    allPageTimeLogs.forEach((log: any) => {
      const key = log.email || log.viewerId;
      if (!key) return;
      viewerTotalTimes.set(key, (viewerTotalTimes.get(key) || 0) + (log.viewTime || 0));
    });
    if (viewerTotalTimes.size === 0) {
      allSessions.forEach((s: any) => {
        const key = s.email || s.viewerId;
        if (!key) return;
        viewerTotalTimes.set(key, (viewerTotalTimes.get(key) || 0) + (s.duration || 0));
      });
    }

    const avgTotalTimePerViewer = viewerTotalTimes.size > 0
      ? Math.round(
        Array.from(viewerTotalTimes.values()).reduce((a, b) => a + b, 0)
        / viewerTotalTimes.size
      )
      : avgTimePerSession;

    const averageTimeSeconds = avgTimePerSession;

    const completedSessionsCount = allSessions.filter((s: any) => {
      return (s.pagesViewed?.length || 0) >= document.numPages;
    }).length;
    const lastPageLogs = await db.collection('analytics_logs').find({
      documentId: id,
      action: 'page_view',
      pageNumber: document.numPages,
    }).toArray();
    const uniqueLastPageViewers = new Set(
      lastPageLogs.map((l: any) => l.viewerId || l.email)
    ).size;
    const completedViews = Math.max(
      oldViews.filter((v: any) => v.pagesViewed >= document.numPages).length,
      completedSessionsCount,
      uniqueLastPageViewers
    );
    const completionRate = totalViews
      ? Math.round((completedViews / totalViews) * 100)
      : 0;

    const today = new Date();
    const viewsByDate = Array.from({ length: 30 }, (_, i) => {
      const date = new Date(today);
      date.setDate(today.getDate() - (29 - i));
      const start = new Date(date.setHours(0, 0, 0, 0));
      const end = new Date(date.setHours(23, 59, 59, 999));

      const oldViewsCount = oldViews.filter((v: any) => {
        const viewedAt = new Date(v.viewedAt);
        return viewedAt >= start && viewedAt <= end;
      }).length;

      const newLogsCount = analyticsLogs.filter((l: any) => {
        const logTime = new Date(l.timestamp);
        return logTime >= start && logTime <= end && l.action === 'document_viewed';
      }).length;

      // Get sessions for this day to extract country and total time
      const daySessions = allSessions.filter((s: any) => {
        const startedAt = new Date(s.startedAt);
        return startedAt >= start && startedAt <= end;
      });

      // Top country for this day
      const countryCount = new Map<string, number>();
      daySessions.forEach((s: any) => {
        const country = s.location?.country || null;
        if (country) countryCount.set(country, (countryCount.get(country) || 0) + 1);
      });
      const topCountry = countryCount.size > 0
        ? [...countryCount.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([country]) => country)
          .join(', ')
        : null;

      // Total time spent that day — use analytics_logs page_view viewTime
      // because session.duration is often 0 when session_end does not fire
      const dayPageLogs = analyticsLogs.filter((l: any) => {
        const logTime = new Date(l.timestamp);
        return logTime >= start && logTime <= end && l.action === 'page_view';
      });
      const totalTimeSeconds = dayPageLogs.reduce(
        (sum: number, l: any) => sum + (l.viewTime || 0), 0
      );

      return {
        date: `${date.getMonth() + 1}/${date.getDate()}`,
        views: Math.max(oldViewsCount, newLogsCount),
        topCountry,
        totalTimeSeconds,
      };
    });

    const pageEngagement = await Promise.all(
      Array.from({ length: document.numPages }, async (_, i) => {
        const pageNum = i + 1;
        const pageLogs = await db.collection('analytics_logs').find({
          documentId: id,
          action: 'page_view',
          pageNumber: pageNum,
        }).toArray();
        const totalTimeOnPage = pageLogs.reduce(
          (sum: number, l: any) => sum + (l.viewTime || 0), 0
        );
        const uniqueViewerSet = new Set(
          pageLogs.map((l: any) => l.email || l.viewerId).filter(Boolean)
        );
        const pageViews = uniqueViewerSet.size || pageLogs.length;
        const avgTime = pageViews > 0
          ? Math.round(totalTimeOnPage / pageViews)
          : 0;
        const percentage = totalViews
          ? Math.round((pageViews / totalViews) * 100)
          : 0;
        return { page: pageNum, views: percentage, avgTime, totalViews: pageViews, totalTime: totalTimeOnPage };
      })
    );

    const allViewerEmails: string[] = [];
    for (const share of shares) {
      allViewerEmails.push(...(share.tracking?.viewerEmails || []));
    }
    const sessionViewerIds = [...new Set(allSessions.map((s: any) => s.viewerId).filter(Boolean))];
    const viewerIdentities = await db.collection('viewer_identities')
      .find({ documentId: id }).toArray();
    const identityMap = new Map<string, string>();
    viewerIdentities.forEach((v: any) => {
      if (v.email) identityMap.set(v.viewerId, v.email);
    });
    for (const vid of sessionViewerIds) {
      const email = identityMap.get(vid);
      allViewerEmails.push(email ? email : `anon:${vid}`);
    }
    const uniqueEmailsForTracking = [...new Set(allViewerEmails)];

    // ── Per-viewer session depth progression ─────────────────────
    async function getSessionDepths(emailOrId: string): Promise<number[]> {
      const isAnon = emailOrId.startsWith('anon:');
      const email = isAnon ? null : emailOrId;
      const viewerId = isAnon ? emailOrId.replace('anon:', '') : null;

      const viewerSessions = allSessions
        .filter((s: any) => email ? s.email === email : s.viewerId === viewerId)
        .sort((a: any, b: any) =>
          new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
        );

      return viewerSessions.map((session: any) => {
        const pages = session.pagesViewed || [];
        return pages.length > 0 ? Math.max(...pages) : 0;
      }).filter((depth: number) => depth > 0);
    }

    const recipientPageTracking = await Promise.all(
      uniqueEmailsForTracking.map(async (emailOrId) => {
        const isAnon = emailOrId.startsWith('anon:');
        const viewerId = isAnon ? emailOrId.replace('anon:', '') : null;
        const email = isAnon ? null : emailOrId;
        const viewerLogs = await db.collection('analytics_logs')
          .find({
            documentId: id,
            action: 'page_view',
            ...(email ? { email } : { viewerId }),
          })
          .sort({ timestamp: 1 })
          .toArray();
        const firstLog = await db.collection('analytics_logs').findOne({
          documentId: id,
          action: 'document_viewed',
          ...(email ? { email } : { viewerId }),
        });
        const totalTime = viewerLogs.reduce((sum, l) => sum + (l.viewTime || 0), 0);
        const pageData = Array.from({ length: document.numPages }, (_, i) => {
          const pageNum = i + 1;
          const pageLogs = viewerLogs.filter((l: any) => l.pageNumber === pageNum);
          const timeOnPage = pageLogs.reduce((sum: number, l: any) => sum + (l.viewTime || 0), 0);
          const maxScroll = pageLogs.length > 0
            ? Math.max(...pageLogs.map((l: any) => l.scrollDepth || 0))
            : 0;
          const uniqueSessions = new Set(pageLogs.map((l: any) => l.sessionId)).size;
          return {
            page: pageNum,
            visited: pageLogs.length > 0,
            timeSpent: Math.min(timeOnPage, 1800),
            scrollDepth: maxScroll,
            skipped: pageLogs.length === 0,
            visits: uniqueSessions,
          };
        });
        const bounced = totalTime > 0 && totalTime < 30;
        const neverOpened = totalTime === 0 && !firstLog;
        // ── Session depth progression for this viewer ─────────────
        const sessionDepths = await getSessionDepths(emailOrId);

        const stuckOnPages = (() => {
          if (sessionDepths.length < 2) return [];
          const depthCounts = new Map<number, number>();
          sessionDepths.forEach(d => depthCounts.set(d, (depthCounts.get(d) || 0) + 1));
          return Array.from(depthCounts.entries())
            .filter(([, count]) => count >= 2)
            .map(([page]) => page);
        })();

        const progressionPattern = (() => {
          if (sessionDepths.length < 2) return 'single';
          const first = sessionDepths[0];
          const last = sessionDepths[sessionDepths.length - 1];
          const isProgressive = last > first && sessionDepths.every(
            (d, i) => i === 0 || d >= sessionDepths[i - 1]
          );
          const isFalling = last < first;
          const isStuck = stuckOnPages.length > 0 && !isProgressive;
          if (isProgressive) return 'progressive';
          if (isFalling) return 'falling';
          if (isStuck) return 'stuck';
          return 'single';
        })();

        return {
          recipientEmail: email || `Anonymous (${viewerId?.substring(0, 8)})`,
          totalTimeOnDoc: formatTime(totalTime),
          totalTimeSeconds: totalTime,
          bounced: bounced || neverOpened,
          neverOpened,
          firstOpened: firstLog?.timestamp || null,
          pageData,
          sessionDepths,
          progressionPattern,
          stuckOnPages,
        };
      })
    );

    // ── Disappearing-viewer detection — compares viewers against ──
    // each other, not just their own history. Needs the full set
    // of recipientPageTracking results, so it runs right after
    // that's computed.
    const { detectDisappearingViewer } = await import('@/lib/detectDisappearingViewer');

    const firstViewerEmail = recipientPageTracking.length > 0
      ? [...recipientPageTracking].sort(
        (a, b) => new Date(a.firstOpened || 0).getTime() - new Date(b.firstOpened || 0).getTime()
      )[0]?.recipientEmail
      : null;

    const viewerSnapshots = recipientPageTracking
      .filter(r => !r.neverOpened && !r.recipientEmail.startsWith('Anonymous'))
      .map(r => ({
        email: r.recipientEmail,
        isFirstViewer: r.recipientEmail === firstViewerEmail,
        sessionCount: r.sessionDepths?.length || 0,
        daysSinceLastActivity: r.firstOpened
          ? Math.floor((Date.now() - new Date(r.firstOpened).getTime()) / (1000 * 60 * 60 * 24))
          : 999,
        totalTimeSeconds: r.totalTimeSeconds,
      }));

    const disappearingViewer = detectDisappearingViewer(viewerSnapshots);

    const revisitData = {
      totalSessions: allSessions.length,
      uniqueVisitors: new Set(allSessions.map((s: any) => s.viewerId)).size,
      revisits: allSessions.filter((s: any) => s.isRevisit).length,
      firstTimeVisits: allSessions.filter((s: any) => !s.isRevisit).length,
      avgVisitsPerViewer: allSessions.length > 0
        ? parseFloat((allSessions.length /
          Math.max(new Set(allSessions.map((s: any) => s.viewerId)).size, 1)
        ).toFixed(1))
        : 0,
      highFrequencyViewers: (() => {
        const counts = new Map<string, { count: number; email: string | null }>();
        allSessions.forEach((s: any) => {
          const existing = counts.get(s.viewerId) || { count: 0, email: s.email };
          counts.set(s.viewerId, { count: existing.count + 1, email: s.email || existing.email });
        });
        return Array.from(counts.entries())
          .filter(([, v]) => v.count >= 3)
          .map(([viewerId, v]) => ({ viewerId, email: v.email, visitCount: v.count }))
          .sort((a, b) => b.visitCount - a.visitCount);
      })(),

      // ── NEW: revisit velocity — how tightly clustered a viewer's own return visits are ──
      revisitVelocity: (() => {
        try {
          const byViewer = new Map<string, number[]>();
          allSessions.forEach((s: any) => {
            const t = new Date(s.startedAt).getTime();
            if (isNaN(t)) return;
            if (!byViewer.has(s.viewerId)) byViewer.set(s.viewerId, []);
            byViewer.get(s.viewerId)!.push(t);
          });

          const results: { viewerId: string; email: string | null; velocity: SharingVelocityResult }[] = [];
          byViewer.forEach((times, viewerId) => {
            if (times.length < 2) return;
            const sorted = [...times].sort((a, b) => a - b);
            const email = allSessions.find((s: any) => s.viewerId === viewerId)?.email || null;
            results.push({ viewerId, email, velocity: computeSharingVelocity(sorted) });
          });
          return results;
        } catch {
          return [];
        }
      })(),
    };

    const viewerIntents = await db.collection('viewer_identities')
      .find({ documentId: id }).toArray();
    const intentScores = viewerIntents.map((v: any) => ({
      email: v.email,
      viewerId: v.viewerId,
      intentScore: v.intentScore || 0,
      intentLevel: (v.intentScore || 0) >= 30 ? 'high' : (v.intentScore || 0) >= 15 ? 'medium' : 'low',
      signals: v.intentSignals || [],
      device: v.device,
      lastSeen: v.lastSeen,
    })).sort((a: any, b: any) => b.intentScore - a.intentScore);

    const heatmapRaw = await db.collection('heatmap_events')
      .find({ documentId: id }).toArray();
    const heatmapByPage: Record<number, any> = {};
    for (let p = 1; p <= document.numPages; p++) {
      const pageEvents = heatmapRaw.filter((e: any) => e.page === p);
      const clicks = pageEvents.filter((e: any) => e.type === 'click');
      const clickClusters: { x: number; y: number; count: number }[] = [];
      clicks.forEach((click: any) => {
        const existing = clickClusters.find(
          c => Math.abs(c.x - click.x) < 5 && Math.abs(c.y - click.y) < 5
        );
        if (existing) { existing.count++; existing.x = (existing.x + click.x) / 2; existing.y = (existing.y + click.y) / 2; }
        else clickClusters.push({ x: click.x, y: click.y, count: 1 });
      });
      const scrollStops = pageEvents
        .filter((e: any) => e.type === 'scroll_stop')
        .map((e: any) => ({ y: e.y, dwellTime: e.dwellTime || 0 }))
        .sort((a: any, b: any) => b.dwellTime - a.dwellTime)
        .slice(0, 20);
      const moveEvents = pageEvents.filter((e: any) => e.type === 'move');
      const densityGrid: Record<string, { x: number; y: number; density: number }> = {};
      moveEvents.forEach((e: any) => {
        (e.points || []).forEach((pt: any) => {
          const gx = Math.floor(pt.x / 5) * 5;
          const gy = Math.floor(pt.y / 5) * 5;
          const key = `${gx}-${gy}`;
          if (!densityGrid[key]) densityGrid[key] = { x: gx, y: gy, density: 0 };
          densityGrid[key].density++;
        });
      });
      heatmapByPage[p] = {
        clicks: clickClusters.sort((a, b) => b.count - a.count).slice(0, 50),
        scrollStops,
        movementDensity: Object.values(densityGrid).sort((a, b) => b.density - a.density).slice(0, 100),
      };
    }

    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const liveViewers = await db.collection('viewer_presence')
      .find({ documentId: id, lastPing: { $gte: twoMinutesAgo } }).toArray();
    const realTimeViewers = liveViewers.map((v: any) => ({
      email: v.email, viewerId: v.viewerId, page: v.page, device: v.device, lastPing: v.lastPing,
    }));

    const totalTrackedRecipients = recipientPageTracking.length;
    const bouncedCount = recipientPageTracking.filter(r => r.bounced).length;
    const engagedRecipients = recipientPageTracking.filter(r => !r.bounced && !r.neverOpened);
    const avgEngagementTime = engagedRecipients.length > 0
      ? formatTime(Math.round(
        engagedRecipients.reduce((sum, r) => sum + r.totalTimeSeconds, 0) / engagedRecipients.length
      ))
      : '0m 0s';
    const bounceAnalytics = {
      totalRecipients: totalTrackedRecipients,
      bounced: bouncedCount,
      engaged: engagedRecipients.length,
      bounceRate: totalTrackedRecipients > 0
        ? Math.round((bouncedCount / totalTrackedRecipients) * 100) : 0,
      avgEngagementTime,
    };

    const viewerEmailMap = new Map<string, { email: string; views: number; lastViewed: Date; totalTime: number; shares: string[] }>();
    for (const share of shares) {
      const viewerEmails = share.tracking?.viewerEmails || [];
      for (const email of viewerEmails) {
        if (!email) continue;
        const emailPageLogs = await db.collection('analytics_logs')
          .find({ documentId: id, email, action: 'page_view' }).sort({ timestamp: -1 }).toArray();
        const emailViewedLogs = await db.collection('analytics_logs')
          .find({ documentId: id, email, action: 'document_viewed' }).sort({ timestamp: -1 }).toArray();
        const viewCount = emailViewedLogs.length || 1;
        const lastView = emailViewedLogs[0]?.timestamp || share.tracking?.lastViewedAt || new Date();
        const timeSpent = emailPageLogs.reduce((sum: number, e: any) => sum + (e.viewTime || 0), 0);
        if (viewerEmailMap.has(email)) {
          const existing = viewerEmailMap.get(email)!;
          existing.views += viewCount;
          existing.lastViewed = new Date(Math.max(existing.lastViewed.getTime(), new Date(lastView).getTime()));
          existing.totalTime += timeSpent;
          if (!existing.shares.includes(share.shareToken)) existing.shares.push(share.shareToken);
        } else {
          viewerEmailMap.set(email, { email, views: viewCount, lastViewed: new Date(lastView), totalTime: timeSpent, shares: [share.shareToken] });
        }
      }
      if (viewerEmails.length === 0) {
        const uniqueIds = share.tracking?.uniqueViewers || [];
        for (const viewerId of uniqueIds) {
          const fingerprintData = anonFingerprintMap.get(viewerId);
          const sessionLabel = fingerprintData && fingerprintData.sessionCount > 1
            ? `${fingerprintData.sessionCount} sessions`
            : '1 session';
          const anonKey = `Anonymous (${viewerId.substring(0, 8)}) · ${sessionLabel}`;
          const timeSpent = share.tracking?.timeSpentByViewer?.[viewerId] || 0;
          if (!viewerEmailMap.has(anonKey)) {
            viewerEmailMap.set(anonKey, { email: anonKey, views: 1, lastViewed: share.tracking?.lastViewedAt || new Date(), totalTime: timeSpent, shares: [share.shareToken] });
          }
        }
      }
    }
    const topViewers = Array.from(viewerEmailMap.values())
      .sort((a, b) => b.views - a.views).slice(0, 10)
      .map(v => ({ email: v.email, views: v.views, lastViewed: formatTimeAgo(v.lastViewed), time: formatTime(v.totalTime), shares: v.shares.length }));

    const deviceCounts = { desktop: 0, mobile: 0, tablet: 0 };
    type DeviceType = 'desktop' | 'mobile' | 'tablet';
    oldViews.forEach((v: any) => {
      if (v.device && deviceCounts[v.device as DeviceType] !== undefined) deviceCounts[v.device as DeviceType]++;
    });
    const devices = Object.fromEntries(
      Object.entries(deviceCounts).map(([k, v]) => [k, totalViews ? Math.round((v / totalViews) * 100) : 0])
    );

    // FIX: previously used a Set for cities, which only preserved city
    // NAMES with no counts, then sliced to the first 3 by insertion order
    // (not by traffic). Now each city's view count is tracked with a Map,
    // so topCities is genuinely ranked by views and not silently capped
    // to whichever 3 cities happened to be seen first.
    // Field names (country, topCities) kept identical on purpose — the
    // frontend reads locations[].country and locations[].topCities as an
    // array of strings, so no frontend changes are needed for this fix.
    const locationMap = new Map<string, { count: number; countryCode?: string; cityCounts: Map<string, number> }>();
    allSessions.forEach((s: any) => {
      const country = s.location?.country || 'Unknown';
      const existing = locationMap.get(country) || { count: 0, countryCode: s.location?.countryCode, cityCounts: new Map() };
      existing.count++;
      if (s.location?.city) {
        existing.cityCounts.set(s.location.city, (existing.cityCounts.get(s.location.city) || 0) + 1);
      }
      locationMap.set(country, existing);
    });
    if (locationMap.size === 0) {
      oldViews.forEach((v: any) => {
        const country = v.country || 'Unknown';
        const existing = locationMap.get(country) || { count: 0, cityCounts: new Map() };
        existing.count++;
        if (v.city) {
          existing.cityCounts.set(v.city, (existing.cityCounts.get(v.city) || 0) + 1);
        }
        locationMap.set(country, existing);
      });
    }
    const locations = Array.from(locationMap.entries())
      .map(([country, data]) => ({
        country, countryCode: data.countryCode,
        views: data.count,
        percentage: totalViews ? Math.round((data.count / totalViews) * 100) : 0,
        // topCities: still an array of city name strings, same as before —
        // now genuinely the top cities BY VIEW COUNT, not just first-seen.
        topCities: Array.from(data.cityCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([city]) => city)
          .slice(0, 3),
      }))
      .sort((a, b) => b.views - a.views).slice(0, 8);

    const signatureRequests = await db.collection('signature_requests')
      .find({ documentId: id }).toArray();
          // ── Never-opened flag — a named recipient who was sent this but hasn't opened it ──
    // Scoped to signature requests, since that's where we have a known recipient
    // identity before any open happens (anonymous share links have no identity to flag).
    let neverOpenedAlert: {
      email: string;
      daysSinceSent: number;
      narrative: string;
    }[] = [];

    try {
      const NEVER_OPENED_THRESHOLD_DAYS = 5;
      neverOpenedAlert = signatureRequests
        .filter((sr: any) => !sr.firstViewedAt && sr.createdAt)
        .map((sr: any) => {
          const daysSinceSent = Math.floor((Date.now() - new Date(sr.createdAt).getTime()) / (1000 * 60 * 60 * 24));
          return { email: sr.recipientEmail, daysSinceSent, sr };
        })
        .filter((r: any) => r.daysSinceSent >= NEVER_OPENED_THRESHOLD_DAYS)
        .map((r: any) => ({
          email: r.email,
          daysSinceSent: r.daysSinceSent,
          narrative: `${r.email} has not opened this document, sent ${r.daysSinceSent} days ago.`,
        }));
    } catch {
      neverOpenedAlert = [];
    }
    const totalRecipients = signatureRequests.length;
    const completedRecipients = signatureRequests.filter(sr => sr.status === 'completed');
    const completedCount = completedRecipients.length;
    const signingTimings = completedRecipients.filter(sr => sr.timeSpentSeconds != null).map(sr => sr.timeSpentSeconds);
    const averageSigningTimeSeconds = signingTimings.length > 0
      ? Math.floor(signingTimings.reduce((a: number, b: number) => a + b, 0) / signingTimings.length)
      : null;
    const openedCount = signatureRequests.filter(sr => sr.firstViewedAt).length;
    const scrolledToSig = signatureRequests.filter(sr => sr.scrolledToSignature).length;
    const startedSigning = signatureRequests.filter(sr => sr.status === 'completed' || sr.status === 'started').length;
    const signatureFriction = [
      { step: 'Document Opened', users: openedCount, avgTime: '0s', dropOff: 0 },
      {
        step: 'Scrolled to Signature', users: scrolledToSig,
        avgTime: formatTime(signatureRequests.filter(sr => sr.scrolledToSignatureAt && sr.firstViewedAt).reduce((sum: number, sr: any) => sum + Math.floor((new Date(sr.scrolledToSignatureAt).getTime() - new Date(sr.firstViewedAt).getTime()) / 1000), 0) / (signatureRequests.filter(sr => sr.scrolledToSignatureAt).length || 1)),
        dropOff: openedCount > 0 ? Math.round(((openedCount - scrolledToSig) / openedCount) * 100) : 0,
      },
      { step: 'Started Signing', users: startedSigning, avgTime: '0s', dropOff: scrolledToSig > 0 ? Math.round(((scrolledToSig - startedSigning) / scrolledToSig) * 100) : 0 },
      { step: 'Completed Signing', users: completedCount, avgTime: averageSigningTimeSeconds ? formatTime(averageSigningTimeSeconds) : '0s', dropOff: startedSigning > 0 ? Math.round(((startedSigning - completedCount) / startedSigning) * 100) : 0 },
    ];
    const eSignatureAnalytics = {
      totalRecipients, completedCount,
      completionRate: totalRecipients > 0 ? Math.floor((completedCount / totalRecipients) * 100) : 0,
      averageTimeSeconds: averageSigningTimeSeconds,
      averageTimeFormatted: averageSigningTimeSeconds ? formatTime(averageSigningTimeSeconds) : 'N/A',
      recipientTimings: completedRecipients.filter(sr => sr.timeSpentSeconds != null).map(sr => ({
        recipient: sr.recipient?.name || sr.recipientEmail, email: sr.recipientEmail,
        timeSpent: sr.timeSpentSeconds, timeSpentFormatted: formatTime(sr.timeSpentSeconds), completedAt: sr.signedAt,
      })),
      fastestTime: signingTimings.length > 0 ? Math.min(...signingTimings) : null,
      slowestTime: signingTimings.length > 0 ? Math.max(...signingTimings) : null,
      signatureFriction,
    };

    const declinedRequests = signatureRequests.filter(sr => sr.status === 'declined');
    const declineReasonMap = new Map<string, number>();
    declinedRequests.forEach(sr => {
      const reason = sr.declineReason || 'No reason given';
      declineReasonMap.set(reason, (declineReasonMap.get(reason) || 0) + 1);
    });
    const totalDeclines = declinedRequests.length;
    const declineReasons = Array.from(declineReasonMap.entries())
      .map(([reason, count]) => ({ reason, count, percentage: totalDeclines > 0 ? Math.round((count / totalDeclines) * 100) : 0 }))
      .sort((a, b) => b.count - a.count);
    const declinePatterns = {
      avgTimeBeforeDecline: formatTime(declinedRequests.length > 0
        ? Math.round(declinedRequests.filter(sr => sr.declinedAt && sr.firstViewedAt).reduce((sum: number, sr: any) => sum + Math.floor((new Date(sr.declinedAt).getTime() - new Date(sr.firstViewedAt).getTime()) / 1000), 0) / (declinedRequests.filter(sr => sr.declinedAt && sr.firstViewedAt).length || 1))
        : 0),
      instantDeclines: declinedRequests.filter(sr => { if (!sr.declinedAt || !sr.firstViewedAt) return false; return (new Date(sr.declinedAt).getTime() - new Date(sr.firstViewedAt).getTime()) / 1000 < 30; }).length,
      deepReviewDeclines: declinedRequests.filter(sr => { if (!sr.declinedAt || !sr.firstViewedAt) return false; return (new Date(sr.declinedAt).getTime() - new Date(sr.firstViewedAt).getTime()) / 1000 > 300; }).length,
      recipients: declinedRequests.map(sr => ({
        email: sr.recipientEmail, name: sr.recipient?.name || sr.recipientEmail,
        reason: sr.declineReason || 'No reason given', declinedAt: sr.declinedAt,
        timeBeforeDecline: sr.declinedAt && sr.firstViewedAt ? formatTime(Math.floor((new Date(sr.declinedAt).getTime() - new Date(sr.firstViewedAt).getTime()) / 1000)) : 'N/A',
        pageDeclinedOn: sr.pageDeclinedOn || null,
      })),
    };

    const multipleViewers = recipientPageTracking.filter(r => r.pageData.reduce((sum, p) => sum + p.visits, 0) > 3).length;
    const longTimeViewers = recipientPageTracking.filter(r => r.totalTimeSeconds > 300).length;
    const returnVisitors = Array.from(viewerEmailMap.values()).filter(v => v.views > 1).length;
    const completedPageViewers = recipientPageTracking.filter(r => r.pageData.every(p => p.visited)).length;
    const intentSignals: { signal: string; count: number }[] = [];
    if (multipleViewers > 0) intentSignals.push({ signal: 'Multiple page views', count: multipleViewers });
    if (longTimeViewers > 0) intentSignals.push({ signal: 'Long time spent (5+ min)', count: longTimeViewers });
    if (returnVisitors > 0) intentSignals.push({ signal: 'Returned multiple times', count: returnVisitors });
    if (completedPageViewers > 0) intentSignals.push({ signal: 'Scrolled to end', count: completedPageViewers });
    const highIntentCount = recipientPageTracking.filter(r => r.totalTimeSeconds > 300 && !r.bounced).length;
    const lowIntentCount = recipientPageTracking.filter(r => r.bounced || r.neverOpened).length;
    const intentData = {
      highIntent: highIntentCount,
      mediumIntent: Math.max(0, totalTrackedRecipients - highIntentCount - lowIntentCount),
      lowIntent: lowIntentCount,
      signals: intentSignals,
    };

    const reminderLogs = await db.collection('reminder_logs').find({ documentId: id }).toArray();
    const reminderGroups = new Map<number, { total: number; signed: number; times: number[] }>();
    for (const req of signatureRequests) {
      const remindersForReq = reminderLogs.filter(r => r.signatureRequestId?.toString() === req._id?.toString()).length;
      const bucket = Math.min(remindersForReq, 3);
      const existing = reminderGroups.get(bucket) || { total: 0, signed: 0, times: [] };
      existing.total++;
      if (req.status === 'completed') { existing.signed++; if (req.timeSpentSeconds) existing.times.push(req.timeSpentSeconds); }
      reminderGroups.set(bucket, existing);
    }
    const reminderEffectiveness = ['No Reminder', '1 Reminder', '2 Reminders', '3+ Reminders'].map((label, i) => {
      const group = reminderGroups.get(i) || { total: 0, signed: 0, times: [] };
      const avgTimeSeconds = group.times.length > 0 ? Math.round(group.times.reduce((a, b) => a + b, 0) / group.times.length) : 0;
      return { reminderType: label, signRate: group.total > 0 ? Math.round((group.signed / group.total) * 100) : 0, avgTime: avgTimeSeconds > 0 ? formatTime(avgTimeSeconds) : 'N/A', total: group.total, signed: group.signed };
    });

    let deadDealScore = 0;
    const deadDealSignals: { signal: string; weight: number; type: string }[] = [];
    if (declinedRequests.length > 0) { deadDealScore += 30; deadDealSignals.push({ signal: `Declined by ${declinedRequests.length} recipient(s)`, weight: 30, type: 'CRITICAL' }); }
    const lastActivity = tracking.lastViewed ? new Date(tracking.lastViewed) : oldViews[0]?.viewedAt ? new Date(oldViews[0].viewedAt) : null;
    if (lastActivity) {
      const daysSinceActivity = (Date.now() - lastActivity.getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceActivity > 14 && declinedRequests.length > 0) { deadDealScore += 25; deadDealSignals.push({ signal: `No activity for ${Math.floor(daysSinceActivity)} days after decline`, weight: 25, type: 'CRITICAL' }); }
      else if (daysSinceActivity > 30) { deadDealScore += 20; deadDealSignals.push({ signal: `No activity for ${Math.floor(daysSinceActivity)} days`, weight: 20, type: 'HIGH' }); }
    }
    if (bounceAnalytics.bounceRate > 60) { deadDealScore += 20; deadDealSignals.push({ signal: `High bounce rate: ${bounceAnalytics.bounceRate}%`, weight: 20, type: 'HIGH' }); }
    if (declinePatterns.deepReviewDeclines > 0) { deadDealScore += 15; deadDealSignals.push({ signal: `${declinePatterns.deepReviewDeclines} recipient(s) declined after 5+ min review`, weight: 15, type: 'HIGH' }); }
    const zeroEngagementPages = pageEngagement.filter(p => p.totalViews === 0 && p.page > 1).length;
    if (zeroEngagementPages > 0) { deadDealScore += 10; deadDealSignals.push({ signal: `${zeroEngagementPages} page(s) never viewed`, weight: 10, type: 'MEDIUM' }); }
    deadDealScore = Math.min(100, deadDealScore);
    const deadDealVerdict = deadDealScore >= 80 ? 'DEAD' : deadDealScore >= 60 ? 'AT_RISK' : deadDealScore >= 30 ? 'WATCH' : 'HEALTHY';
    const deadDeal = {
      score: deadDealScore, verdict: deadDealVerdict,
      confidence: Math.min(95, 50 + deadDealScore / 2),
      signals: deadDealSignals,
      recoveryProbability: Math.max(0, 100 - deadDealScore),
      recommendations: buildDeadDealRecommendations(deadDealVerdict, declineReasons, daysSinceLastActivity(lastActivity)),
    };

    const videoLogs = await db.collection('analytics_logs').find({
      documentId: id, action: { $in: ['video_watched', 'video_progress', 'video_replayed'] }
    }).toArray();
    const videoStatsMap: Record<string, any> = {};
    videoLogs.forEach((log: any) => {
      const key = `page-${log.pageNumber}`;
      if (!videoStatsMap[key]) videoStatsMap[key] = { page: log.pageNumber, totalWatches: 0, replays: 0, completions: [], viewers: new Set() };
      if (log.action === 'video_watched') videoStatsMap[key].totalWatches++;
      if (log.action === 'video_replayed') videoStatsMap[key].replays++;
      if (log.action === 'video_progress' && log.watchPercent) videoStatsMap[key].completions.push(log.watchPercent);
      if (log.email) videoStatsMap[key].viewers.add(log.email);
    });
    const videoStats = Object.values(videoStatsMap).map((v: any) => ({
      page: v.page, totalWatches: v.totalWatches, replays: v.replays, uniqueViewers: v.viewers.size,
      avgCompletion: v.completions.length > 0 ? Math.round(v.completions.reduce((a: number, b: number) => a + b, 0) / v.completions.length) : 0,
      replayRate: v.totalWatches > 0 ? Math.round((v.replays / v.totalWatches) * 100) : 0,
    })).sort((a: any, b: any) => a.page - b.page);

    const viewerVideoMap: Record<string, any> = {};
    videoLogs.forEach((log: any) => {
      const email = log.email;
      if (!email) return;
      if (!viewerVideoMap[email]) viewerVideoMap[email] = { email, pages: {} };
      const page = log.pageNumber;
      if (!viewerVideoMap[email].pages[page]) viewerVideoMap[email].pages[page] = { page, watchCount: 0, replays: 0, maxCompletion: 0, replayedAt: [], lastWatchedAt: null };
      const p = viewerVideoMap[email].pages[page];
      if (log.action === 'video_watched') { p.watchCount++; p.lastWatchedAt = log.timestamp || null; }
      if (log.action === 'video_replayed') { p.replays++; if (log.replayedAt) p.replayedAt.push(log.replayedAt); }
      if (log.action === 'video_progress' && log.watchPercent) p.maxCompletion = Math.max(p.maxCompletion, log.watchPercent);
    });
    const viewerVideoStats = Object.values(viewerVideoMap).map((viewer: any) => ({
      email: viewer.email,
      pages: Object.values(viewer.pages).map((p: any) => ({
        page: p.page, watchCount: p.watchCount, replays: p.replays, maxCompletion: p.maxCompletion,
        replayedAt: p.replayedAt, lastWatchedAt: p.lastWatchedAt,
        signal: p.replays >= 3 ? 'needs_clarification' : p.maxCompletion >= 75 ? 'understood' : p.watchCount > 0 ? 'partial' : 'not_watched',
      })).sort((a: any, b: any) => a.page - b.page),
      overallSignal: (() => {
        const pages = Object.values(viewer.pages) as any[];
        if (pages.length === 0) return 'not_watched';
        const totalReplays = pages.reduce((sum, p) => sum + p.replays, 0);
        const avgCompletion = pages.reduce((sum, p) => sum + p.maxCompletion, 0) / pages.length;
        if (totalReplays >= 3) return 'needs_clarification';
        if (avgCompletion >= 75) return 'understood';
        if (pages.some(p => p.watchCount > 0)) return 'partial';
        return 'not_watched';
      })(),
    }));

    const reactionLogs = await db.collection('document_reactions').find({ documentId: id }).toArray();
    const clarityByPage: Record<number, { clear: number; confused: number }> = {};
    reactionLogs.filter((r: any) => r.type === 'page_clarity' || !r.type).forEach((r: any) => {
      if (!clarityByPage[r.page]) clarityByPage[r.page] = { clear: 0, confused: 0 };
      if (r.reaction === 'clear') clarityByPage[r.page].clear++;
      if (r.reaction === 'confused') clarityByPage[r.page].confused++;
    });
    const dealIntentResponses = reactionLogs.filter((r: any) => r.type === 'deal_intent').map((r: any) => ({
      email: r.email || null, response: r.reaction, sessionId: r.sessionId, createdAt: r.createdAt,
    }));
    const intentSummary: Record<string, number> = {};
    dealIntentResponses.forEach((r: any) => { intentSummary[r.response] = (intentSummary[r.response] || 0) + 1; });

    // ── NDA acceptances — advanced plan only ─────────────────────
    // Business plan gets full NDA certificate downloads.
    // Full plan sees acceptance records but no download button.
    const ndaAcceptances = analyticsLevel === 'advanced'
      ? await db.collection('nda_acceptances').find({ documentId: id }).sort({ timestamp: -1 }).toArray()
      : []


    return NextResponse.json({
      success: true,
      analyticsLevel,
      analytics: {
        totalViews, uniqueViewers,
        averageTime: formatTime(averageTimeSeconds),
        avgTimePerSession: formatTime(avgTimePerSession),
        avgTotalTimePerViewer: formatTime(avgTotalTimePerViewer),
        totalTimeAllSessions: formatTime(allSessions.reduce((sum: number, s: any) => sum + (s.duration || 0), 0)),
        completionRate, downloads, shares: totalShares,
        lastViewed: tracking.lastViewed || null,
        viewsByDate, pageEngagement, topViewers, recipientPageTracking,
        bounceAnalytics, revisitData, intentScores, realTimeViewers,
        liveViewerCount: realTimeViewers.length, devices, locations,
        eSignature: eSignatureAnalytics, signatureFriction,
        neverOpenedAlert,
        declineReasons, declinePatterns, intentData, reminderEffectiveness,
        deadDeal,

        dealInsight: await (async () => {
          // Build per-viewer, per-session re-read signals
          // A "re-read" = same viewer visited same page across 2+ distinct sessions
          const allViewerInsights: any[] = [];

          for (const recipient of recipientPageTracking) {
            if (recipient.neverOpened) continue;
            const isAnon = recipient.recipientEmail.startsWith('Anonymous');
            const emailKey = isAnon ? null : recipient.recipientEmail;
            const viewerIdKey = isAnon
              ? recipient.recipientEmail.match(/Anonymous \(([^)]+)\)/)?.[1] || null
              : null;

            // Count page visits per page across ALL sessions for this viewer
            const viewerPageLogs = await db.collection('analytics_logs').find({
              documentId: id,
              action: 'page_view',
              ...(emailKey ? { email: emailKey } : { viewerId: viewerIdKey }),
            }).toArray();

            // Group by page, count distinct sessions
            const pageSessionMap = new Map<number, Set<string>>();
            viewerPageLogs.forEach((log: any) => {
              const p = log.pageNumber;
              if (!pageSessionMap.has(p)) pageSessionMap.set(p, new Set());
              if (log.sessionId) pageSessionMap.get(p)!.add(log.sessionId);
            });

            const reReadPages: { page: number; count: number }[] = [];
            pageSessionMap.forEach((sessions, pageNum) => {
              if (sessions.size >= 2) {
                reReadPages.push({ page: pageNum, count: sessions.size });
              }
            });
            reReadPages.sort((a, b) => b.count - a.count);

            // Video replays for this viewer
            const viewerVideoLogs = await db.collection('analytics_logs').find({
              documentId: id,
              action: 'video_replayed',
              ...(emailKey ? { email: emailKey } : {}),
            }).toArray();

            const videoPageMap = new Map<number, number>();
            viewerVideoLogs.forEach((log: any) => {
              videoPageMap.set(log.pageNumber, (videoPageMap.get(log.pageNumber) || 0) + 1);
            });
            const videoReplays = Array.from(videoPageMap.entries())
              .filter(([, count]) => count >= 1)
              .map(([page, count]) => ({ page, count }))
              .sort((a, b) => b.count - a.count)
              .slice(0, 3);

            if (reReadPages.length === 0 && videoReplays.length === 0) continue;

            // Build narrative for this specific viewer
            // Build narrative using the shared single-source-of-truth function
            // so dashboard, email, Slack, HubSpot, and Teams all describe
            // the same viewer the same way. Pure function — cannot throw.
            const { buildViewerNarrative } = await import('@/lib/buildViewerNarrative');
            const narrative = buildViewerNarrative({
              viewerLabel: recipient.recipientEmail,
              totalPages: document.numPages || 1,
              reReadPages,
              videoReplays,
            });

            allViewerInsights.push({
              viewerEmail: recipient.recipientEmail,
              narrative,
              reReadPages: reReadPages,
              videoReplays,
              backNavigations: [],
              engagementDropping: false,
              neverForwarded: false,
              totalTimeSeconds: recipient.totalTimeSeconds,
            });
          }

          if (allViewerInsights.length === 0) return null;

          // Sort by most engaged viewer first
          // Sort by most engaged viewer first
          allViewerInsights.sort((a, b) => b.totalTimeSeconds - a.totalTimeSeconds);

          const topInsight = allViewerInsights[0];

          // ── Fire deal intelligence to HubSpot silently ────────────────
          if (topInsight) {
            const { syncDealIntelligenceToHubSpot, isHubSpotConnected } = await import('@/lib/integrations/hubspotSync');
            const hubspotConnected = await isHubSpotConnected(document.userId).catch(() => false);

            if (hubspotConnected && topInsight.viewerEmail && !topInsight.viewerEmail.startsWith('Anonymous')) {
              const reReadCount = topInsight.reReadPages?.reduce(
                (sum: number, p: any) => sum + (p.count || 0), 0
              ) || 0;

              const lastSignal = topInsight.reReadPages?.length > 0
                ? `Page ${topInsight.reReadPages[0].page} re-read ${topInsight.reReadPages[0].count} times`
                : topInsight.videoReplays?.length > 0
                  ? `Video on page ${topInsight.videoReplays[0].page} replayed`
                  : 'Engaged viewer detected';

              const momentumScore = Math.min(100,
                (reReadCount * 15) +
                (topInsight.videoReplays?.length > 0 ? 20 : 0) +
                (topInsight.totalTimeSeconds > 300 ? 30 : topInsight.totalTimeSeconds > 120 ? 15 : 5)
              );

              const engagementState = momentumScore >= 65 ? 'accelerating'
                : momentumScore >= 35 ? 'holding'
                  : momentumScore >= 15 ? 'fading'
                    : 'stalled';

              syncDealIntelligenceToHubSpot({
                userId: document.userId,
                viewerEmail: topInsight.viewerEmail,
                documentName: document.originalFilename || 'Document',
                documentId: document._id.toString(),
                momentumScore,
                engagementState,
                lastSignal,
                recommendedAction: topInsight.narrative || 'Follow up based on engagement signals.',
                internalSharing: false,
                daysSinceLastActivity: 0,
                reReadCount,
                isSpace: false,
              }).catch(() => { });
            }
          }

          // Return ALL viewer insights so frontend can show each one
          return {
            viewers: allViewerInsights,

            // Keep top-level fields for backward compat with single-viewer display
            ...topInsight,
          };
        })(),
        ndaAcceptances, videoStats, viewerVideoStats,
        clarityByPage, dealIntentResponses, intentSummary, heatmapByPage,
        contentQuality: {
          healthScore: analyticsData.healthScore || 0,
          readabilityScore: analyticsData.readabilityScore || 0,
          sentimentScore: analyticsData.sentimentScore || 0,
          grammarErrors: analyticsData.errorCounts?.grammar || 0,
          spellingErrors: analyticsData.errorCounts?.spelling || 0,
          clarityErrors: analyticsData.errorCounts?.clarity || 0,
          topKeywords: analyticsData.keywords?.slice(0, 10) || [],
          entities: analyticsData.entities?.slice(0, 10) || [],
          language: analyticsData.language || 'en',
          formalityLevel: analyticsData.formalityLevel || 'neutral',
        },
        documentInfo: {
          filename: document.originalFilename,
          format: document.originalFormat,
          numPages: document.numPages,
          wordCount: document.wordCount,
          size: document.size,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
          ownerEmail: ownerProfile?.email || null,
          ownerName: ownerProfile?.full_name || ownerProfile?.first_name || null,
          dealOutcome: document.dealOutcome ?? null, // ← 'won' | 'lost' | null
          dealOutcomeSetAt: document.dealOutcomeSetAt ?? null,
        },
        anonymousFingerprints: Array.from(anonFingerprintMap.values()).map(f => ({
          viewerId: f.viewerId,
          label: `Anonymous viewer (${f.viewerId.substring(0, 8)})`,
          sessionCount: f.sessionCount,
          pagesViewed: f.pagesViewed.size,
          totalTime: formatTime(f.totalTime),
          totalTimeSeconds: f.totalTime,
          firstSeen: f.firstSeen,
          lastSeen: f.lastSeen,
        })).sort((a, b) => b.sessionCount - a.sessionCount),

        shareLinks: shares.map((s: any) => ({
          shareToken: s.shareToken,
          requiresEmail: s.settings?.requireEmail ?? true,
          hasAnonymousViewers: !s.settings?.requireEmail &&
            (s.tracking?.uniqueViewers || []).some((vid: string) =>
              anonFingerprintMap.has(vid)
            ),
        })),

        committeeGrowing: committeeGrowingFinal,
        committeeSize: committeeSizeFinal,
        committeeConfidence,
        prospectDomain,
        recommendedAction,
        committeeSharingVelocity: sharingVelocity,
        weekOverWeek,
        reawakening,
        newViewerSignal,
        activeDriver,
        secondaryViewerEngagement,
        hasHighQualitySecondaryViewer,
        disappearingViewer,
        sharingInfo: {
          isPublic: document.isPublic || false,
          sharedWith: document.sharedWith?.length || 0,
          shareLinks: document.shareLinks?.length || 0,
        },
      },
    });

  } catch (error) {
    console.error('Analytics error:', error);
    return NextResponse.json({ error: 'Failed to get analytics' }, { status: 500 });
  }
}

// ── POST  ─────────────────────────
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const db = await dbPromise;
    const body = await request.json();
    const { action, pageNumber, viewTime = 0, visitorId, signatureId, email, scrollDepth } = body;

    // E-signature tracking
    if (action === 'first_view' || action === 'completed' || action === 'scrolled_to_signature') {
      const signatureRequest = await db.collection('signature_requests').findOne({
        uniqueId: signatureId,
      });
      if (!signatureRequest) {
        return NextResponse.json({ success: false, message: 'Signature request not found' }, { status: 404 });
      }

      if (action === 'first_view' && !signatureRequest.firstViewedAt) {
        await db.collection('signature_requests').updateOne(
          { uniqueId: signatureId },
          { $set: { firstViewedAt: new Date() } }
        );
      } else if (action === 'scrolled_to_signature' && !signatureRequest.scrolledToSignature) {
        // NEW: track when they scroll to the signature field
        await db.collection('signature_requests').updateOne(
          { uniqueId: signatureId },
          { $set: { scrolledToSignature: true, scrolledToSignatureAt: new Date() } }
        );
      } else if (action === 'completed') {
        const firstViewed = signatureRequest.firstViewedAt;
        const completedAt = new Date();
        const timeSpentSeconds = firstViewed
          ? Math.floor((completedAt.getTime() - new Date(firstViewed).getTime()) / 1000)
          : null;
        await db.collection('signature_requests').updateOne(
          { uniqueId: signatureId },
          { $set: { completedAt, timeSpentSeconds, status: 'completed' } }
        );
      }
      return NextResponse.json({ success: true });
    }

    if (!ObjectId.isValid(id))
      return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 });

    const document = await db.collection('documents').findOne({ _id: new ObjectId(id) });
    if (!document)
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });

    const tracking = document.tracking || {
      views: 0,
      uniqueVisitors: [],
      downloads: 0,
      shares: 0,
      averageViewTime: 0,
      lastViewed: null,
      viewsByPage: {},
    };

    switch (action) {
      case 'view':
        tracking.views += 1;
        if (visitorId && !tracking.uniqueVisitors.includes(visitorId)) {
          tracking.uniqueVisitors.push(visitorId);
        }
        tracking.lastViewed = new Date();
        tracking.averageViewTime =
          ((tracking.averageViewTime * (tracking.views - 1)) + viewTime) / tracking.views;
        break;
      case 'download':
        tracking.downloads += 1;
        break;
      case 'share':
        tracking.shares += 1;
        break;
      case 'page_view':
        if (pageNumber !== undefined) {
          tracking.viewsByPage[pageNumber] = (tracking.viewsByPage[pageNumber] || 0) + 1;
        }
        tracking.lastViewed = new Date();
        if (tracking.views > 0) {
          tracking.averageViewTime =
            ((tracking.averageViewTime * (tracking.views - 1)) + viewTime) / tracking.views;
        }
        break;
    }

    await db.collection('documents').updateOne(
      { _id: new ObjectId(id) },
      { $set: { tracking } }
    );


    // Detailed log — now includes email and scrollDepth
    if (['view', 'page_view'].includes(action)) {
      await db.collection('analytics_logs').insertOne({
        documentId: id,
        action,
        pageNumber,
        viewTime,
        visitorId,
        email: email || null,
        scrollDepth: scrollDepth || 0,
        timestamp: new Date(),
        userAgent: request.headers.get('user-agent'),
        ip: request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip'),
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Analytics POST error:', error);
    return NextResponse.json({ error: 'Failed to track interaction' }, { status: 500 });
  }
}

// ── Helpers ──────────────────────────────────────────────────────
function formatTime(seconds: number): string {
  if (!seconds || seconds < 0) return '0m 0s';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s`;
}

function formatTimeAgo(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
  return date.toLocaleDateString();
}

function daysSinceLastActivity(lastActivity: Date | null): number {
  if (!lastActivity) return 0;
  return Math.floor((Date.now() - lastActivity.getTime()) / (1000 * 60 * 60 * 24));
}

function buildDeadDealRecommendations(
  verdict: string,
  declineReasons: { reason: string; count: number }[],
  daysSince: number
): { action: string; priority: string; reason: string }[] {
  const recs: { action: string; priority: string; reason: string }[] = [];
  const topReason = declineReasons[0]?.reason || null;

  if (verdict === 'DEAD') {
    recs.push({ action: 'Archive this deal', priority: 'HIGH', reason: 'Multiple critical signals detected' });
    if (topReason) {
      recs.push({
        action: `Re-engage addressing: "${topReason}"`,
        priority: 'MEDIUM',
        reason: 'Top decline reason — needs direct response',
      });
    }
    recs.push({ action: 'Mark as Lost in CRM', priority: 'HIGH', reason: 'Keep pipeline data clean' });
  } else if (verdict === 'AT_RISK') {
    recs.push({ action: 'Send personalised follow-up within 24h', priority: 'HIGH', reason: 'Window closing fast' });
    if (daysSince > 7) {
      recs.push({ action: 'Escalate to senior contact', priority: 'MEDIUM', reason: `${daysSince} days of silence` });
    }
  } else if (verdict === 'WATCH') {
    recs.push({ action: 'Schedule gentle check-in', priority: 'MEDIUM', reason: 'Early warning signs present' });
  }

  return recs;
}