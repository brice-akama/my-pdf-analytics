// app/api/portal/[shareLink]/documents/[documentId]/pages/route.ts
//
// Fast path for the Spaces portal viewer.
//
//   GET .../pages            -> JSON { ready, numPages, version, pageDimensions }
//   GET .../pages?page=N     -> the single prepared page N, as a tiny PDF
//
// Safe by design: if the pages are not ready, or ANYTHING fails here, the
// portal falls back to the old whole-file route, which is untouched.
//
// No page-level analytics on purpose: Spaces only tracks per document.

import { NextRequest, NextResponse } from 'next/server'
import { ObjectId } from 'mongodb'
import { v2 as cloudinary } from 'cloudinary'
import { dbPromise } from '@/app/api/lib/mongodb'
import { bytesToStream } from '@/lib/documentSource'
import { pageCachePublicId } from '@/lib/pageCachePath'

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_SECRET_KEY,
})

export const maxDuration = 30

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ shareLink: string; documentId: string }> }
) {
  try {
    const { shareLink, documentId } = await params

    if (!ObjectId.isValid(documentId)) {
      return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 })
    }

    const db = await dbPromise

    // ── 1. The link must exist, be enabled and not be expired ────────────────
    // (We deliberately do NOT check viewLimit here: a visitor who already got
    //  in must not be cut off halfway through reading.)
    const space = await db.collection('spaces').findOne({
      publicAccess: { $elemMatch: { shareLink, enabled: true } },
    })
    if (!space) {
      return NextResponse.json({ error: 'Space not found' }, { status: 404 })
    }

    const linkConfig = Array.isArray(space.publicAccess)
      ? space.publicAccess.find((l: any) => l.shareLink === shareLink && l.enabled !== false)
      : space.publicAccess
    if (!linkConfig) {
      return NextResponse.json({ error: 'Space not found' }, { status: 404 })
    }
    if (linkConfig.expiresAt && new Date(linkConfig.expiresAt) < new Date()) {
      return NextResponse.json({ error: 'This link has expired' }, { status: 403 })
    }

    // ── 2. The document must belong to THIS space ────────────────────────────
    const doc = await db.collection('documents').findOne(
      {
        _id: new ObjectId(documentId),
        $or: [{ spaceId: space._id }, { spaceId: space._id.toString() }],
        archived: { $ne: true },
      },
      {
        projection: {
          version: 1,
          numPages: 1,
          pageDimensions: 1,
          pagesStatus: 1,
          pagesVersion: 1,
          expiresAt: 1,
        },
      }
    )
    if (!doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }
    if (doc.expiresAt && new Date(doc.expiresAt) < new Date()) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    const version: number = doc.version || 1
    const totalPages: number = doc.numPages || 0
    const pageParam = request.nextUrl.searchParams.get('page')

    // ── 3a. INFO mode: tell the viewer whether the fast path can be used ─────
    if (!pageParam) {
      // "ready" only when the pages were prepared for the CURRENT version
      const ready =
        doc.pagesStatus === 'ready' &&
        (doc.pagesVersion || 1) === version &&
        totalPages > 0

      return NextResponse.json(
        {
          ready,
          numPages: totalPages,
          version,
          pageDimensions: ready ? doc.pageDimensions || [] : [],
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      )
    }

    // ── 3b. PAGE mode: serve one prepared page ───────────────────────────────
    const pageNum = parseInt(pageParam, 10)
    if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > totalPages) {
      return NextResponse.json({ error: 'Invalid page' }, { status: 400 })
    }

    const publicId = pageCachePublicId(documentId, version, pageNum)
    const signedUrl = cloudinary.url(publicId, {
      resource_type: 'raw',
      type: 'upload',
      sign_url: true,
      secure: true,
    })

    const res = await fetch(signedUrl, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) {
      // Not prepared (yet): the viewer will fall back to the whole-file route
      return NextResponse.json({ error: 'Page not ready' }, { status: 404 })
    }

    const bytes = new Uint8Array(await res.arrayBuffer())

    return new NextResponse(bytesToStream(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('❌ Portal pages error:', error)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}