import { useCallback, useEffect, useRef, useState } from 'react'
import { GraftConfig, SplitGuardService } from '@graft/npm-splitguard-service'
import {
  DEFAULT_BUDGET,
  normalizeAlert,
  normalizeAddResult,
  normalizeSummary,
  normalizeDeleteResult,
  normalizeSeedResult,
  normalizeClearResult,
} from './graft-normalize.js'
import { queryPolicyAndLedger } from './policy-rag.js'
import './App.css'

/* ------------------------------------------------------------------ *
 * Graftcode wiring (verified from @graft/npm-splitguard-service source:
 *   GraftConfig.host      -> static, default "inmemory"
 *   GraftConfig.stateless -> static, default false
 * Both are configured BEFORE any SplitGuardService call.
 * Zero REST APIs: no fetch(), no axios, no HTTP endpoints.
 * ------------------------------------------------------------------ */
GraftConfig.host = import.meta.env.VITE_GRAFT_HOST || 'ws://localhost:80/ws'
GraftConfig.stateless = true

const CATEGORIES = ['Food', 'Travel', 'Stay', 'Utilities', 'Other']
const FILTER_CATEGORIES = ['All', ...CATEGORIES]
const DEFAULT_PARTICIPANTS = 'Aarav, Priya, Rohan'
const COLD_START_RETRY_INTERVAL_MS = 4000
const COLD_START_MAX_WAIT_MS = 60000

const CATEGORY_COLORS = {
  Food: '#e2a05f',
  Travel: '#d95f59',
  Stay: '#c87d55',
  Utilities: '#4cb382',
  Other: '#7c8491',
}

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const formatMoney = (n) => `₹${inr.format(Number(n) || 0)}`

const slug = (s) =>
  String(s || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

const AVATAR_TONES = ['amber', 'coral', 'sage', 'slate', 'copper']
const avatarTone = (name) => {
  const s = String(name || '')
  let hash = 0
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length]
}

const normalizeCategory = (cat) => {
  const lower = String(cat || '').trim().toLowerCase()
  return CATEGORIES.find((c) => c.toLowerCase() === lower) || 'Other'
}

const formatTimestamp = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000)
  const timeStr = d.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
  if (diffDays === 0) return `Today, ${timeStr}`
  if (diffDays === 1) return `Yesterday, ${timeStr}`
  const dateStr = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })
  return `${dateStr}, ${timeStr}`
}

const formatShortDate = (iso, idx) => {
  if (!iso) return `#${idx + 1}`
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return `#${idx + 1}`
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })
}

const shortErr = (err) =>
  String(err?.message || err || 'Something went wrong').slice(0, 200)

const emptySummary = {
  expenses: [],
  totalSpend: 0,
  monthlyBudget: DEFAULT_BUDGET,
  budgetPercent: 0,
  alerts: [],
  balances: {},
  settlements: [],
}

/* ---------------- Pure-SVG Charts (zero dependencies) ---------------- */

