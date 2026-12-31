// app/api/spaces/[id]/tasks/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { ObjectId } from 'mongodb'
import { dbPromise } from '@/app/api/lib/mongodb'
import { checkAccess, getEffectivePlan } from '@/lib/checkAccess'

const STATUSES = ['requested', 'in_progress', 'pending_review', 'complete', 'wont_do']
const ASSIGNEE_STATUSES = ['in_progress', 'pending_review']

type Context = { params: Promise<{ id: string }> }

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

async function getContext(request: NextRequest, { params }: Context) {
  const access = await checkAccess(request)
  if (!access.ok) return { response: access.response }

  const { id: spaceId } = await params
  if (!ObjectId.isValid(spaceId)) return { response: fail('Space not found', 404) }

  const db = await dbPromise
  const space = await db.collection('spaces').findOne({ _id: new ObjectId(spaceId) })
  if (!space) return { response: fail('Space not found', 404) }

  const email = String(access.user.email).toLowerCase()
  const isOwner = space.userId === access.userId
  const member = space.members?.find((m: any) => m.email?.toLowerCase() === email)
  if (!isOwner && !member) return { response: fail('Access denied', 403) }

  // The Space owner's plan decides whether tasks are available
  const owner = await db.collection('users').findOne({ _id: new ObjectId(space.userId) })
  if (!['pro', 'business'].includes(getEffectivePlan(owner))) {
    return { response: fail('Tasks require the Pro plan or higher', 403) }
  }

  const canManage = isOwner || ['owner', 'admin', 'editor'].includes(member?.role)
  return { db, space, spaceId, email, canManage }
}

export async function GET(request: NextRequest, context: Context) {
  const ctx = await getContext(request, context)
  if (ctx.response) return ctx.response
  const { db, spaceId, email, canManage } = ctx

  const tasks = await db!.collection('space_tasks')
    .find(canManage ? { spaceId } : { spaceId, assigneeEmail: email })
    .sort({ dueDate: 1, createdAt: 1 })
    .toArray()

  return NextResponse.json({ success: true, tasks, canManage })
}

export async function POST(request: NextRequest, context: Context) {
  const ctx = await getContext(request, context)
  if (ctx.response) return ctx.response
  const { db, space, spaceId, email, canManage } = ctx
  if (!canManage) return fail('Only editors can create tasks', 403)

  const { title, assigneeEmail, dueDate } = await request.json()
  const assignee = String(assigneeEmail || '').trim().toLowerCase()
  if (!String(title || '').trim()) return fail('Enter a task name', 400)
  if (!space!.members?.some((m: any) => m.email?.toLowerCase() === assignee)) {
    return fail('Add this person to the Space first', 400)
  }

  await db!.collection('space_tasks').insertOne({
    spaceId,
    title: String(title).trim().slice(0, 200),
    assigneeEmail: assignee,
    dueDate: dueDate || null,
    status: 'requested',
    createdBy: email,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return NextResponse.json({ success: true }, { status: 201 })
}

export async function PATCH(request: NextRequest, context: Context) {
  const ctx = await getContext(request, context)
  if (ctx.response) return ctx.response
  const { db, spaceId, email, canManage } = ctx

  const { taskId, status } = await request.json()
  if (!ObjectId.isValid(taskId) || !STATUSES.includes(status)) return fail('Invalid request', 400)
  if (!canManage && !ASSIGNEE_STATUSES.includes(status)) return fail('Not allowed', 403)

  const result = await db!.collection('space_tasks').updateOne(
    { _id: new ObjectId(taskId), spaceId, ...(canManage ? {} : { assigneeEmail: email }) },
    { $set: { status, updatedAt: new Date() } }
  )
  if (!result.matchedCount) return fail('Task not found', 404)
  return NextResponse.json({ success: true })
}