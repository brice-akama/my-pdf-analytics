// Save as: app/api/view/[token]/videos/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { dbPromise } from '@/app/api/lib/mongodb'
import { getVerifiedEmail } from '@/lib/viewerVerification'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const db = await dbPromise

    const share = await db.collection('shares').findOne({ shareToken: token, active: true })
    if (!share || (share.expiresAt && new Date(share.expiresAt) < new Date())) {
      return NextResponse.json({ success: false, videos: [] }, { status: 404 })
    }
    if (share.settings?.requireVerifiedEmail && !(await getVerifiedEmail(request, token))) {
      return NextResponse.json({ success: false, videos: [] }, { status: 401 })
    }

    const videos = await db.collection('document_videos')
      .find({ documentId: share.documentId.toString() })
      .sort({ pageNumber: 1 })
      .project({ cloudinaryUrl: 1, pageNumber: 1, duration: 1, _id: 0 })
      .toArray()

    return NextResponse.json({ success: true, videos })
  } catch (error) {
    console.error('[Videos] failed:', error)
    return NextResponse.json({ success: false, videos: [] })
  }
}