function ExpenseTrendChart({ expenses }) {
  const ordered = [...expenses].sort(
    (a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0),
  )

  if (ordered.length === 0) {
    return <p className="empty">Log expenses to view spend trends.</p>
  }

  const w = 520
  const h = 190
  const padL = 14
  const padR = 14
  const padT = 18
  const padB = 28
  const innerW = w - padL - padR
  const innerH = h - padT - padB

  const values = ordered.map((e) => Number(e.amount) || 0)
  const maxVal = Math.max(...values, 1)

  const pts = ordered.map((e, i) => {
    const x =
      ordered.length === 1
        ? padL + innerW / 2
        : padL + (i / (ordered.length - 1)) * innerW
    const y = padT + innerH - (values[i] / maxVal) * (innerH * 0.88)
    return {
      x,
      y,
      val: values[i],
      title: e.title,
      label: formatShortDate(e.timestamp, i),
    }
  })

  // Smooth cubic bezier path
  let linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]
    const curr = pts[i]
    const cx = ((prev.x + curr.x) / 2).toFixed(1)
    linePath += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`
  }

  const baselineY = padT + innerH
  const areaPath =
    pts.length === 1
      ? `M ${padL} ${baselineY} L ${pts[0].x} ${pts[0].y} L ${w - padR} ${baselineY} Z`
      : `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY} L ${pts[0].x.toFixed(1)} ${baselineY} Z`

  return (
    <div className="svg-wrap">
      <svg viewBox={`0 0 ${w} ${h}`} className="trend-svg" role="img" aria-label="Expense trends chart">
        <defs>
          <linearGradient id="coralArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d95f59" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#d95f59" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((frac) => {
          const gy = padT + innerH * (1 - frac)
          return (
            <line
              key={frac}
              x1={padL}
              y1={gy}
              x2={w - padR}
              y2={gy}
              stroke="#2a2a2a"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )
        })}
        <line x1={padL} y1={baselineY} x2={w - padR} y2={baselineY} stroke="#2a2a2a" strokeWidth="1" />
        <path d={areaPath} fill="url(#coralArea)" />
        {pts.length > 1 && (
          <path d={linePath} fill="none" stroke="#d95f59" strokeWidth="2.2" strokeLinecap="round" />
        )}
        {pts.map((p, idx) => (
          <g key={idx}>
            <circle cx={p.x} cy={p.y} r="3.6" fill="#1b1b1b" stroke="#d95f59" strokeWidth="2">
              <title>{`${p.title}: ${formatMoney(p.val)}`}</title>
            </circle>
            {(idx === 0 || idx === pts.length - 1 || pts.length <= 6) && (
              <text
                x={p.x}
                y={h - 6}
                textAnchor="middle"
                fill="#8c8c8c"
                fontSize="10.5"
                className="svg-num"
              >
                {p.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  )
}

function CategoryDonutChart({ breakdown, totalSpend, hoveredCat, onHover }) {
  if (breakdown.length === 0 || totalSpend <= 0) {
    return <p className="empty">No category spend data to chart yet.</p>
  }

  const size = 240
  const cx = size / 2
  const cy = size / 2
  const r = 82
  const strokeWidth = 34
  const circumference = 2 * Math.PI * r

  let cumulative = 0
  const segments = breakdown.map((item) => {
    const frac = item.amount / totalSpend
    const dash = frac * circumference
    const offset = -cumulative * circumference
    cumulative += frac
    return {
      ...item,
      dash,
      offset,
      color: CATEGORY_COLORS[item.category] || CATEGORY_COLORS.Other,
    }
  })

  const activeItem = segments.find((s) => s.category === hoveredCat)

  return (
    <div className="donut-wrap">
      <svg viewBox={`0 0 ${size} ${size}`} className="donut-svg" role="img" aria-label="Category spend donut chart">
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#222222" strokeWidth={strokeWidth} />
        <g transform={`rotate(-90 ${cx} ${cy})`}>
          {segments.map((seg) => {
            const isHovered = hoveredCat === seg.category
            const dimmed = hoveredCat && !isHovered
            return (
              <circle
                key={seg.category}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? strokeWidth + 5 : strokeWidth}
                strokeDasharray={`${seg.dash} ${circumference}`}
                strokeDashoffset={seg.offset}
                opacity={dimmed ? 0.38 : 1}
                style={{ cursor: 'pointer', transition: 'opacity 0.15s ease, stroke-width 0.15s ease' }}
                onMouseEnter={() => onHover(seg.category)}
                onMouseLeave={() => onHover(null)}
              >
                <title>{`${seg.category}: ${formatMoney(seg.amount)} (${seg.percent}%)`}</title>
              </circle>
            )
          })}
        </g>
        <text x={cx} y={cy - 6} textAnchor="middle" fill="#8c8c8c" fontSize="11" fontWeight="600">
          {activeItem ? activeItem.category.toUpperCase() : 'TOTAL SPEND'}
        </text>
        <text
          x={cx}
          y={cy + 16}
          textAnchor="middle"
          fill="#ececec"
          fontSize="18"
          fontWeight="700"
          className="svg-num"
        >
          {formatMoney(activeItem ? activeItem.amount : totalSpend)}
        </text>
      </svg>
    </div>
  )
}

/* ---------------- Main App ---------------- */

export default function App() {
  const [rawSummary, setRawSummary] = useState(null)
  const [budget, setBudget] = useState(String(DEFAULT_BUDGET))
  const [conn, setConn] = useState('connecting') // connecting | live | offline
  const [wakingUp, setWakingUp] = useState(false)
  const [busy, setBusy] = useState(null) // 'seed' | 'clear' | 'add' | 'del:<id>' | null
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)
  const [localAlerts, setLocalAlerts] = useState([]) // alerts returned by addExpense

  const [activeTab, setActiveTab] = useState('overview') // overview | transactions | analytics
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')
  const [copiedPlan, setCopiedPlan] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [hoveredCat, setHoveredCat] = useState(null)
  const [qaInput, setQaInput] = useState('Any policy violations?')
  const [qaQuestion, setQaQuestion] = useState('Any policy violations?')

  const [form, setForm] = useState({
    title: '',
    amount: '',
    paidBy: '',
    participants: DEFAULT_PARTICIPANTS,
    category: 'Food',
  })

  const summary = rawSummary ?? emptySummary
  const expenses = Array.isArray(summary.expenses) ? summary.expenses : []
  const summaryAlerts = (Array.isArray(summary.alerts) ? summary.alerts : [])
    .map(normalizeAlert)
    .filter((a) => a.message)
  const balances =
    summary.balances && typeof summary.balances === 'object' && !Array.isArray(summary.balances)
      ? summary.balances
      : {}
  const settlements = Array.isArray(summary.settlements) ? summary.settlements : []
  const allAlerts = [...localAlerts, ...summaryAlerts]
  const budgetNum = Number(budget) > 0 ? Number(budget) : DEFAULT_BUDGET
  const budgetRef = useRef(budgetNum)
  const connRef = useRef(conn)

  useEffect(() => {
    budgetRef.current = budgetNum
  }, [budgetNum])

  useEffect(() => {
    connRef.current = conn
  }, [conn])
  const budgetPercent = Number(summary.budgetPercent) || 0
  const totalSpend = Number(summary.totalSpend) || 0
  const barTone = budgetPercent > 100 ? 'coral' : budgetPercent >= 80 ? 'amber' : 'sage'

  /* ---------------- data access — Graftcode RPC only, no REST ---------------- */

  const refresh = useCallback(async (budgetValue) => {
    try {
      const data = await normalizeSummary(
        await SplitGuardService.getDashboardSummary(Number(budgetValue) || DEFAULT_BUDGET),
      )
      if (data) setRawSummary(data)
      setWakingUp(false)
      setConn('live')
    } catch (err) {
      setWakingUp(false)
      setConn('offline')
      setError(shortErr(err))
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let retryTimer = null
    const startedAt = Date.now()

    const connectWithRetry = async () => {
      try {
        const data = await normalizeSummary(
          await SplitGuardService.getDashboardSummary(budgetRef.current || DEFAULT_BUDGET),
        )
        if (cancelled) return
        if (data) setRawSummary(data)
        setWakingUp(false)
        setError(null)
        setConn('live')
      } catch (err) {
        if (cancelled) return
        if (Date.now() - startedAt < COLD_START_MAX_WAIT_MS) {
          setConn('connecting')
          setWakingUp(true)
          retryTimer = setTimeout(connectWithRetry, COLD_START_RETRY_INTERVAL_MS)
        } else {
          setWakingUp(false)
          setConn('offline')
          setError(shortErr(err))
        }
      }
    }

    connectWithRetry()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [])

  const firstBudgetRun = useRef(true)
  useEffect(() => {
    if (firstBudgetRun.current) {
      firstBudgetRun.current = false
      return
    }
    if (connRef.current === 'connecting') return
    const t = setTimeout(() => refresh(budgetNum), 300)
    return () => clearTimeout(t)
  }, [budgetNum, refresh])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 3200)
    return () => clearTimeout(t)
  }, [notice])

  useEffect(() => {
    if (!error) return
    const t = setTimeout(() => setError(null), 6000)
    return () => clearTimeout(t)
  }, [error])

  useEffect(() => {
    if (!modalOpen) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen])

  const handleSeed = async () => {
    setBusy('seed')
    try {
      const { seeded } = await normalizeSeedResult(await SplitGuardService.seedDemoData())
      setLocalAlerts([])
      setNotice(
        seeded != null ? `Demo data seeded — ${seeded} expenses loaded` : 'Demo data seeded',
      )
    } catch (err) {
      setError(shortErr(err))
    } finally {
      await refresh(budgetNum)
      setBusy(null)
    }
  }

  const handleClear = async () => {
    setBusy('clear')
    try {
      const { cleared } = await normalizeClearResult(await SplitGuardService.clearAllExpenses())
      setLocalAlerts([])
      setNotice(cleared ? 'All expenses cleared' : 'Clear completed')
    } catch (err) {
      setError(shortErr(err))
    } finally {
      await refresh(budgetNum)
      setBusy(null)
    }
  }

  const handleAdd = async (e) => {
    e.preventDefault()
    const title = form.title.trim()
    const amount = Number(form.amount)
    const paidBy = form.paidBy.trim()
    const participants = form.participants.trim()

    if (!title) return setError('Title is required')
    if (!(amount > 0)) return setError('Amount must be a positive number')
    if (!paidBy) return setError('Paid By is required')
    if (!participants) return setError('Participants are required')

    setBusy('add')
    try {
      const res = await SplitGuardService.addExpense(
        title,
        amount,
        paidBy,
        participants,
        form.category,
      )
      const { expense, alerts } = await normalizeAddResult(res)
      if (alerts.length) {
        setLocalAlerts((prev) =>
          [...alerts.map((a, i) => ({ ...a, key: `l-${Date.now()}-${i}` })), ...prev].slice(0, 6),
        )
        setError(null)
        setNotice(alerts[0].message)
      } else {
        setError(null)
        setNotice(`Added "${expense?.title ?? title}"`)
      }
      setForm({
        title: '',
        amount: '',
        paidBy: '',
        participants: DEFAULT_PARTICIPANTS,
        category: form.category,
      })
      setModalOpen(false)
    } catch (err) {
      setError(shortErr(err))
    } finally {
      await refresh(budgetNum)
      setBusy(null)
    }
  }

  const handleDelete = async (id) => {
    setBusy(`del:${id}`)
    try {
      const { deleted } = await normalizeDeleteResult(await SplitGuardService.deleteExpense(id))
      setNotice(deleted ? 'Expense deleted' : 'Expense not found')
    } catch (err) {
      setError(shortErr(err))
    } finally {
      await refresh(budgetNum)
      setBusy(null)
    }
  }

  /* ---------------- derived view models ---------------- */

  const balanceEntries = Object.entries(balances).sort((a, b) => b[1] - a[1])

  const categoryTotals = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = 0
    return acc
  }, {})
  const categoryCounts = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = 0
    return acc
  }, {})
  expenses.forEach((e) => {
    const cat = normalizeCategory(e.category)
    categoryTotals[cat] += Number(e.amount) || 0
    categoryCounts[cat] += 1
  })
  const totalCategorySpend = Object.values(categoryTotals).reduce((sum, v) => sum + v, 0)
  const categoryBreakdown = CATEGORIES.map((cat) => {
    const amount = categoryTotals[cat]
    const percent = totalCategorySpend > 0 ? Math.round((amount / totalCategorySpend) * 100) : 0
    return { category: cat, amount, percent, count: categoryCounts[cat] }
  })
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount)

  const sortedExpenses = [...expenses].sort(
    (a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0),
  )

  const recentExpenses = sortedExpenses.slice(0, 5)

  const q = searchQuery.trim().toLowerCase()
  const filteredExpenses = sortedExpenses.filter((e) => {
    const catMatch = categoryFilter === 'All' || normalizeCategory(e.category) === categoryFilter
    if (!catMatch) return false
    if (!q) return true
    const inTitle = String(e.title || '').toLowerCase().includes(q)
    const inPaidBy = String(e.paidBy || '').toLowerCase().includes(q)
    const inPart = (Array.isArray(e.participants) ? e.participants : []).some((p) =>
      String(p).toLowerCase().includes(q),
    )
    return inTitle || inPaidBy || inPart
  })

  const highestCategory = categoryBreakdown[0] || null
  const avgExpense = expenses.length > 0 ? totalSpend / expenses.length : 0
  const qaResult = queryPolicyAndLedger(qaQuestion, summary, budgetNum)

  const handleQaSubmit = (e) => {
    e.preventDefault()
    const next = qaInput.trim()
    if (!next) return
    setQaQuestion(next)
  }

  const handleQuickPrompt = (prompt) => {
    setQaInput(prompt)
    setQaQuestion(prompt)
  }

  const handleCopyPlan = async () => {
    if (!settlements.length) return
    const text = settlements
      .map((s) => `${s.from} → ${s.to}: ${formatMoney(s.amount)}`)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedPlan(true)
      setTimeout(() => setCopiedPlan(false), 2000)
    } catch {
      setError('Could not copy to clipboard')
    }
  }

  const setField = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  /* ---------------- UI ---------------- */

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <span className="logo-wrap"><img src="/logo.png" alt="ClearSplit logo" className="logo-img" /></span>
            <div className="brand-text">
              <h1>ClearSplit</h1>
              <span className="badge">Graftcode RPC • Zero REST</span>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Primary views">
            {[
              { id: 'overview', label: 'Overview' },
              { id: 'transactions', label: 'Transactions' },
              { id: 'analytics', label: 'Analytics' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${activeTab === tab.id ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="topbar-actions">
          <span className={`conn conn--${conn}`}>
            <span className="conn-dot" />
            {conn === 'live'
              ? 'Gateway live'
              : conn === 'offline'
                ? 'offline'
                : wakingUp
                  ? 'Waking up Gateway… (retrying)'
                  : 'Connecting…'}
          </span>
          <button className="btn btn--ghost" onClick={handleSeed} disabled={!!busy}>
            {busy === 'seed' ? 'Seeding…' : 'Seed Demo'}
          </button>
          <button className="btn btn--ghost btn--danger-text" onClick={handleClear} disabled={!!busy}>
            {busy === 'clear' ? 'Clearing…' : 'Clear'}
          </button>
          <button
            type="button"
            className="btn btn--amber"
            onClick={() => setModalOpen(true)}
            disabled={!!busy}
          >
            + Add Expense
          </button>
        </div>
      </header>

      <main className="content">
        {/* ================= VIEW 1: OVERVIEW ================= */}
        {activeTab === 'overview' && (
          <>
            {/* Top Row: Budget & Spend Summary + Split & Settlement Summary */}
            <div className="overview-grid">
              <section className="card panel">
                <div className="panel-head">
                  <h2>Budget &amp; Spend Summary</h2>
                  <span className="chip num">{expenses.length} entries</span>
                </div>

                <div className="spend-summary-row">
                  <div className="spend-block">
                    <span className="field-label">Total Spend</span>
                    <span className="spend-hero num">{formatMoney(totalSpend)}</span>
                  </div>
                  <div className="spend-block">
                    <span className="field-label">Monthly Budget</span>
                    <div className="budget-input">
                      <span className="rupee">₹</span>
                      <input
                        type="number"
                        min="1"
                        step="100"
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                        aria-label="Monthly budget"
                      />
                    </div>
                  </div>
                </div>

                <div className="budget-meter">
                  <div className="budget-meter-meta">
                    <span className={`num tone-${barTone}`}>{budgetPercent}% used</span>
                    <span className="num muted">
                      {formatMoney(totalSpend)} / {formatMoney(budgetNum)}
                    </span>
                  </div>
                  <div className="progress">
                    <div
                      className={`progress-fill fill-${barTone}`}
                      style={{ width: `${Math.min(Math.max(budgetPercent, 0), 100)}%` }}
                    />
                  </div>
                </div>

                {/* Compact Alerts Strip */}
                {allAlerts.length === 0 ? (
                  <div className="alerts-clear" aria-label="Smart Alerts status">
                    <span className="alerts-clear-dot" />
                    <span>All clear — no duplicate, spike, or budget alerts</span>
                  </div>
                ) : (
                  <ul className="alerts" aria-label="Smart Alerts">
                    {allAlerts.map((a, i) => (
                      <li
                        key={a.key ?? `a-${i}`}
                        className={`alert alert--${slug(a.type)} ${a.level === 'critical' ? 'alert--critical' : ''}`}
                      >
                        <span className="alert-tag">{String(a.type || 'info').toUpperCase()}</span>
                        <span className="alert-msg">{a.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card panel">
                <div className="panel-head">
                  <h2>Split &amp; Settlement Summary</h2>
                  {settlements.length > 0 && (
                    <button
                      type="button"
                      className={`btn btn--xs ${copiedPlan ? 'btn--copied' : 'btn--ghost'}`}
                      onClick={handleCopyPlan}
                    >
                      {copiedPlan ? 'Copied' : 'Copy Settlement Plan'}
                    </button>
                  )}
                </div>

                {balanceEntries.length === 0 ? (
                  <p className="empty">No balances yet — seed demo data or add an expense.</p>
                ) : (
                  <div className="balances">
                    {balanceEntries.map(([name, amt]) => {
                      const v = Number(amt) || 0
                      const toneClass = v > 0.009 ? 'pos' : v < -0.009 ? 'neg' : 'flat'
                      return (
                        <div className="balance-row" key={name}>
                          <span className={`avatar avatar--${avatarTone(name)}`}>{initials(name)}</span>
                          <span className="balance-name">{name}</span>
                          <span className={`balance-amt num ${toneClass}`}>
                            {v > 0.009 ? 'is owed ' : v < -0.009 ? 'owes ' : 'settled '}
                            {formatMoney(Math.abs(v))}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="sub-label">Who Owes Whom</div>
                {settlements.length === 0 ? (
                  <p className="empty">All settled up — no transfers needed.</p>
                ) : (
                  <div className="settlements">
                    {settlements.map((s, i) => (
                      <div className="settle-card" key={`s-${i}`}>
                        <span className="settle-from">{s.from}</span>
                        <span className="settle-arrow" aria-hidden="true">→</span>
                        <span className="settle-to">{s.to}</span>
                        <span className="settle-amt num">{formatMoney(s.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Middle Row: Expense Category Ranking + Expense Trends */}
            <div className="overview-grid">
              <section className="card panel">
                <div className="panel-head">
                  <h2>Expense Category Ranking</h2>
                  <span className="chip num">{categoryBreakdown.length} active</span>
                </div>

                {categoryBreakdown.length === 0 ? (
                  <p className="empty">No expenses logged yet.</p>
                ) : (
                  <div className="ranking-list">
                    {categoryBreakdown.map((item, idx) => (
                      <div className="ranking-row" key={item.category}>
                        <div className="ranking-top">
                          <span className="ranking-cat">
                            <span
                              className="cat-dot"
                              style={{ background: CATEGORY_COLORS[item.category] }}
                            />
                            {item.category}
                          </span>
                          <span className="ranking-vals num">
                            <strong>{formatMoney(item.amount)}</strong>
                            <span className="muted"> · {item.percent}%</span>
                          </span>
                        </div>
                        <div className="ranking-track">
                          <div
                            className={`ranking-fill ${idx === 0 ? 'is-coral' : 'is-amber'}`}
                            style={{ width: `${Math.max(item.percent, 3)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="card panel">
                <div className="panel-head">
                  <h2>Expense Trends</h2>
                  <span className="chip num">{formatMoney(totalSpend)}</span>
                </div>
                <ExpenseTrendChart expenses={expenses} />
              </section>
            </div>

            {/* Policy & Ledger Q&A (Local RAG over live Graftcode data) */}
            <section className="card panel qa-panel">
              <div className="panel-head panel-head--wrap">
                <div className="panel-title-group">
                  <h2>Ask ClearSplit (Policy &amp; Ledger Q&amp;A)</h2>
                  <span className="chip">Local RAG</span>
                </div>
                <div className="filter-pills" aria-label="Quick policy prompts">
                  {[
                    'Any policy violations?',
                    'Who owes whom right now?',
                    'Check food & duplicate spend',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className={`filter-pill ${qaQuestion === prompt ? 'is-active' : ''}`}
                      onClick={() => handleQuickPrompt(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>

              <form className="qa-form" onSubmit={handleQaSubmit}>
                <input
                  type="text"
                  className="qa-input"
                  placeholder="Ask about travel caps, meal limits, duplicates, or who owes whom…"
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  aria-label="Ask policy and ledger question"
                />
                <button type="submit" className="btn btn--amber">
                  Ask
                </button>
              </form>

              <div className="qa-answer num">{qaResult.answer}</div>

              <div className="qa-sources">
                <span className="field-label">Retrieved Sources</span>
                <div className="qa-source-pills">
                  {qaResult.retrievedPolicies.map((pol) => (
                    <span key={pol.id} className="qa-source-pill qa-source-pill--pol" title={pol.text}>
                      <strong>{pol.id}</strong> {pol.title}
                    </span>
                  ))}
                  {qaResult.matchedExpenses.map((exp) => (
                    <span key={exp.id} className="qa-source-pill num">
                      {exp.title} · {formatMoney(exp.amount)}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            {/* Bottom Preview: Recent 5 Transactions */}
            <section className="card panel">
              <div className="panel-head">
                <h2>Recent Transactions</h2>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setActiveTab('transactions')}
                >
                  View all →
                </button>
              </div>

              {recentExpenses.length === 0 ? (
                <p className="empty">Nothing here yet — click “+ Add Expense” or “Seed Demo”.</p>
              ) : (
                <div className="table-wrap">
                  <table className="ledger-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Category</th>
                        <th>Title</th>
                        <th>Paid By</th>
                        <th>Split With</th>
                        <th className="th-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentExpenses.map((e) => {
                        const participants = Array.isArray(e.participants) ? e.participants : []
                        const perPerson = (Number(e.amount) || 0) / Math.max(participants.length, 1)
                        return (
                          <tr key={e.id}>
                            <td className="td-muted">{formatTimestamp(e.timestamp)}</td>
                            <td>
                              <span className={`pill pill--${slug(normalizeCategory(e.category))}`}>
                                {e.category}
                              </span>
                            </td>
                            <td className="td-strong">{e.title}</td>
                            <td>{e.paidBy}</td>
                            <td className="td-muted">
                              {participants.join(', ')}{' '}
                              <span className="split-tag num">({formatMoney(perPerson)}/p)</span>
                            </td>
                            <td className="td-amt num">{formatMoney(e.amount)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {/* ================= VIEW 2: TRANSACTIONS ================= */}
        {activeTab === 'transactions' && (
          <section className="card panel">
            <div className="panel-head panel-head--wrap">
              <div className="panel-title-group">
                <h2>Transaction Ledger</h2>
                <span className="chip num">{filteredExpenses.length}</span>
              </div>

              <div className="ledger-controls">
                <input
                  type="search"
                  className="search-input"
                  placeholder="Search title, payer, or participant…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search transactions"
                />
                <div className="filter-pills" role="tablist" aria-label="Filter by category">
                  {FILTER_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter === cat}
                      className={`filter-pill ${categoryFilter === cat ? 'is-active' : ''}`}
                      onClick={() => setCategoryFilter(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredExpenses.length === 0 ? (
              <p className="empty">
                {expenses.length === 0
                  ? 'No transactions logged yet.'
                  : 'No matching transactions for the current filter.'}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="ledger-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Category</th>
                      <th>Title</th>
                      <th>Paid By</th>
                      <th>Split With</th>
                      <th className="th-right">Amount</th>
                      <th className="th-action" aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredExpenses.map((e) => {
                      const participants = Array.isArray(e.participants) ? e.participants : []
                      const perPerson = (Number(e.amount) || 0) / Math.max(participants.length, 1)
                      return (
                        <tr key={e.id}>
                          <td className="td-muted">{formatTimestamp(e.timestamp)}</td>
                          <td>
                            <span className={`pill pill--${slug(normalizeCategory(e.category))}`}>
                              {e.category}
                            </span>
                          </td>
                          <td className="td-strong">{e.title}</td>
                          <td>{e.paidBy}</td>
                          <td className="td-muted">
                            {participants.join(', ')}{' '}
                            <span className="split-tag num">({formatMoney(perPerson)}/p)</span>
                          </td>
                          <td className="td-amt num">{formatMoney(e.amount)}</td>
                          <td className="td-action">
                            <button
                              type="button"
                              className="btn btn--icon"
                              onClick={() => handleDelete(e.id)}
                              disabled={!!busy}
                              title="Delete expense"
                              aria-label={`Delete ${e.title}`}
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* ================= VIEW 3: ANALYTICS ================= */}
        {activeTab === 'analytics' && (
          <div className="analytics-grid">
            <aside className="card panel analytics-side">
              <div className="panel-head">
                <h2>Summary Stats</h2>
              </div>

              <div className="stat-list">
                <div className="stat-item">
                  <span className="field-label">Total Transactions</span>
                  <span className="stat-val num">{expenses.length}</span>
                </div>
                <div className="stat-item">
                  <span className="field-label">Average Expense</span>
                  <span className="stat-val num">{formatMoney(avgExpense)}</span>
                </div>
                <div className="stat-item">
                  <span className="field-label">Highest Category</span>
                  <span className="stat-val">
                    {highestCategory ? (
                      <>
                        {highestCategory.category}{' '}
                        <span className="muted num">({highestCategory.percent}%)</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </span>
                </div>
              </div>

              <div className="sub-label">Highlight Category</div>
              <div className="cat-selector">
                {categoryBreakdown.length === 0 ? (
                  <p className="empty">No categories yet.</p>
                ) : (
                  categoryBreakdown.map((item) => (
                    <button
                      key={item.category}
                      type="button"
                      className={`cat-select-btn ${hoveredCat === item.category ? 'is-active' : ''}`}
                      onMouseEnter={() => setHoveredCat(item.category)}
                      onMouseLeave={() => setHoveredCat(null)}
                      onClick={() =>
                        setHoveredCat((prev) => (prev === item.category ? null : item.category))
                      }
                    >
                      <span className="ranking-cat">
                        <span
                          className="cat-dot"
                          style={{ background: CATEGORY_COLORS[item.category] }}
                        />
                        {item.category}
                      </span>
                      <span className="num muted">{item.count}x</span>
                    </button>
                  ))
                )}
              </div>
            </aside>

            <section className="card panel">
              <div className="panel-head">
                <h2>Category Spend Distribution</h2>
                <span className="chip num">{formatMoney(totalSpend)}</span>
              </div>

              <div className="analytics-main">
                <CategoryDonutChart
                  breakdown={categoryBreakdown}
                  totalSpend={totalSpend}
                  hoveredCat={hoveredCat}
                  onHover={setHoveredCat}
                />

                {categoryBreakdown.length > 0 && (
                  <div className="table-wrap analytics-table-wrap">
                    <table className="ledger-table">
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th className="th-right">Entries</th>
                          <th className="th-right">Amount</th>
                          <th className="th-right">Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categoryBreakdown.map((item) => (
                          <tr
                            key={item.category}
                            className={hoveredCat === item.category ? 'row-highlight' : ''}
                            onMouseEnter={() => setHoveredCat(item.category)}
                            onMouseLeave={() => setHoveredCat(null)}
                          >
                            <td>
                              <span className="ranking-cat">
                                <span
                                  className="cat-dot"
                                  style={{ background: CATEGORY_COLORS[item.category] }}
                                />
                                <span className="td-strong">{item.category}</span>
                              </span>
                            </td>
                            <td className="td-right num muted">{item.count}</td>
                            <td className="td-right td-strong num">{formatMoney(item.amount)}</td>
                            <td className="td-right num">{item.percent}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        <footer className="foot">
          React → Graftcode Gateway → Node.js · zero REST endpoints · zero <code>fetch()</code> calls
        </footer>
      </main>

      {/* ================= ADD EXPENSE MODAL ================= */}
      {modalOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false)
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-expense-title"
        >
          <form className="modal-card" onSubmit={handleAdd}>
            <div className="modal-head">
              <h2 id="add-expense-title">Add Expense</h2>
              <button
                type="button"
                className="btn btn--icon"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <div className="amount-hero">
              <span className="amount-hero-label">Expense Amount</span>
              <div className="amount-hero-input">
                <span className="amount-hero-rupee">₹</span>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="0.00"
                  value={form.amount}
                  onChange={setField('amount')}
                  autoFocus
                />
              </div>
            </div>

            <div className="modal-body">
              <label className="field">
                <span>Title</span>
                <input
                  type="text"
                  placeholder="Team dinner at Pasta House"
                  value={form.title}
                  onChange={setField('title')}
                />
              </label>

              <div className="form-row">
                <label className="field">
                  <span>Category</span>
                  <select value={form.category} onChange={setField('category')}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Paid By</span>
                  <input
                    type="text"
                    placeholder="Aarav"
                    value={form.paidBy}
                    onChange={setField('paidBy')}
                  />
                </label>
              </div>

              <label className="field">
                <span>
                  Participants <em className="hint">comma-separated</em>
                </span>
                <input
                  type="text"
                  placeholder="Aarav, Priya, Rohan"
                  value={form.participants}
                  onChange={setField('participants')}
                />
              </label>
            </div>

            <div className="modal-foot">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--amber" disabled={!!busy}>
                {busy === 'add' ? 'Adding via Graftcode…' : 'Add Expense'}
              </button>
            </div>
          </form>
        </div>
      )}

      {notice && <div className="toast toast--ok">{notice}</div>}
      {error && <div className="toast toast--err">{error}</div>}
    </div>
  )
}
