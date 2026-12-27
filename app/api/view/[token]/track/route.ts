//app/api/view/[token]/track/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { dbPromise } from '@/app/api/lib/mongodb';
import { notifyDocumentView } from '@/lib/notifications';
import { checkAndSendDailyDigests } from '@/lib/dailyDigest';
import {
  detectSignals,
  shouldFireBehavioral,
  buildNarrative,
  fireToAllChannels,
  checkSilentDeals,
} from '@/lib/checkSilentDeals';
import {
  sendDocumentOpenedEmail,
  sendDocumentCompletedEmail,
  sendDocumentRevisitedEmail,
  hasNotificationBeenSent,
  markNotificationSent,
  sendDealInsightEmail,
} from '@/lib/documentNotifications';
import {
  notifyDocumentViewed,
  notifyDocumentCompleted,
  notifySessionSummary,
  sendSlackNotification,
  notifyDealInsight,
  isSlackConnected,
} from '@/lib/integrations/slack';
import {
  syncDocumentOpenedToHubSpot,
  syncDocumentCompletedToHubSpot,
  syncEngagementSummaryToHubSpot,
  syncDealInsightToHubSpot,
  isHubSpotConnected,
} from '@/lib/integrations/hubspotSync';
import { sendTeamsNotification } from '@/app/api/integrations/teams/notify/route';
import { getVerifiedEmail } from '@/lib/viewerVerification';

// ── Helper: get owner email from userId ──────────────────────────
async function getOwnerEmail(userId: string, db: any) {
  const profile = await db.collection('profiles').findOne({ user_id: userId });
  return {
    email: profile?.email || null,
    name: profile?.full_name || profile?.first_name || null,
  };
}

