//app/api/cron/run-all/route.ts

import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const results: Record<string, string> = {};

  try {
    const base = process.env.NEXT_PUBLIC_APP_URL || 'https://docmetrics.io';
    const CRON_SECRET = process.env.CRON_SECRET;

    const headers = {
      Authorization: `Bearer ${CRON_SECRET}`
    };

    const [reminders, expiration, expiry, digest, expirePlans , followUpCadence , dealSummaries] = await Promise.allSettled([
      fetch(`${base}/api/cron/send-reminders`, { headers }),
      fetch(`${base}/api/cron/send-expiration-warnings`, { headers }),
      fetch(`${base}/api/cron/check-expiry`, { headers }),
      fetch(`${base}/api/cron/weekly-digest`, { headers }),
      fetch(`${base}/api/cron/expire-plans`, { headers }),   
         fetch(`${base}/api/cron/follow-up-cadence`, { headers }),  
         fetch(`${base}/api/cron/deal-summaries`, { headers }),
    ]);

    results.reminders     = reminders.status;
    results.expiration    = expiration.status;
    results.expiry        = expiry.status;
    results.digest        = digest.status;
    results.expirePlans   = expirePlans.status;   
    results.followUpCadence = followUpCadence.status;   
     results.dealSummaries = dealSummaries.status;

  } catch (error) {
    console.error('Cron run-all error:', error);
  }

  return NextResponse.json({ success: true, results });
}