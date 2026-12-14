// lib/plans.ts
//
// ONE source for everything the public pricing page, the in-app plan page and the
// pricing page's search-engine data say about plans.
//
// Limits and feature flags are READ from lib/planLimits.ts (the same numbers the
// app enforces), so the website can never promise something the app does not do.
// Change a limit in planLimits.ts and every page here follows automatically.
//
// Only PRICES and WORDING live in this file.
// The prices below must match the prices you created in Paddle.

import {
  PLAN_LIMITS,
  type PlanName,
  type PlanLimit,
  type AnalyticsLevel,
} from '@/lib/planLimits'

export const PLAN_ORDER: PlanName[] = ['free', 'starter', 'pro', 'business']

type FeatureKey = keyof Omit<PlanLimit['features'], 'analyticsLevel'>

// ── Small helpers ────────────────────────────────────────────────────────────

const MB = 1024 * 1024
const GB = 1024 * MB

export function formatBytes(bytes: number): string {
  if (bytes >= GB) {
    const v = bytes / GB
    return `${Number.isInteger(v) ? v : v.toFixed(1)} GB`
  }
  return `${Math.round(bytes / MB)} MB`
}

const countText = (n: number, one: string, many: string) =>
  n === -1 ? `Unlimited ${many}` : `${n} ${n === 1 ? one : many}`

function byPlan<T>(fn: (limits: PlanLimit) => T): T[] {
  return PLAN_ORDER.map((id) => fn(PLAN_LIMITS[id]))
}

// ── Prices and wording (the only hand-written part) ──────────────────────────

const PRICES: Record<PlanName, { monthly: number; yearly: number }> = {
  free: { monthly: 0, yearly: 0 },
  starter: { monthly: 19, yearly: 15 },
  pro: { monthly: 49, yearly: 39 },
  business: { monthly: 99, yearly: 79 },
}

const COPY: Record<
  PlanName,
  { name: string; description: string; cta: string; popular?: boolean }
> = {
  free: {
    name: 'Free',
    description: 'Get started with secure document sharing',
    cta: 'Get started free',
  },
  starter: {
    name: 'Starter',
    description: 'For individuals and freelancers',
    cta: 'Start free trial',
  },
  pro: {
    name: 'Pro',
    description: 'For growing teams and sales',
    cta: 'Start free trial',
    popular: true,
  },
  business: {
    name: 'Business',
    description: 'For teams that need full control',
    cta: 'Start free trial',
  },
}

const ANALYTICS_CARD_LABEL: Record<AnalyticsLevel, string> = {
  basic: 'Basic analytics',
  full: 'Full document analytics',
  advanced: 'Advanced analytics',
}

const ANALYTICS_TABLE_LABEL: Record<AnalyticsLevel, string> = {
  basic: 'Basic',
  full: 'Full',
  advanced: 'Advanced',
}

// Order and wording of the feature lines on the plan cards.
// A line appears on the first plan that has the feature switched on.
const FEATURE_LABELS: [FeatureKey, string][] = [
  ['videoWalkthroughs', 'Video walkthroughs'],
  ['customBranding', 'Custom branding'],
  ['zapierIntegration', 'Zapier integration'],
  ['bulkSend', 'Bulk send'],
  ['ndaAndAgreements', 'NDA and agreements'],
  ['dynamicWatermarking', 'Dynamic watermarking'],
  ['emailOtpVerification', 'Email OTP verification'],
  ['complianceReports', 'Compliance reports'],
  ['versionHistory', 'Version history'],
  ['googleDriveIntegration', 'Google Drive + OneDrive'],
  ['slackIntegration', 'Slack integration'],
  ['teamsIntegration', 'Microsoft Teams integration'],
  ['hubspotIntegration', 'HubSpot integration'],
  ['fullAuditLogs', 'Full audit logs'],
  ['advancedDataRooms', 'Advanced data rooms'],
  ['folderLevelPermissions', 'Folder level permissions'],
  ['advancedTeamManagement', 'Advanced team management'],
  ['customDocsDomain', 'Custom docs domain'],
  ['prioritySupport', 'Priority support'],
]

// Password-protected links are checked in the share routes with plan !== 'free'
// (there is no flag for it in planLimits.ts yet). Keep this list in step with that.
const PASSWORD_LINK_PLANS: PlanName[] = ['starter', 'pro', 'business']

// ── Plan cards ───────────────────────────────────────────────────────────────

function buildFeatures(id: PlanName): string[] {
  const i = PLAN_ORDER.indexOf(id)
  const cur = PLAN_LIMITS[id]
  const prev = i > 0 ? PLAN_LIMITS[PLAN_ORDER[i - 1]] : null
  const out: string[] = []

  out.push(`${cur.maxTeamMembers} ${cur.maxTeamMembers === 1 ? 'user' : 'users'} included`)
  if (i >= 2) out.push(`Everything in ${COPY[PLAN_ORDER[i - 1]].name}`)

  if (!prev || prev.maxDocuments !== cur.maxDocuments) {
    out.push(countText(cur.maxDocuments, 'document', 'documents'))
  }
  if (!prev || prev.maxShareLinks !== cur.maxShareLinks) {
    out.push(countText(cur.maxShareLinks, 'share link', 'share links'))
  }
  if (!prev || prev.features.analyticsLevel !== cur.features.analyticsLevel) {
    out.push(ANALYTICS_CARD_LABEL[cur.features.analyticsLevel])
  }
  if (!prev || prev.maxSpaces !== cur.maxSpaces) {
    out.push(countText(cur.maxSpaces, 'Space', 'Spaces'))
  }
  if (!prev || prev.maxESignaturesPerMonth !== cur.maxESignaturesPerMonth) {
    out.push(
      cur.maxESignaturesPerMonth === -1
        ? 'Unlimited eSignatures'
        : `${cur.maxESignaturesPerMonth} eSignatures per month`
    )
  }

  for (const [key, label] of FEATURE_LABELS) {
    if (cur.features[key] && !(prev && prev.features[key])) out.push(label)
  }

  return out
}

