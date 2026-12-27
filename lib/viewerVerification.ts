// Save as: lib/viewerVerification.ts
import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { dbPromise } from '@/app/api/lib/mongodb'

export function hash(value: string) {
  const secret = process.env.JWT_SECRET_KEY
  if (!secret) throw new Error('JWT_SECRET_KEY is not set')
  return crypto.createHmac('sha256', secret).update('viewer:' + value).digest('hex')
}

export const cookieName = (token: string) =>
  'dm_v_' + crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)

// The verified email for this link, or null. Never throws.
export async function getVerifiedEmail(request: NextRequest, token: string): Promise<string | null> {
  try {
    const key = request.cookies.get(cookieName(token))?.value
    if (!key) return null
    const db = await dbPromise
    const session = await db.collection('viewer_sessions').findOne({
      token, keyHash: hash(key), expiresAt: { $gt: new Date() },
    })
    return session?.email || null
  } catch (error) {
    console.error('[Verify] session check failed:', error)
    return null
  }
}