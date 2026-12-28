// Save as: app/api/documents/[id]/deal-summary/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { ObjectId } from 'mongodb'
import { dbPromise } from '@/app/api/lib/mongodb'
import { verifyUserFromRequest } from '@/lib/auth'
import { canAccessDocument } from '@/lib/teamAccess'
import { updateDealSummary } from '@/lib/dealSummary'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await verifyUserFromRequest(request)
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    if (!ObjectId.isValid(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    const db = await dbPromise
    const document = await db.collection('documents').findOne({ _id: new ObjectId(id) })
    if (!document || !(await canAccessDocument(db, document, user.id))) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    }
        const shares = await db.collection('shares').find({ documentId: document._id }).toArray()
    for (const share of shares) await updateDealSummary(db, share.shareToken, { notify: false })
    const summaries = await db.collection('deal_summaries').find({ documentId: id }).sort({ updatedAt: -1 }).toArray()
    return NextResponse.json({ summaries })
  } catch (error) {
    console.error('[DealSummary] read failed:', error)
    return NextResponse.json({ summaries: [] })
  }
}