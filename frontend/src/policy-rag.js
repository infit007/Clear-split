/* Local Policy & Ledger RAG over live Graftcode summary data.
 * Zero external APIs, zero fetch(), zero hallucinated numbers. */

export const POLICY_RULES = [
  {
    id: 'POL-01',
    title: 'Travel Cap',
    category: 'Travel',
    limit: 1500,
    text: 'Single cab/local travel expense should stay within ₹1,500; higher amounts require review.',
    keywords: ['travel', 'cab', 'uber', 'taxi', 'airport', 'commute', 'ride', 'flight', 'train'],
  },
  {
    id: 'POL-02',
    title: 'Group Meal Cap',
    category: 'Food',
    limit: 2500,
    text: 'Group meal cap is ₹2,500 per bill unless split across 4+ participants.',
    keywords: ['food', 'meal', 'dinner', 'lunch', 'breakfast', 'coffee', 'restaurant', 'groceries'],
  },
  {
    id: 'POL-03',
    title: 'Duplicate Guard',
    category: 'Duplicate',
    limit: null,
    text: 'Same amount + category within 24 hours triggers a duplicate-charge audit.',
    keywords: ['duplicate', 'repeat', 'twice', 'double', 'audit', 'same', '24h'],
  },
  {
    id: 'POL-04',
    title: 'Budget Spike',
    category: 'Budget',
    limit: null,
    text: 'Any single expense >40% of monthly budget or total spend ≥80% triggers a budget warning.',
    keywords: ['budget', 'spike', 'limit', 'warn', 'warning', 'over', 'percent', 'spend', 'threshold'],
  },
  {
    id: 'POL-05',
    title: 'Settlement Rule',
    category: 'Settlement',
    limit: null,
    text: 'Settle net balances largest-creditor-first using simplified transfers.',
    keywords: ['settlement', 'settle', 'owe', 'owes', 'split', 'pay', 'balance', 'creditor', 'transfer'],
  },
]

const SYNONYMS = {
  cab: ['travel'],
  uber: ['travel'],
  taxi: ['travel'],
  ola: ['travel'],
  airport: ['travel'],
  flight: ['travel'],
  train: ['travel'],
  commute: ['travel'],
  dinner: ['food'],
  lunch: ['food'],
  breakfast: ['food'],
  meal: ['food'],
  meals: ['food'],
  coffee: ['food'],
  groceries: ['food'],
  restaurant: ['food'],
  owe: ['settlement'],
  owes: ['settlement'],
  settle: ['settlement'],
  settlement: ['settlement'],
  split: ['settlement'],
  pay: ['settlement'],
  transfer: ['settlement'],
  balance: ['settlement'],
  balances: ['settlement'],
  who: ['settlement'],
  duplicate: ['duplicate', 'alert'],
  repeat: ['duplicate', 'alert'],
  twice: ['duplicate', 'alert'],
  double: ['duplicate', 'alert'],
  spike: ['budget', 'alert'],
  alert: ['budget', 'duplicate', 'alert'],
  alerts: ['budget', 'duplicate', 'alert'],
  budget: ['budget', 'alert'],
  violation: ['violation', 'duplicate', 'budget', 'travel', 'food'],
  violations: ['violation', 'duplicate', 'budget', 'travel', 'food'],
  policy: ['violation', 'travel', 'food', 'duplicate', 'budget'],
  check: ['violation', 'duplicate', 'budget'],
}

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const fmt = (n) => `₹${inr.format(Number(n) || 0)}`

function tokenize(text) {
  const base = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  const expanded = new Set(base)
  for (const tok of base) {
    const syns = SYNONYMS[tok]
    if (syns) {
      for (const s of syns) expanded.add(s)
    }
  }
  return Array.from(expanded)
}