// ── IP Geolocation ───────────────────────────────────────────────
async function getLocationFromIP(ip: string) {
  if (!ip || ip === 'unknown' || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.')) {
    return null;
  }
  try {
    const response = await fetch(`https://ipapi.co/${ip}/json/`, {
      headers: { 'User-Agent': 'DocMetrics-Analytics/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data.error) return null;
    return {
      country: data.country_name,
      countryCode: data.country_code,
      city: data.city,
      region: data.region,
      lat: data.latitude,
      lng: data.longitude,
      timezone: data.timezone,
      org: data.org,
    };
  } catch {
    return null;
  }
}

// ── Device detection ─────────────────────────────────────────────
function detectDevice(userAgent: string): 'mobile' | 'tablet' | 'desktop' {
  const ua = userAgent.toLowerCase();
  if (/mobile|android|iphone|ipod|blackberry|windows phone/.test(ua)) return 'mobile';
  if (/ipad|tablet|playbook|silk/.test(ua)) return 'tablet';
  return 'desktop';
}

// ── Main handler ─────────────────────────────────────────────────
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const body = await request.json();

    const {
      event,
      page,
      scrollDepth,
      timeSpent,
      totalPages,
      metadata,
      sessionId,
      email: typedEmail,
    } = body;

    if (!event) {
      return NextResponse.json({ error: 'Event type required' }, { status: 400 });
    }

    const db = await dbPromise;

    const share = await db.collection('shares').findOne({
      shareToken: token,
      active: true,
    });

    if (!share) {
      return NextResponse.json({ error: 'Share not found' }, { status: 404 });
    }

        const email = share.settings?.requireVerifiedEmail
      ? await getVerifiedEmail(request, token)
      : typedEmail;
    if (share.settings?.requireVerifiedEmail && !email) {
      return NextResponse.json({ error: 'Email verification required' }, { status: 401 });
    }

    // ── IP & identity ────────────────────────────────────────────
    const forwardedFor = request.headers.get('x-forwarded-for');
    const realIP = request.headers.get('x-real-ip');
    const cfIP = request.headers.get('cf-connecting-ip');

    let ip = 'unknown';
    if (forwardedFor) ip = forwardedFor.split(',')[0].trim();
    else if (realIP) ip = realIP;
    else if (cfIP) ip = cfIP;

    const userAgent = request.headers.get('user-agent') || 'unknown';
    const device = detectDevice(userAgent);
    const viewerId = Buffer.from(`${ip}-${userAgent}`).toString('base64').substring(0, 32);
    const now = new Date();
    const currentSessionId = sessionId || `${viewerId}-${Date.now()}`;
    const documentId = share.documentId.toString();

    // ── Geolocation (only for session_start to avoid rate limits) ─
    let location = null;
    if (event === 'session_start' && ip !== 'unknown') {
      location = await getLocationFromIP(ip);
    }

    // ── If email provided, register it against this viewer ────────
    // This is the KEY fix — email gets stored so analytics can join
    if (email) {
      await db.collection('shares').updateOne(
        { _id: share._id },
        {
          $addToSet: { 'tracking.viewerEmails': email },
          $set: {
            [`tracking.emailByViewerId.${viewerId}`]: email,
            updatedAt: now,
          },
        }
      );

      // Also keep a viewer identity map for cross-session lookups
      await db.collection('viewer_identities').updateOne(
        { viewerId, documentId },
        {
          $set: {
            viewerId,
            documentId,
            shareToken: token,
            email,
            device,
            lastSeen: now,
          },
          $setOnInsert: { firstSeen: now },
        },
        { upsert: true }
      );
    }

    // ── Route events ─────────────────────────────────────────────
    switch (event) {

      // ── HEATMAP CLICK ─────────────────────────────────────────
      case 'heatmap_click': {
        const { x, y, pageNum, elementType } = body;
        if (x === undefined || y === undefined) break;
        await db.collection('heatmap_events').insertOne({
          documentId,
          shareToken: token,
          type: 'click',
          x: parseFloat(x),
          y: parseFloat(y),
          page: pageNum || page || 1,
          elementType: elementType || 'unknown',
          viewerId,
          sessionId: currentSessionId,
          email: email || null,
          timestamp: now,
        });
        break;
      }

      // ── HEATMAP MOUSE MOVE ────────────────────────────────────
      case 'heatmap_move': {
        const { points, pageNum } = body;
        if (!points || !Array.isArray(points) || points.length === 0) break;
        await db.collection('heatmap_events').insertOne({
          documentId,
          shareToken: token,
          type: 'move',
          points: points.slice(0, 200),
          page: pageNum || page || 1,
          viewerId,
          sessionId: currentSessionId,
          email: email || null,
          timestamp: now,
        });
        break;
      }

      // ── HEATMAP SCROLL STOP ───────────────────────────────────
      case 'heatmap_scroll_position': {
        const { y, pageNum, dwellTime } = body;
        if (y === undefined) break;
        await db.collection('heatmap_events').insertOne({
          documentId,
          shareToken: token,
          type: 'scroll_stop',
          y: parseFloat(y),
          page: pageNum || page || 1,
          dwellTime: dwellTime || 1500,
          viewerId,
          sessionId: currentSessionId,
          email: email || null,
          timestamp: now,
        });
        break;
      }

      // ── INTENT SIGNAL ─────────────────────────────────────────
      case 'intent_signal': {
        const { signal, value, pageNum } = body;
        if (!signal) break;

        const intentWeights: Record<string, number> = {
          copy_attempt: 10,
          text_selected: 5,
          tab_hidden: 2,
          tab_visible: 1,
          zoom_in: 4,
          signature_hover: 8,
        };
        const weight = intentWeights[signal] || 1;

        await db.collection('intent_signals').insertOne({
          documentId,
          shareToken: token,
          signal,
          value: value || null,
          page: pageNum || page || 1,
          viewerId,
          sessionId: currentSessionId,
          email: email || null,
          weight,
          timestamp: now,
        });

        // Update intent score on viewer_identities
        await db.collection('viewer_identities').updateOne(
          { viewerId, documentId },
          {
            $inc: { intentScore: weight },
            $push: {
              intentSignals: {
                signal,
                value: value || null,
                page: pageNum || page || 1,
                timestamp: now,
              },
            } as any,
            $set: { lastSeen: now, email: email || null },
          },
          { upsert: true }
        );
        break;
      }

     // ── PAGE VIEW ──────────────────────────────────────────────
      case 'page_view': {
        if (!page || isNaN(page)) break;
        const pageNum = parseInt(page);

        // Track which pages this session has visited (for completion rate)
        await db.collection('analytics_sessions').updateOne(
          { sessionId: currentSessionId },
          { $addToSet: { pagesViewed: pageNum } }
        );

        // Write to shares (for aggregate page analytics)
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: {
              [`tracking.pageViews.page_${pageNum}`]: 1,
              'tracking.totalPageViews': 1,
            },
            $set: {
              [`tracking.pageViewsByViewer.${viewerId}.page_${pageNum}`]: now,
              [`tracking.pageViewsByViewer.${viewerId}.lastPage`]: pageNum,
              updatedAt: now,
            },
            $addToSet: {
              'tracking.uniqueViewers': viewerId,
            },
          }
        );

        // ── THE KEY WRITE: analytics_logs ─────────────────────────
        await db.collection('analytics_logs').insertOne({
          documentId,
          shareToken: token,
          action: 'page_view',
          pageNumber: pageNum,
          viewTime: 0,
          scrollDepth: scrollDepth || 0,
          email: email || null,
          viewerId,
          sessionId: currentSessionId,
          device,
          timestamp: now,
          userAgent,
          ip,
          location,
        });

        // Notify owner on page 1 (first view)
        if (pageNum === 1 && share.userId) {
          const viewer = await db.collection('share_viewers').findOne({
            shareId: share._id.toString(),
            viewerId,
          });

          if (viewer?.email && !viewer.notifiedOwner) {
            await notifyDocumentView(
              share.userId,
              share.documentSnapshot?.originalFilename || 'Document',
              documentId,
              viewer.name || viewer.email,
              viewer.email
            ).catch(err => console.error('Notification error:', err));

            await db.collection('share_viewers').updateOne(
              { _id: viewer._id },
              { $set: { notifiedOwner: true } }
            );
          }
        }

        // ── Fetch document ONCE — reused by email, HubSpot, Slack ─
        const docForPage = await db.collection('documents').findOne({ _id: share.documentId });
        const isLastPage = docForPage && pageNum === docForPage.numPages;

        // ── NOTIFICATION: Document Completed (email) ──────────────
        if (isLastPage && share.userId) {
          const alreadySentCompleted = await hasNotificationBeenSent('completed', viewerId, documentId);

          if (!alreadySentCompleted) {
            const owner = await getOwnerEmail(share.userId, db);

            if (owner.email) {
              const viewerLogs = await db.collection('analytics_logs').find({
                documentId,
                action: 'page_view',
                ...(email ? { email } : { viewerId }),
              }).toArray();

              const totalTimeSeconds = viewerLogs.reduce(
                (sum: number, l: any) => sum + (l.viewTime || 0), 0
              );

              const pageTimesMap = new Map<number, number>();
              viewerLogs.forEach((l: any) => {
                const existing = pageTimesMap.get(l.pageNumber) || 0;
                pageTimesMap.set(l.pageNumber, existing + (l.viewTime || 0));
              });
              const topPages = Array.from(pageTimesMap.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, 3)
                .map(([p, t]) => ({ page: p, timeSpent: t }));

              const intentLevel = totalTimeSeconds > 300 ? 'high' : totalTimeSeconds > 120 ? 'medium' : 'low';

              sendDocumentCompletedEmail({
                ownerEmail: owner.email,
                viewerEmail: email || undefined,
                viewerName: email?.split('@')[0] || undefined,
                documentName: docForPage.originalFilename || 'Your document',
                documentId,
                totalPages: docForPage.numPages,
                totalTimeSeconds,
                topPages,
                intentLevel,
              }).catch(err => console.error('📧 Completed email error:', err));

              await markNotificationSent('completed', viewerId, documentId);
            }
          }
        }

        // ── HUBSPOT SYNC: Document Completed ──────────────────────
        if (email && isLastPage && share.userId) {
          const hubSpotEnabled = await isHubSpotConnected(share.userId);
          if (hubSpotEnabled) {
            const hsViewerLogs = await db.collection('analytics_logs').find({
              documentId,
              action: 'page_view',
              ...(email ? { email } : { viewerId }),
            }).toArray();
            const hsTotalTime = hsViewerLogs.reduce((sum: number, l: any) => sum + (l.viewTime || 0), 0);
            const hsPageMap = new Map<number, number>();
            hsViewerLogs.forEach((l: any) => {
              hsPageMap.set(l.pageNumber, (hsPageMap.get(l.pageNumber) || 0) + (l.viewTime || 0));
            });
            const hsTopPages = Array.from(hsPageMap.entries())
              .sort((a, b) => b[1] - a[1]).slice(0, 3)
              .map(([p, t]) => ({ page: p, timeSpent: t }));
            const hsIntentLevel = hsTotalTime > 300 ? 'high' : hsTotalTime > 120 ? 'medium' : 'low';

            syncDocumentCompletedToHubSpot({
              userId: share.userId,
              viewerEmail: email,
              documentName: docForPage.originalFilename || 'Document',
              documentId,
              totalPages: docForPage.numPages || 1,
              totalTimeSeconds: hsTotalTime,
              topPages: hsTopPages,
              intentLevel: hsIntentLevel,
            }).catch(err => console.error('HubSpot sync error:', err));
          }
        }

        // ── SLACK: Document Completed ──────────────────────────────
        if (isLastPage && share.userId) {
          const slackViewerLogs = await db.collection('analytics_logs').find({
            documentId,
            action: 'page_view',
            ...(email ? { email } : { viewerId }),
          }).toArray();

          const slackTotalTime = slackViewerLogs.reduce(
            (sum: number, l: any) => sum + (l.viewTime || 0), 0
          );

          const slackPageMap = new Map<number, number>();
          slackViewerLogs.forEach((l: any) => {
            const existing = slackPageMap.get(l.pageNumber) || 0;
            slackPageMap.set(l.pageNumber, existing + (l.viewTime || 0));
          });
          const slackTopPages = Array.from(slackPageMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([p, t]) => ({ page: p, timeSpent: t }));

          const slackIntentLevel = slackTotalTime > 300 ? 'high' : slackTotalTime > 120 ? 'medium' : 'low';

          notifyDocumentCompleted({
            userId: share.userId,
            documentName: docForPage.originalFilename || 'Your document',
            viewerEmail: email || 'Anonymous viewer',
            totalTimeSeconds: slackTotalTime,
            totalPages: docForPage.numPages,
            topPages: slackTopPages,
            intentLevel: slackIntentLevel as 'high' | 'medium' | 'low',
            documentId,
          }).catch(err => console.error('Slack completed error:', err));
        }

        // ── Teams: Document Completed ──────────────────────────
        if (isLastPage && share.userId) {
          const teamsViewerLogs = await db.collection('analytics_logs').find({
            documentId,
            action: 'page_view',
            ...(email ? { email } : { viewerId }),
          }).toArray();
          const teamsTotalTime = teamsViewerLogs.reduce((sum: number, l: any) => sum + (l.viewTime || 0), 0);
          const teamsIntentLevel = teamsTotalTime > 300 ? 'high' : teamsTotalTime > 120 ? 'medium' : 'low';
          const teamsDoc2 = await db.collection('documents').findOne({ _id: share.documentId });

          sendTeamsNotification({
            userId: share.userId,
            event: 'document_completed',
            documentName: teamsDoc2?.originalFilename || 'Your document',
            documentId,
            viewerName: email?.split('@')[0] || 'Anonymous',
            viewerEmail: email || undefined,
            pageCount: teamsDoc2?.numPages,
            pagesViewed: teamsDoc2?.numPages,
            totalTimeSeconds: teamsTotalTime,
            intentLevel: teamsIntentLevel,
            completionPercent: 100,
          }).catch(err => console.error('Teams completed error:', err));
        }

        break;
      }

      // ── REAL-TIME PRESENCE ────────────────────────────────────────
case 'presence_ping': {
  await db.collection('viewer_presence').updateOne(
    { viewerId, documentId },
    {
      $set: {
        viewerId,
        documentId,
        shareToken: token,
        email: email || null,
        sessionId: currentSessionId,
        lastPing: now,
        page: page || 1,
        device,
        isActive: true,
      },
      $setOnInsert: { firstSeen: now },
    },
    { upsert: true }
  );
  break;
}

      // ── PAGE TIME (time spent on a specific page) ──────────────
      case 'page_time': {
        if (!page || isNaN(page) || !timeSpent || isNaN(timeSpent)) break;
        const pageNum = parseInt(page);
        const validTime = Math.min(parseInt(timeSpent), 300); // cap at 5 min per page

        // Write to shares for aggregate
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: {
              [`tracking.timePerPage.page_${pageNum}`]: validTime,
            },
            $set: {
              [`tracking.timePerPageByViewer.${viewerId}.page_${pageNum}`]: validTime,
              updatedAt: now,
            },
          }
        );

        // ── Update the existing analytics_log for this page/viewer ─
        // Try to update the most recent page_view log for this viewer+page
        // If none exists, insert a new record
        // Scope to CURRENT SESSION only — prevents cross-session time corruption
        const existing = await db.collection('analytics_logs').findOne({
          documentId,
          viewerId,
          sessionId: currentSessionId, // ← KEY: only current session
          action: 'page_view',
          pageNumber: pageNum,
        }, { sort: { timestamp: -1 } });

        if (existing) {
          await db.collection('analytics_logs').updateOne(
            { _id: existing._id },
            {
              $inc: { viewTime: validTime },
              $set: { email: email || existing.email },
            }
          );
        } else {
          // No page_view event was recorded (edge case), insert standalone
          await db.collection('analytics_logs').insertOne({
            documentId,
            shareToken: token,
            action: 'page_view',
            pageNumber: pageNum,
            viewTime: validTime,
            scrollDepth: 0,
            email: email || null,
            viewerId,
            sessionId: currentSessionId,
            device,
            timestamp: now,
            userAgent,
            ip,
          });
        }
        break;
      }

      // ── SCROLL ────────────────────────────────────────────────
      case 'scroll': {
        console.log('📜 [SCROLL EVENT]', { 
    page, 
    scrollDepth, 
    depth: Math.min(parseFloat(scrollDepth), 100),
    viewerId,
    sessionId: currentSessionId 
  });
        if (!page || isNaN(page) || scrollDepth === undefined || isNaN(scrollDepth)) break;
        const pageNum = parseInt(page);
        const depth = Math.min(parseFloat(scrollDepth), 100);

        // Write to shares
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $max: {
              [`tracking.scrollDepth.page_${pageNum}`]: depth,
              [`tracking.scrollDepthByViewer.${viewerId}.page_${pageNum}`]: depth,
            },
            $set: { updatedAt: now },
          }
        );

        // Update the analytics_log for this page to record max scroll depth
      // Find the current session's page_view log, then update it
        const pageLog = await db.collection('analytics_logs').findOne(
          {
            documentId,
            viewerId,
            sessionId: currentSessionId, // scope to current session
            action: 'page_view',
            pageNumber: pageNum,
          },
          { sort: { timestamp: -1 } }
        );

        if (pageLog) {
          await db.collection('analytics_logs').updateOne(
            { _id: pageLog._id },
            {
              $max: { scrollDepth: depth },
              $set: { email: email || null },
            }
          );
        }
        break;
      }

      // ── TOTAL TIME SPENT (heartbeat every 30s) ─────────────────
      case 'time_spent': {
        const validTime = timeSpent && !isNaN(timeSpent)
          ? Math.min(parseInt(timeSpent), 60)
          : 0;
        if (validTime <= 0) break;

        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: {
              'tracking.totalTimeSpent': validTime,
              [`tracking.timeSpentByViewer.${viewerId}`]: validTime,
            },
            $set: { updatedAt: now },
          }
        );
        break;
      }

      // ── SESSION START ──────────────────────────────────────────
      case 'session_start': {
// ── Detect revisit BEFORE creating new session ────────────
        // Only counts as a genuine revisit if the earlier session started
        // more than 10 minutes ago — a scanner prefetch or a quick reload
        // seconds after the real open would otherwise get flagged as a
        // "revisit" and send a second, false notification.
        const revisitCutoff = new Date(Date.now() - 10 * 60 * 1000);
        const previousSession = await db.collection('analytics_sessions').findOne({
          documentId,
          viewerId,
          sessionId: { $ne: currentSessionId },
          startedAt: { $lt: revisitCutoff },
        });
        const isRevisit = !!previousSession;

        console.log('🔄 [REVISIT CHECK]', {
          viewerId,
          documentId,
          currentSessionId,
          previousSessionFound: !!previousSession,
          previousSessionId: previousSession?.sessionId,
          isRevisit,
        });

        // Update viewer identity — increment visit count, boost intent if returning
        // First ensure document exists (setOnInsert only), then increment separately
        await db.collection('viewer_identities').updateOne(
          { viewerId, documentId },
          {
            $setOnInsert: {
              firstSeen: now,
              visitCount: 0,
              intentScore: 0,
            },
          },
          { upsert: true }
        );

        // Now safely increment without conflict
        await db.collection('viewer_identities').updateOne(
          { viewerId, documentId },
          {
            $inc: {
              visitCount: 1,
              intentScore: isRevisit ? 8 : 0,
            },
            $set: {
              lastSeen: now,
              device,
              email: email || null,
              isRevisit,
            },
          }
        );

        // Write to analytics_logs as document_viewed
        await db.collection('analytics_logs').insertOne({
          documentId,
          shareToken: token,
          action: 'document_viewed',
          email: email || null,
          viewerId,
          sessionId: currentSessionId,
          device,
          timestamp: now,
          userAgent,
          ip,
          location,
        });

        // Write to shares unique viewers
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $addToSet: { 'tracking.uniqueViewers': viewerId },
            $inc: { 'tracking.views': 1 },
            $set: {
              'tracking.lastViewedAt': now,
              updatedAt: now,
            },
          }
        );

        // Write to document_views collection (for legacy analytics)
        await db.collection('document_views').insertOne({
          documentId,
          shareToken: token,
          viewerId,
          email: email || null,
          sessionId: currentSessionId,
          device,
          country: location?.country || null,
          city: location?.city || null,
          viewedAt: now,
          userAgent,
          ip,
          pagesViewed: 0,
          timeSpent: 0,
          downloaded: false,
        });

        // Create/update the session record
        await db.collection('analytics_sessions').insertOne({
          sessionId: currentSessionId,
          shareId: share._id.toString(),
          documentId,
          shareToken: token,
          viewerId,
          email: email || null,
          startedAt: now,
          endedAt: null,
          duration: 0,
          pagesViewed: [],
          device,
          location,
          isRevisit,
        });

        // ── NOTIFICATION: Document Opened ───────────────────────
  // Only fire once per session and only if owner has email
  const alreadySent = await hasNotificationBeenSent('opened', viewerId, documentId);
  
  if (!alreadySent && share.userId) {
    const owner = await getOwnerEmail(share.userId, db);
    
    if (owner.email) {
      // Get document name
      const doc = await db.collection('documents').findOne({ _id: share.documentId });
      const docName = doc?.originalFilename || 'Your document';

      // Check if this is the VERY first view ever on this document
      const previousSessions = await db.collection('analytics_sessions').countDocuments({
        documentId,
        sessionId: { $ne: currentSessionId },
      });
      const isFirstEverView = previousSessions === 0;

      // Fire and forget — don't await to avoid slowing down the response
      sendDocumentOpenedEmail({
        ownerEmail: owner.email,
        ownerName: owner.name,
        viewerEmail: email || undefined,
        viewerName: email?.split('@')[0] || undefined,
        documentName: docName,
        documentId,
        location: location || undefined,
        device,
        shareToken: token,
        isFirstEverView,
      }).catch(err => console.error('📧 Opened email error:', err));

      // Mark as sent so we don't send again for this session
      await markNotificationSent('opened', viewerId, documentId);
    }
  }

  // ── NOTIFICATION: Revisit ───────────────────────────────
  if (isRevisit && share.userId) {
    const alreadySentRevisit = await hasNotificationBeenSent('revisit', viewerId, documentId);

    if (!alreadySentRevisit) {
      const owner = await getOwnerEmail(share.userId, db);

      if (owner.email) {
        const doc = await db.collection('documents').findOne({ _id: share.documentId });
        const docName = doc?.originalFilename || 'Your document';

        // Count total visits for this viewer
        const visitCount = await db.collection('analytics_sessions').countDocuments({
          documentId,
          viewerId,
        });

        // Get previous session to calculate last visit time
        const prevSession = await db.collection('analytics_sessions').findOne(
          { documentId, viewerId, sessionId: { $ne: currentSessionId } },
          { sort: { startedAt: -1 } }
        );
        const lastVisitAgo = prevSession?.startedAt
          ? formatTimeAgo(new Date(prevSession.startedAt))
          : undefined;

        sendDocumentRevisitedEmail({
          ownerEmail: owner.email,
          viewerEmail: email || undefined,
          viewerName: email?.split('@')[0] || undefined,
          documentName: docName,
          documentId,
          visitCount,
          lastVisitAgo,
          device,
          location: location || undefined,
        }).catch(err => console.error('📧 Revisit email error:', err));

        await markNotificationSent('revisit', viewerId, documentId);
      }
    }
  }

   // ── HUBSPOT SYNC: Document Opened ──────────────────────
  if (email && share.userId) {
    const hubSpotEnabled = await isHubSpotConnected(share.userId);
    if (hubSpotEnabled) {
      syncDocumentOpenedToHubSpot({
        userId: share.userId,
        viewerEmail: email,
         documentName: (await db.collection('documents').findOne({ _id: share.documentId }))?.originalFilename || 'Your document',
        documentId,
        device,
        location: location || undefined,
        isRevisit,
        visitCount: isRevisit
          ? await db.collection('analytics_sessions').countDocuments({ documentId, viewerId })
          : 1,
      }).catch(err => console.error('HubSpot sync error:', err));
    }
  }

   // ── Slack: Document Opened ─────────────────────────────────
  if (share.userId) {
    const slackDoc = await db.collection('documents').findOne({ _id: share.documentId });
    const slackDocName = slackDoc?.originalFilename || 'Your document';

    // Count previous sessions to get visit number
    const previousVisits = await db.collection('analytics_sessions').countDocuments({
      documentId,
      viewerId,
      sessionId: { $ne: currentSessionId },
    });
    const visitCount = previousVisits + 1;

    const locationStr = location
      ? [location.city, location.country].filter(Boolean).join(', ')
      : undefined;

    notifyDocumentViewed({
      userId: share.userId,
      documentName: slackDocName,
      viewerName: email?.split('@')[0] || 'Anonymous',
      viewerEmail: email || 'Anonymous viewer',
      duration: 0, // session just started, no duration yet
      location: locationStr,
      device,
      documentId,
      pageCount: slackDoc?.numPages,
      isRevisit,
      visitCount,
    }).catch(err => console.error('Slack viewed error:', err));
  }

