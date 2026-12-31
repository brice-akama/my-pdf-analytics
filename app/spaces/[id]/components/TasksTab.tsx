// app/spaces/[id]/components/TasksTab.tsx
"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"

type Task = {
  _id: string
  title: string
  assigneeEmail: string
  dueDate: string | null
  status: string
}

const LABELS: Record<string, string> = {
  requested: "Requested",
  in_progress: "In progress",
  pending_review: "Ready for review",
  complete: "Complete",
  wont_do: "Won't do",
}

export function TasksTab({ spaceId, members }: { spaceId: string; members: { email: string }[] }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [canManage, setCanManage] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [title, setTitle] = useState("")
  const [assignee, setAssignee] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [saving, setSaving] = useState(false)

  const url = `/api/spaces/${spaceId}/tasks`

  const load = useCallback(async () => {
    const res = await fetch(url, { credentials: "include" })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      setTasks(data.tasks)
      setCanManage(data.canManage)
      setError("")
    } else setError(data.error || "Could not load tasks")
    setLoading(false)
  }, [url])

  useEffect(() => { load() }, [load])

  const send = async (method: "POST" | "PATCH", body: object) => {
    const res = await fetch(url, {
      method,
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) toast.error(data.error || "Could not save the task")
    else await load()
    return res.ok
  }

  const addTask = async () => {
    setSaving(true)
    if (await send("POST", { title, assigneeEmail: assignee, dueDate })) {
      setTitle("")
      setDueDate("")
      toast.success("Task added")
    }
    setSaving(false)
  }

  if (loading) return <p className="text-sm text-slate-500">Loading tasks...</p>
  if (error) return <p className="text-sm text-slate-600">{error}</p>

  const done = tasks.filter(t => t.status === "complete").length
  const today = new Date().toLocaleDateString("en-CA")

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Diligence</h2>
        <p className="text-sm text-slate-500">{done} of {tasks.length} complete</p>
      </div>

      {canManage && (
        <div className="flex flex-col sm:flex-row gap-2">
          <Input placeholder="What do you need?" value={title} onChange={e => setTitle(e.target.value)} />
          <select value={assignee} onChange={e => setAssignee(e.target.value)} aria-label="Assignee"
            className="border border-slate-200 rounded-md px-3 py-2 text-sm">
            <option value="">Assign to...</option>
            {members.map(m => <option key={m.email} value={m.email}>{m.email}</option>)}
          </select>
          <Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} aria-label="Due date" className="sm:w-44" />
          <Button onClick={addTask} disabled={saving || !title.trim() || !assignee}
            className="bg-slate-900 hover:bg-slate-800 text-white">
            Add task
          </Button>
        </div>
      )}

      {tasks.length === 0 ? (
        <p className="text-sm text-slate-500 py-8">
          {canManage ? "No tasks yet. Add the first document you need." : "You have no tasks in this space."}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 border-y border-slate-100">
          {tasks.map(task => {
            const overdue = task.dueDate && task.dueDate < today && !["complete", "wont_do"].includes(task.status)
            const options = canManage ? Object.keys(LABELS) : ["in_progress", "pending_review"]
            return (
              <li key={task._id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-900">{task.title}</p>
                  <p className={`text-xs ${overdue ? "text-red-600" : "text-slate-500"}`}>
                    {task.assigneeEmail}
                    {task.dueDate && `, due ${task.dueDate}${overdue ? " (overdue)" : ""}`}
                  </p>
                </div>
                <select value={task.status} aria-label={`Status of ${task.title}`}
                  onChange={e => send("PATCH", { taskId: task._id, status: e.target.value })}
                  className="border border-slate-200 rounded-md px-2 py-1.5 text-sm">
                  {!options.includes(task.status) && <option value={task.status} disabled>{LABELS[task.status]}</option>}
                  {options.map(s => <option key={s} value={s}>{LABELS[s]}</option>)}
                </select>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}