function detectViolations(expenses, totalSpend, budgetNum) {
  const violations = []
  const list = Array.isArray(expenses) ? expenses : []
  const budget = Number(budgetNum) > 0 ? Number(budgetNum) : 10000
  const spend = Number(totalSpend) || 0
  const budgetPct = budget > 0 ? Math.round((spend / budget) * 10000) / 100 : 0

  for (const e of list) {
    const amt = Number(e.amount) || 0
    const cat = String(e.category || '').trim()
    const catLower = cat.toLowerCase()
    const parts = Array.isArray(e.participants) ? e.participants : []

    if (catLower === 'travel' && amt > 1500) {
      violations.push({
        policyId: 'POL-01',
        expenseId: e.id,
        title: e.title,
        amount: amt,
        detail: `${e.title} (${fmt(amt)}) exceeds the ₹1,500 Travel cap.`,
      })
    }

    if (catLower === 'food' && amt > 2500 && parts.length < 4) {
      violations.push({
        policyId: 'POL-02',
        expenseId: e.id,
        title: e.title,
        amount: amt,
        detail: `${e.title} (${fmt(amt)}) exceeds the ₹2,500 Food cap with ${parts.length} participant${parts.length === 1 ? '' : 's'} (<4).`,
      })
    }

    if (amt > budget * 0.4) {
      violations.push({
        policyId: 'POL-04',
        expenseId: e.id,
        title: e.title,
        amount: amt,
        detail: `${e.title} (${fmt(amt)}) is >40% of the ${fmt(budget)} monthly budget.`,
      })
    }
  }

  // POL-03: Duplicate check (same rounded amount + same category within 24h)
  const seenPairs = new Set()
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i]
      const b = list[j]
      const amtA = Math.round((Number(a.amount) || 0) * 100)
      const amtB = Math.round((Number(b.amount) || 0) * 100)
      const catA = String(a.category || '').toLowerCase()
      const catB = String(b.category || '').toLowerCase()
      if (amtA === amtB && catA === catB) {
        const tA = new Date(a.timestamp || 0).getTime()
        const tB = new Date(b.timestamp || 0).getTime()
        if (Math.abs(tA - tB) <= 24 * 60 * 60 * 1000) {
          const key = `${amtA}:${catA}`
          if (!seenPairs.has(key)) {
            seenPairs.add(key)
            violations.push({
              policyId: 'POL-03',
              expenseId: b.id,
              title: b.title,
              amount: Number(b.amount) || 0,
              detail: `Duplicate ${a.category} charge of ${fmt(a.amount)} within 24h ("${a.title}" & "${b.title}").`,
            })
          }
        }
      }
    }
  }

  if (budgetPct >= 80) {
    violations.push({
      policyId: 'POL-04',
      expenseId: null,
      title: 'Monthly Budget',
      amount: spend,
      detail: `Total spend ${fmt(spend)} is at ${budgetPct}% of ${fmt(budget)} budget (≥80% threshold).`,
    })
  }

  return violations
}