if (share.userId) {
  const teamsDoc = await db.collection('documents').findOne({ _id: share.documentId })
  
  sendTeamsNotification({
    userId: share.userId,
    event: 'document_viewed',
    documentName: teamsDoc?.originalFilename || 'Your document',
    documentId,
    viewerName: email?.split('@')[0] || 'Anonymous',
    viewerEmail: email || undefined,
    viewerLocation: location
      ? [location.city, location.country].filter(Boolean).join(', ')
      : undefined,
    pageCount: teamsDoc?.numPages,
  }).catch(err => console.error('Teams viewed error:', err))
}

// ── Teams: Revisit ─────────────────────────────────────
        if (isRevisit && share.userId) {
          const teamsRevisitDoc = await db.collection('documents').findOne({ _id: share.documentId });
          const teamsVisitCount = await db.collection('analytics_sessions').countDocuments({
            documentId,
            viewerId,
          });
          const teamsPrevSession = await db.collection('analytics_sessions').findOne(
            { documentId, viewerId, sessionId: { $ne: currentSessionId } },
            { sort: { startedAt: -1 } }
          );
          const teamsLastVisitAgo = teamsPrevSession?.startedAt
            ? formatTimeAgo(new Date(teamsPrevSession.startedAt))
            : undefined;

          sendTeamsNotification({
            userId: share.userId,
            event: 'document_revisited',
            documentName: teamsRevisitDoc?.originalFilename || 'Your document',
            documentId,
            viewerName: email?.split('@')[0] || 'Anonymous',
            viewerEmail: email || undefined,
            pageCount: teamsRevisitDoc?.numPages,
            visitCount: teamsVisitCount,
            lastVisitAgo: teamsLastVisitAgo,
            viewerLocation: location
              ? [location.city, location.country].filter(Boolean).join(', ')
              : undefined,
          }).catch(err => console.error('Teams revisit error:', err));
        }

        // ── BACKGROUND: check for silent deals while someone else is active ──
        checkSilentDeals(db).catch(() => {});

        // ── BACKGROUND: daily digest sweep — piggybacks on this traffic, ──
