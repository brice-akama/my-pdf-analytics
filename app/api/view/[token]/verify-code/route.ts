// Save as: app/api/view/[token]/verify-code/route.ts
import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { Resend } from 'resend'
import { dbPromise } from '@/app/api/lib/mongodb'
import { hash, cookieName } from '@/lib/viewerVerification'

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function POST(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params
    const body = await request.json()
    const email = String(body.email || '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Enter a valid email')

    const db = await dbPromise
    const share = await db.collection('shares').findOne({ shareToken: token, active: true })
    if (!share || (share.expiresAt && new Date(share.expiresAt) < new Date())) {
      return fail('This link is not available', 404)
    }

    const { allowedEmails, linkType, allowedDomain } = share.settings
    if (allowedEmails?.length && !allowedEmails.some((a: string) => a.toLowerCase() === email)) {
      return fail('This email is not allowed to view the document', 403)
    }
    if (linkType === 'domain-restricted' && allowedDomain && email.split('@')[1] !== allowedDomain.toLowerCase()) {
      return fail(`Use your @${allowedDomain} email`, 403)
    }

    const codes = db.collection('email_codes')

    // ── Send a code ──
    if (body.action === 'send') {
      const sent = await codes.find({ token, email, createdAt: { $gt: new Date(Date.now() - 3600_000) } })
        .sort({ createdAt: -1 }).toArray()
      if (sent.length >= 5) return fail('Too many codes. Try again in an hour', 429)
      if (sent[0] && Date.now() - sent[0].createdAt.getTime() < 60_000) {
        return fail('Please wait a minute before asking for another code', 429)
      }
      const code = String(crypto.randomInt(100000, 1000000))
      await codes.insertOne({
        token, email, codeHash: hash(code), attempts: 0, used: false,
        createdAt: new Date(), expiresAt: new Date(Date.now() + 10 * 60_000),
      })
      const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
        from: 'DocMetrics <noreply@docmetrics.io>',
        to: [email],
        subject: 'Your code to view the document',
        text: `Your code is ${code}. It expires in 10 minutes.`,
      })
      if (error) {
        console.error('[Verify] email failed:', error.message)
        return fail('We could not send the code. Try again', 500)
      }
      return NextResponse.json({ success: true })
    }

    // ── Check the code (5 tries, newest code only) ──
    const latest = await codes.findOne({ token, email }, { sort: { createdAt: -1 } })
    if (!latest || latest.used || latest.expiresAt < new Date()) return fail('Code expired. Ask for a new one')
    const attempt = await codes.updateOne({ _id: latest._id, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } })
    if (!attempt.modifiedCount) return fail('Too many tries. Ask for a new code', 429)
    if (hash(String(body.code || '').trim()) !== latest.codeHash) return fail('Wrong code')

    await codes.updateOne({ _id: latest._id }, { $set: { used: true } })
    const key = crypto.randomBytes(32).toString('base64url')
    await db.collection('viewer_sessions').insertOne({
      token, email, keyHash: hash(key), createdAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 3600_000),
    })
    const response = NextResponse.json({ success: true, email })
    response.cookies.set(cookieName(token), key, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', path: '/', maxAge: 24 * 3600,
    })
    return response
  } catch (error) {
    console.error('[Verify] error:', error)
    return fail('Something went wrong. Try again', 500)
  }
}