export function queryPolicyAndLedger(question, summary, budgetNum) {
  const safeSummary = summary || {}
  const expenses = Array.isArray(safeSummary.expenses) ? safeSummary.expenses : []
  const settlements = Array.isArray(safeSummary.settlements) ? safeSummary.settlements : []
  const balances =
    safeSummary.balances && typeof safeSummary.balances === 'object' ? safeSummary.balances : {}
  const totalSpend = Number(safeSummary.totalSpend) || 0
  const budget = Number(budgetNum) > 0 ? Number(budgetNum) : Number(safeSummary.monthlyBudget) || 10000
  const budgetPct = budget > 0 ? Math.round((totalSpend / budget) * 10000) / 100 : 0

  const tokens = tokenize(question)
  const violations = detectViolations(expenses, totalSpend, budget)

  // Score policies
  const scoredPolicies = POLICY_RULES.map((pol) => {
    const hay = `${pol.id} ${pol.title} ${pol.category} ${pol.text} ${pol.keywords.join(' ')}`.toLowerCase()
    let score = 0
    for (const tok of tokens) {
      if (pol.keywords.includes(tok)) score += 3
      else if (hay.includes(tok)) score += 1
    }
    if (tokens.includes('violation') && violations.some((v) => v.policyId === pol.id)) {
      score += 2
    }
    return { pol, score }
  }).sort((a, b) => b.score - a.score)

  const topPolicies = scoredPolicies.filter((s) => s.score > 0).slice(0, 3)
  const retrievedPolicies = (
    topPolicies.length >= 2 ? topPolicies : scoredPolicies.slice(0, 2)
  ).map((s) => s.pol)

  // Score & retrieve matching expenses
  const scoredExpenses = expenses.map((e) => {
    const parts = Array.isArray(e.participants) ? e.participants.join(' ') : ''
    const hay = `${e.title} ${e.category} ${e.paidBy} ${parts}`.toLowerCase()
    let score = 0
    for (const tok of tokens) {
      if (String(e.category || '').toLowerCase() === tok) score += 3
      else if (hay.includes(tok)) score += 2
    }
    if (tokens.includes('violation') && violations.some((v) => v.expenseId === e.id)) {
      score += 2
    }
    return { e, score }
  })

  let matchedExpenses = scoredExpenses
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((s) => s.e)

  if (matchedExpenses.length === 0 && expenses.length > 0) {
    matchedExpenses = [...expenses]
      .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
      .slice(0, 3)
  }

  // Build concise grounded answer
  const wantsSettlement = tokens.includes('settlement')
  const wantsViolation = tokens.includes('violation') || tokens.includes('alert')
  const wantsFood = tokens.includes('food')
  const wantsTravel = tokens.includes('travel')
  const wantsDuplicate = tokens.includes('duplicate')

  const parts = []

  if (expenses.length === 0) {
    parts.push('No expenses are currently logged in the ledger.')
  } else if (wantsSettlement && !wantsViolation && !wantsFood && !wantsTravel) {
    if (settlements.length === 0) {
      parts.push(`All ${Object.keys(balances).length} participants are settled up across ${fmt(totalSpend)} total spend.`)
    } else {
      const transfers = settlements.map((s) => `${s.from} → ${s.to} ${fmt(s.amount)}`).join('; ')
      parts.push(`${settlements.length} simplified transfer${settlements.length === 1 ? '' : 's'} needed (POL-05): ${transfers}.`)
    }
  } else if (wantsFood || wantsDuplicate || wantsTravel) {
    const scoped = matchedExpenses
    const scopedTotal = scoped.reduce((sum, x) => sum + (Number(x.amount) || 0), 0)
    const relevantViolations = violations.filter((v) =>
      retrievedPolicies.some((p) => p.id === v.policyId),
    )
    if (scoped.length > 0) {
      parts.push(
        `Matched ${scoped.length} expense${scoped.length === 1 ? '' : 's'} totaling ${fmt(scopedTotal)} (${scoped.map((x) => `${x.title}: ${fmt(x.amount)}`).join(', ')}).`,
      )
    }
    if (relevantViolations.length > 0) {
      parts.push(
        `${relevantViolations.length} policy flag${relevantViolations.length === 1 ? '' : 's'}: ${relevantViolations.map((v) => `[${v.policyId}] ${v.detail}`).join(' ')}`,
      )
    } else {
      parts.push('No policy violations found for those rules against the current ledger.')
    }
  } else if (wantsViolation) {
    if (violations.length === 0) {
      parts.push(
        `All clear across ${expenses.length} expenses (${fmt(totalSpend)} spent, ${budgetPct}% of ${fmt(budget)} budget) — 0 policy violations.`,
      )
    } else {
      parts.push(
        `Found ${violations.length} policy flag${violations.length === 1 ? '' : 's'} across ${expenses.length} expenses (${fmt(totalSpend)} spent, ${budgetPct}% of ${fmt(budget)}): ${violations.map((v) => `[${v.policyId}] ${v.detail}`).join(' ')}`,
      )
    }
  } else {
    parts.push(
      `Ledger has ${expenses.length} expenses totaling ${fmt(totalSpend)} (${budgetPct}% of ${fmt(budget)} budget).`,
    )
    if (violations.length > 0) {
      parts.push(`${violations.length} policy flag${violations.length === 1 ? '' : 's'}: ${violations[0].detail}`)
    }
    if (settlements.length > 0) {
      parts.push(
        `Pending settlements: ${settlements.map((s) => `${s.from} → ${s.to} ${fmt(s.amount)}`).join('; ')}.`,
      )
    }
  }

  return {
    answer: parts.join(' '),
    retrievedPolicies,
    matchedExpenses,
    violations,
  }
}