// no cron. Fire-and-forget; failures are fully silent and never
// affect the tracking response.
checkAndSendDailyDigests(db).catch(() => {});

        // ── Create follow up cadence for this viewer ──────────
        // Only on first session — revisits do not create a new cadence
        if (!isRevisit && email) {
          const doc = await db.collection('documents').findOne({ _id: share.documentId });
          fetch(`${process.env.NEXT_PUBLIC_APP_URL}/api/documents/${documentId}/follow-up-cadence`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              viewerEmail: email,
              shareToken: token,
              documentName: doc?.originalFilename || 'Your document',
            }),
          }).catch(() => {});
        }

        // Check follow up cadences lazily on every session start
        // This fires pending cadence steps without needing a cron job
        import('@/lib/followUpCadenceJob').then(({ runFollowUpCadenceJob }) => {
          runFollowUpCadenceJob().catch(() => {});
        }).catch(() => {});

        break;
      }

      // ── SESSION END ───────────────────────────────────────────
           case 'session_end': {
        const duration = timeSpent && !isNaN(timeSpent)
          ? Math.min(parseInt(timeSpent), 7200)
          : 0;

        // ── Fatigue check — has the owner been ignoring recent alerts on this doc? ──
        let ownerIsFatigued = false;
        try {
          const fatigueDoc = await db.collection('documents').findOne(
            { _id: share.documentId },
            { projection: { 'tracking.notificationCountSinceLastOwnerView': 1 } }
          );
          ownerIsFatigued = (fatigueDoc?.tracking?.notificationCountSinceLastOwnerView || 0) >= 3;
        } catch {
          ownerIsFatigued = false; // fail open — never silently hide a real signal due to a check error
        }

        await db.collection('analytics_sessions').updateOne(
          { sessionId: currentSessionId },
          { $set: { endedAt: now, duration } }
        );

        // ── DEAL INSIGHT: behavioral triggers fire immediately ────────────
        if (duration > 30 && share.userId) {
          // Wrapped entirely — never crashes session_end
          ;(async () => {
            try {
              const insightDoc = await db.collection('documents')
                .findOne({ _id: share.documentId });

              const viewerEmail = email ||
                (await db.collection('viewer_identities')
                  .findOne({ viewerId, documentId }))?.email;

              if (!insightDoc || !viewerEmail) return;

               const signals = await detectSignals(db, {
  documentId,
  sessionId: currentSessionId,
  viewerId,
  numPages: insightDoc.numPages,
  // Pass email so detectSignals can query by email across sessions
  email: viewerEmail || null,
});

              if (!signals) return;

              // Check never forwarded
              const uniqueViewers = await db.collection('analytics_sessions')
                .distinct('viewerId', { documentId });
              const neverForwarded = uniqueViewers.length <= 1;

              const shouldFire = shouldFireBehavioral({
                reReadPages: signals.reReadPages,
                backNavigations: signals.backNavigations,
                engagementDropping: signals.engagementDropping,
                neverForwarded,
                videoReplays: signals.videoReplays,
              });

              // Also fire if slowest page is 2x avg — original signal
              const slowPageSignal = signals.slowestPageTime >= signals.avgPageTime * 2;

              if (!shouldFire && !slowPageSignal) return;

             // Re-compute reReadPages cross-session for this specific viewer
const allViewerPageLogs = await db.collection('analytics_logs').find({
  documentId,
  action: 'page_view',
  ...(viewerEmail ? { email: viewerEmail } : { viewerId }),
}).toArray();

const crossSessionPageMap = new Map<number, Set<string>>();
allViewerPageLogs.forEach((log: any) => {
  if (!crossSessionPageMap.has(log.pageNumber)) {
    crossSessionPageMap.set(log.pageNumber, new Set());
  }
  if (log.sessionId) crossSessionPageMap.get(log.pageNumber)!.add(log.sessionId);
});

const crossSessionReReads = Array.from(crossSessionPageMap.entries())
  .filter(([, sessions]) => sessions.size >= 2)
  .map(([page, sessions]) => ({ page, count: sessions.size }))
  .sort((a, b) => b.count - a.count);

const narrative = buildNarrative({
  reReadPages: crossSessionReReads.length > 0 ? crossSessionReReads : signals.reReadPages,
  videoReplays: signals.videoReplays,
  backNavigations: signals.backNavigations,
  engagementDropping: signals.engagementDropping,
  neverForwarded,
  trigger: 'session_end',
  viewerLabel: viewerEmail,
  totalPages: insightDoc.numPages || 1,
});

              const ownerProfile = await db.collection('profiles')
                .findOne({ user_id: share.userId });

                           const { hasMilestoneFired, markMilestoneFired } = await import('@/lib/notificationMilestones');
              const alreadyFired = await hasMilestoneFired(db, 'deal_insight', documentId, viewerEmail);

              if (!alreadyFired) {
                await fireToAllChannels({
                  db,
                  userId: share.userId,
                  ownerProfile,
                  payload: {
                    documentName: insightDoc.originalFilename || 'Your document',
                    documentId,
                    viewerEmail,
                    slowestPage: signals.slowestPage,
                    slowestPageTime: signals.slowestPageTime,
                    avgPageTime: signals.avgPageTime,
                    skippedPages: signals.skippedPages,
                    totalPages: insightDoc.numPages,
                    trigger: 'session_end' as const,
                  },
                  narrative,
                });
                await markMilestoneFired(db, 'deal_insight', documentId, viewerEmail);
                await db.collection('documents').updateOne(
                  { _id: share.documentId },
                  { $inc: { 'tracking.notificationCountSinceLastOwnerView': 1 } }
                ).catch(() => {});
              }

            } catch (err) {
              // Silent failure — shows in Vercel logs only
              console.error('[DealInsight session_end] error:', err);
            }
          })();
        }


        // Update document_views with final time spent
        await db.collection('document_views').updateOne(
          { sessionId: currentSessionId },
          { $set: { timeSpent: duration } }
        );

        // Update shares average view time
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: { 'tracking.totalSessions': 1 },
            $set: { updatedAt: now },
          }
        );

        // ── HUBSPOT SYNC: Session summary ──────────────────────
  if (share.userId) {
    const hubSpotEnabled = await isHubSpotConnected(share.userId);
    if (hubSpotEnabled) {
      // Get email from viewer_identities since session_end may not have it
      const identity = await db.collection('viewer_identities').findOne({
        viewerId,
        documentId,
      });
      const viewerEmailForSync = email || identity?.email;

      if (viewerEmailForSync) {
        const session = await db.collection('analytics_sessions').findOne({
          sessionId: currentSessionId,
        });
        const doc = await db.collection('documents').findOne({ _id: share.documentId });

        syncEngagementSummaryToHubSpot({
          userId: share.userId,
          viewerEmail: viewerEmailForSync,
          documentName: doc?.originalFilename || 'Document',
          documentId,
          sessionDurationSeconds: duration,
          pagesViewed: session?.pagesViewed || [],
          totalPages: doc?.numPages || 1,
          device,
        }).catch(err => console.error('HubSpot sync error:', err));
      }
    }
  }

  // ── Slack: Session Summary ─────────────────────────────────