export interface PlanCard {
  id: PlanName
  name: string
  description: string
  monthlyPrice: number
  yearlyPrice: number
  period: string
  cta: string
  href: string
  popular?: boolean
  features: string[]
}

export const PLANS: PlanCard[] = PLAN_ORDER.map((id) => ({
  id,
  name: COPY[id].name,
  description: COPY[id].description,
  monthlyPrice: PRICES[id].monthly,
  yearlyPrice: PRICES[id].yearly,
  period: id === 'free' ? 'forever' : 'month',
  cta: COPY[id].cta,
  href: '/signup',
  popular: COPY[id].popular,
  features: buildFeatures(id),
}))

// ── Compare table ────────────────────────────────────────────────────────────

export type CompareValue = boolean | string
export interface CompareRow {
  name: string
  values: CompareValue[]
}
export interface CompareSection {
  title: string
  rows: CompareRow[]
}

const flag = (name: string, key: FeatureKey): CompareRow => ({
  name,
  values: byPlan((l) => l.features[key]),
})

const limitRow = (name: string, pick: (l: PlanLimit) => number): CompareRow => ({
  name,
  values: byPlan((l) => {
    const n = pick(l)
    return n === -1 ? 'Unlimited' : String(n)
  }),
})

export const COMPARE_SECTIONS: CompareSection[] = [
  {
    title: 'Core features',
    rows: [
      limitRow('Documents', (l) => l.maxDocuments),
      limitRow('Share links', (l) => l.maxShareLinks),
      {
        name: 'Document analytics',
        values: byPlan((l) => ANALYTICS_TABLE_LABEL[l.features.analyticsLevel]),
      },
      flag('Video walkthroughs', 'videoWalkthroughs'),
      flag('Custom branding', 'customBranding'),
      limitRow('eSignatures per month', (l) => l.maxESignaturesPerMonth),
      flag('Bulk send', 'bulkSend'),
      flag('Version history', 'versionHistory'),
    ],
  },
  {
    title: 'Spaces and data rooms',
    rows: [
      limitRow('Spaces', (l) => l.maxSpaces),
      flag('Advanced data rooms', 'advancedDataRooms'),
      flag('Folder level permissions', 'folderLevelPermissions'),
      flag('Full audit logs', 'fullAuditLogs'),
    ],
  },
  {
    title: 'Security',
    rows: [
      {
        name: 'Password protected links',
        values: PLAN_ORDER.map((id) => PASSWORD_LINK_PLANS.includes(id)),
      },
      flag('NDA and agreements', 'ndaAndAgreements'),
      flag('Dynamic watermarking', 'dynamicWatermarking'),
      flag('Email OTP verification', 'emailOtpVerification'),
      flag('Compliance reports', 'complianceReports'),
    ],
  },
  {
    title: 'Storage',
    rows: [
      {
        name: 'Storage included',
        values: byPlan((l) => formatBytes(l.storageLimitBytes)),
      },
      {
        name: 'Max file size',
        values: byPlan((l) => formatBytes(l.maxFileSizeBytes)),
      },
      {
        name: 'Cloud integrations',
        values: byPlan((l) =>
          l.features.googleDriveIntegration && l.features.oneDriveIntegration
            ? 'Drive + OneDrive'
            : l.features.googleDriveIntegration
            ? 'Google Drive'
            : l.features.oneDriveIntegration
            ? 'OneDrive'
            : '—'
        ),
      },
    ],
  },
  {
    title: 'Integrations',
    rows: [
      flag('Zapier', 'zapierIntegration'),
      flag('Slack', 'slackIntegration'),
      flag('Microsoft Teams', 'teamsIntegration'),
      flag('HubSpot', 'hubspotIntegration'),
    ],
  },
  {
    title: 'Team and support',
    rows: [
      {
        name: 'Users included',
        values: byPlan((l) => String(l.maxTeamMembers)),
      },
      flag('Advanced team management', 'advancedTeamManagement'),
      flag('Custom docs domain', 'customDocsDomain'),
      flag('Priority support', 'prioritySupport'),
    ],
  },
]

// ── FAQ (used by the pricing page AND its search-engine data) ────────────────

export const PRICING_FAQS: { q: string; a: string }[] = [
  {
    q: 'Can I try DocMetrics for free?',
    a: 'Yes. Every new account starts with a 14-day Pro trial, and the Free plan is free forever with no credit card required. You can upgrade anytime when you need more features.',
  },
  {
    q: 'What happens when my free trial ends?',
    a: 'If you do not subscribe, you are moved to the Free plan automatically. Your documents and data are kept safe. You can upgrade at any time.',
  },
  {
    q: 'Can I cancel anytime?',
    a: 'Yes. There are no long-term contracts. You can cancel your subscription at any time and you will not be charged again.',
  },
  {
    q: 'Do you offer refunds?',
    a: 'We offer a 14-day money-back guarantee on all paid plans. If you are not satisfied contact our support team.',
  },
  {
    q: 'Can I change my plan later?',
    a: 'Yes. You can upgrade or downgrade your plan at any time from your account settings.',
  },
  {
    q: 'Is my data secure?',
    a: 'Yes. Your documents are encrypted in transit and at rest. You retain full ownership of everything you upload and can revoke access at any time.',
  },
]