let alreadyCompleted = false;

if (share.userId && duration > 10) {
    const slackDoc = await db.collection('documents').findOne({ _id: share.documentId });

    // Get all pages this viewer viewed in this session
    const sessionLogs = await db.collection('analytics_logs').find({
      documentId,
      sessionId: currentSessionId,
      action: 'page_view',
    }).toArray();
    const pagesViewed = [...new Set(sessionLogs.map((l: any) => l.pageNumber))];

    const locationStr = location
      ? [location.city, location.country].filter(Boolean).join(', ')
      : undefined;

    // Only fire session summary if NOT already sent a "completed" notification
    // (avoids duplicate Slack messages when viewer reads entire doc)
    alreadyCompleted = !!(slackDoc && pagesViewed.length === slackDoc.numPages);

    if (!alreadyCompleted) {
      notifySessionSummary({
        userId: share.userId,
        documentName: slackDoc?.originalFilename || 'Your document',
        viewerEmail: email || 'Anonymous viewer',
        sessionDurationSeconds: duration,
        pagesViewed,
        totalPages: slackDoc?.numPages || 1,
        device,
        location: locationStr,
        documentId,
      }).catch(err => console.error('Slack session summary error:', err));
    }
  }

  // ── Teams: Session Summary ─────────────────────────────
        if (share.userId && duration > 10 && !alreadyCompleted) {
          const teamsSessionDoc = await db.collection('documents').findOne({ _id: share.documentId });
          const teamsSessionLogs = await db.collection('analytics_logs').find({
            documentId,
            sessionId: currentSessionId,
            action: 'page_view',
          }).toArray();
          const teamsUniquePages = [...new Set(teamsSessionLogs.map((l: any) => l.pageNumber))].length;
          const teamsCompletion = teamsSessionDoc
            ? Math.round((teamsUniquePages / teamsSessionDoc.numPages) * 100)
            : 0;

          sendTeamsNotification({
            userId: share.userId,
            event: 'session_summary',
            documentName: teamsSessionDoc?.originalFilename || 'Your document',
            documentId,
            viewerName: email?.split('@')[0] || 'Anonymous',
            viewerEmail: email || undefined,
            pageCount: teamsSessionDoc?.numPages,
            pagesViewed: teamsUniquePages,
            totalTimeSeconds: duration,
            completionPercent: teamsCompletion,
            viewerLocation: location
              ? [location.city, location.country].filter(Boolean).join(', ')
              : undefined,
          }).catch(err => console.error('Teams session summary error:', err));
        }

        break;
      }

      // ── DOWNLOAD ──────────────────────────────────────────────
      case 'download_attempt': {
        const allowed = metadata?.allowed || false;
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: {
              'tracking.downloadAttempts': 1,
              ...(allowed
                ? { 'tracking.downloads': 1 }
                : { 'tracking.blockedDownloads': 1 }),
            },
            $push: {
              'tracking.downloadEvents': {
                viewerId,
                email: email || null,
                timestamp: now,
                allowed,
              },
            } as any,
            $set: { updatedAt: now },
          }
        );

        // Update document_views downloaded flag
        if (allowed) {
          await db.collection('document_views').updateOne(
            { sessionId: currentSessionId },
            { $set: { downloaded: true } }
          );
        }
        break;
      }

      case 'download_success': {
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: { 'tracking.downloads': 1 },
            $push: {
              'tracking.downloadEvents': {
                viewerId,
                email: email || null,
                timestamp: now,
                filename: metadata?.filename || 'unknown',
                success: true,
              },
            } as any,
          }
        );

        await db.collection('document_views').updateOne(
          { sessionId: currentSessionId },
          { $set: { downloaded: true } }
        );
        break;
      }

      // ── PRINT ─────────────────────────────────────────────────
      case 'print_attempt': {
        const allowed = metadata?.allowed || false;
        await db.collection('shares').updateOne(
          { _id: share._id },
          {
            $inc: {
              'tracking.printAttempts': 1,
              ...(allowed
                ? { 'tracking.prints': 1 }
                : { 'tracking.blockedPrints': 1 }),
            },
            $push: {
              'tracking.printEvents': {
                viewerId,
                email: email || null,
                timestamp: now,
                allowed,
              },
            } as any,
            $set: { updatedAt: now },
          }
        );
        break;
      }

      // ── VIDEO WALKTHROUGH EVENTS ──────────────────────────────────
case 'video_watched':
case 'video_progress':
case 'video_replayed': {
  await db.collection('analytics_logs').insertOne({
    documentId,
    shareToken: token,
    action: event,
    pageNumber: body.page,
    watchPercent: body.percent || (body.watchedFully ? 100 : null),
    replayedAt: body.replayedAt || null,
    email: email || null,
    viewerId,
    sessionId: currentSessionId,
    timestamp: now,
  })

  if (event === 'video_watched' && share.userId) {
    const { createNotification } = await import('@/lib/notifications')
    createNotification({
      userId: share.userId,
      type: 'view',
      title: 'Video Walkthrough Watched',
      message: `${email || 'A viewer'} finished watching your page ${body.page} walkthrough`,
      documentId,
      metadata: { page: body.page, email: email || null },
    }).catch(() => {})

    sendSlackNotification({
      userId: share.userId,
      message: `${email || 'A viewer'} watched your video walkthrough for page ${body.page}`,
    }).catch(() => {})

    sendTeamsNotification({
      userId: share.userId,
      event: 'document_viewed',
      documentName: share.documentSnapshot?.filename || 'Document',
      documentId,
      viewerEmail: email || undefined,
      extraInfo: `Watched full video walkthrough for page ${body.page}`,
    }).catch(() => {})
  }

  if (event === 'video_replayed' && share.userId) {
    const { createNotification } = await import('@/lib/notifications')
    createNotification({
      userId: share.userId,
      type: 'view',
      title: 'Video Replayed',
      message: `${email || 'A viewer'} replayed your page ${body.page} walkthrough — may need clarification`,
      documentId,
      metadata: { page: body.page, email: email || null, replayedAt: body.replayedAt },
    }).catch(() => {})

    sendSlackNotification({
      userId: share.userId,
      message: `${email || 'A viewer'} replayed the video on page ${body.page} — possible confusion signal`,
    }).catch(() => {})

    sendTeamsNotification({
      userId: share.userId,
      event: 'document_viewed',
      documentName: share.documentSnapshot?.filename || 'Document',
      documentId,
      viewerEmail: email || undefined,
      extraInfo: `Replayed video walkthrough for page ${body.page} — possible confusion`,
    }).catch(() => {})
  }

  break
}

default:
  console.log('⚠️ Unknown event:', event);
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    console.error('❌ Tracking error:', error);
    return NextResponse.json(
      {
        error: 'Tracking failed',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}


function formatTimeAgo(date: Date): string {
  const secs = Math.floor((Date.now() - date.getTime()) / 1000);
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)} min ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)} hours ago`;
  return `${Math.floor(secs / 86400)} days ago`;
}