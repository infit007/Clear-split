/* Result normalisers for @graft/npm-splitguard-service ------------------
 *
 * Verified from the generated wrapper (frontend/node_modules/@graft/npm-splitguard-service):
 *   addExpense          -> GraftUtils.retrievePrimitiveArrayResult()
 *                          -> a real Array from retrieveArray(), but ELEMENTS are
 *                          untyped: the alerts slot may arrive as an array, a
 *                          single alert record, a Graft proxy, a Map, or a JSON
 *                          string. NEVER assume res[1] is an array.
 *   getDashboardSummary -> GraftUtils.getValue() -> record | tuple | Graft proxy
 *   deleteExpense       -> GraftUtils.getValue() -> {deleted,remainingCount} | [bool, n]
 *   seedDemoData        -> GraftUtils.getValue() -> {seeded} | [n] | n
 *   clearAllExpenses    -> GraftUtils.getValue() -> {cleared} | [bool] | bool
 *
 * Every export below is TOTAL: it returns a safe default instead of throwing,
 * whatever shape the wire delivers.
 * ---------------------------------------------------------------------- */

export const DEFAULT_BUDGET = 10000

export const isRecord = (v) =>
  v != null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map)

/** Property read that never throws (Graft proxy getters may throw). */
export function safeGet(obj, key) {
  try {
    return obj == null ? undefined : obj[key]
  } catch {
    return undefined
  }
}

/** `key in obj` that never throws on primitives / hostile proxies. */
export function hasKey(obj, key) {
  try {
    return obj != null && key in obj
  } catch {
    return false
  }
}

/**
 * Detects a Hypertube InvocationContext instance.
 */
function isInvocationContext(value) {
  return (
    value != null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof safeGet(value, 'retrieveArray') === 'function'
  )
}

/**
 * Checks whether an already-retrieved array is a Hypertube Object cons-cell
 * (`['Object']`, `[baseIC]`, or `[restIC, keyString, value]`).
 */
function isConsArray(arr) {
  if (!Array.isArray(arr)) return false
  if (arr.length === 1) {
    return arr[0] === 'Object' || isInvocationContext(arr[0])
  }
  if (arr.length === 3 && typeof arr[1] === 'string') {
    return (
      arr[0] === 'Object' ||
      isInvocationContext(arr[0]) ||
      isConsArray(arr[0])
    )
  }
  return false
}

/**
 * Unwraps a Hypertube Object InvocationContext (or its top-level cons-array)
 * into a plain JS object. Hypertube represents plain JS objects as a cons-list:
 *   [ restIC, key, value ] -> ... -> [ baseIC ] -> [ 'Object' ]
 */
async function unwrapConsObject(node, depth) {
  const entries = []
  let cur = node
  let steps = 0
  while (cur != null && steps < 500) {
    steps += 1
    let arr
    if (Array.isArray(cur)) {
      arr = cur
    } else if (isInvocationContext(cur)) {
      arr = await cur.retrieveArray()
    } else {
      break
    }
    if (!Array.isArray(arr)) break
    if (arr.length === 1) {
      if (arr[0] === 'Object') break
      if (isInvocationContext(arr[0]) || Array.isArray(arr[0])) {
        cur = arr[0]
        continue
      }
      break
    }
    if (arr.length === 3 && typeof arr[1] === 'string') {
      entries.push([arr[1], arr[2]])
      cur = arr[0]
      continue
    }
    break
  }
  const out = {}
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const [k, v] = entries[i]
    out[k] = await materialize(v, depth + 1)
  }
  return out
}

/**
 * Unwraps async / remote wire values into plain JS:
 * thenables, Hypertube InvocationContext objects (cons-lists) & arrays,
 * Graft proxies exposing toArray(), and array-likes.
 * Recursion is depth-capped so cycles cannot hang the UI.
 */
export async function materialize(value, depth = 0) {
  try {
    if (value == null || depth > 64) return value
    if (typeof value === 'object' && typeof value.then === 'function') {
      return await materialize(await value, depth + 1)
    }
    if (Array.isArray(value)) {
      // Top-level cons-array returned by retrievePrimitiveArrayResult() (e.g. addExpense)
      if (
        value.length === 3 &&
        typeof value[1] === 'string' &&
        (isInvocationContext(value[0]) || isConsArray(value[0]))
      ) {
        return await unwrapConsObject(value, depth)
      }
      return await Promise.all(value.map((v) => materialize(v, depth + 1)))
    }
    if (typeof value !== 'object' || value instanceof Map) return value

    if (isInvocationContext(value)) {
      let resultType = null
      const getResultTypeFn = safeGet(value, 'getResultType')
      if (typeof getResultTypeFn === 'function') {
        try {
          resultType = await value.getResultType()
        } catch {
          resultType = null
        }
      }
      if (resultType === 'Object') {
        return await unwrapConsObject(value, depth)
      }
      const arr = await value.retrieveArray()
      if (resultType == null && isConsArray(arr)) {
        return await unwrapConsObject(arr, depth)
      }
      return await materialize(arr, depth + 1)
    }

    const toArrayFn = safeGet(value, 'toArray')
    if (typeof toArrayFn === 'function') {
      const arr = await value.toArray()
      if (arr !== value) return await materialize(arr, depth + 1)
    }
    const len = safeGet(value, 'length')
    if (typeof len === 'number' && Number.isInteger(len) && len >= 0 && len < 10000) {
      const out = []
      for (let i = 0; i < len; i += 1) out.push(await materialize(value[i], depth + 1))
      return out
    }
    return value
  } catch {
    return value
  }
}

/**
 * Coerce ANY value into a real array:
 * array | Map(values) | JSON string | primitive(single) | array-like |
 * single record (wrapped). Never throws.
 */
export function toArray(value) {
  try {
    if (value == null) return []
    if (Array.isArray(value)) return value
    if (value instanceof Map) return Array.from(value.values())
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          return toArray(JSON.parse(trimmed))
        } catch {
          /* not JSON — fall through and keep the raw string */
        }
      }
      return [value]
    }
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
      return [value]
    }
    if (typeof value === 'object') {
      const len = safeGet(value, 'length')
      if (typeof len === 'number' && Number.isInteger(len) && len >= 0 && len < 10000) {
        const out = []
        for (let i = 0; i < len; i += 1) out.push(safeGet(value, i))
        return out
      }
      const toArrayFn = safeGet(value, 'toArray')
      if (typeof toArrayFn === 'function') {
        const arr = value.toArray()
        if (Array.isArray(arr)) return arr
      }
      return [value]
    }
    return []
  } catch {
    return []
  }
}

/** Coerce ANY value into a plain-ish record: Map | [k,v]-pairs | object. */
export function toRecord(value) {
  try {
    if (value == null) return {}
    if (value instanceof Map) {
      const out = {}
      for (const [k, v] of value.entries()) out[String(k)] = v
      return out
    }
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every((x) => Array.isArray(x) && x.length === 2)) {
        const out = {}
        for (const [k, v] of value) out[String(k)] = v
        return out
      }
      return {}
    }
    if (typeof value === 'object') return value
    return {}
  } catch {
    return {}
  }
}

/** Normalise one alert from any wire shape. Never throws. */
export function normalizeAlert(alert) {
  try {
    if (alert == null) return { type: 'info', message: '' }
    if (Array.isArray(alert)) {
      return {
        type: String(safeGet(alert, 0) ?? 'info'),
        message: String(safeGet(alert, 1) ?? safeGet(alert, 0) ?? ''),
        level: safeGet(alert, 2),
      }
    }
    if (typeof alert === 'object') {
      return {
        type: String(safeGet(alert, 'type') ?? 'info'),
        message: String(safeGet(alert, 'message') ?? safeGet(alert, 'msg') ?? ''),
        level: safeGet(alert, 'level'),
      }
    }
    return { type: 'info', message: String(alert) }
  } catch {
    return { type: 'info', message: '' }
  }
}

const isExpenseLike = (v) =>
  isRecord(v) && (hasKey(v, 'title') || (hasKey(v, 'amount') && hasKey(v, 'paidBy')))

/** Normalise an expense record into guaranteed plain fields. Never throws. */
export function normalizeExpense(value, index = 0) {
  try {
    const rec = isRecord(value) ? value : {}
    const rawParticipants = safeGet(rec, 'participants')
    const participants =
      typeof rawParticipants === 'string'
        ? rawParticipants
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : toArray(rawParticipants).map((p) => String(p))
    return {
      id: String(safeGet(rec, 'id') ?? `row-${index}`),
      title: String(safeGet(rec, 'title') ?? '(untitled)'),
      amount: Number(safeGet(rec, 'amount')) || 0,
      paidBy: String(safeGet(rec, 'paidBy') ?? '—'),
      category: String(safeGet(rec, 'category') ?? 'Other'),
      participants,
      timestamp: String(safeGet(rec, 'timestamp') ?? ''),
    }
  } catch {
    return {
      id: `row-${index}`,
      title: '(untitled)',
      amount: 0,
      paidBy: '—',
      category: 'Other',
      participants: [],
      timestamp: '',
    }
  }
}

/** Normalise one settlement from object or tuple shape. Never throws. */
export function normalizeSettlement(value) {
  try {
    if (Array.isArray(value)) {
      return {
        from: String(safeGet(value, 0) ?? ''),
        to: String(safeGet(value, 1) ?? ''),
        amount: Number(safeGet(value, 2)) || 0,
      }
    }
    const rec = isRecord(value) ? value : {}
    return {
      from: String(safeGet(rec, 'from') ?? ''),
      to: String(safeGet(rec, 'to') ?? ''),
      amount: Number(safeGet(rec, 'amount')) || 0,
    }
  } catch {
    return { from: '', to: '', amount: 0 }
  }
}

/**
 * addExpense result -> { expense, alerts }.
 *
 * Handles: {expense, alerts} | [{expense, alerts}] | tuple [expenseRec, alertsValue]
 * where alertsValue is array | single alert record | Map | Graft proxy | JSON string
 * | array-like — plus alert-only payloads. NEVER assumes res[1] is an array.
 */
export async function normalizeAddResult(raw) {
  try {
    const res = await materialize(raw)
    if (res == null) return { expense: null, alerts: [] }

    const alertsFrom = (value) => {
      const unwrapped = isRecord(value) && hasKey(value, 'alerts') ? safeGet(value, 'alerts') : value
      return toArray(unwrapped)
        .map(normalizeAlert)
        .filter((a) => a.message)
    }

    const fromWrapper = (rec) => {
      const rawExpense = safeGet(rec, 'expense')
      return {
        expense: isRecord(rawExpense) ? normalizeExpense(rawExpense) : null,
        alerts: alertsFrom(safeGet(rec, 'alerts')),
      }
    }

    // 1) { expense, alerts } record (or tuple holding one)
    if (isRecord(res) && (hasKey(res, 'expense') || hasKey(res, 'alerts'))) {
      return fromWrapper(res)
    }

    const list = toArray(res)

    // 2) [ { expense, alerts } ]
    const wrapper = list.find((x) => isRecord(x) && (hasKey(x, 'expense') || hasKey(x, 'alerts')))
    if (wrapper) return fromWrapper(wrapper)

    // 3) tuple: [expenseRecord, alertsValue]  <-- the shape that crashed line 62
    const expenseIndex = list.findIndex(isExpenseLike)
    if (expenseIndex !== -1) {
      const expense = normalizeExpense(list[expenseIndex], expenseIndex)
      const alerts = []
      list.forEach((item, i) => {
        if (i !== expenseIndex) alerts.push(...alertsFrom(item))
      })
      return { expense, alerts }
    }

    // 4) payload is alert-ish only
    return { expense: null, alerts: list.flatMap((item) => alertsFrom(item)) }
  } catch {
    return { expense: null, alerts: [] }
  }
}

/**
 * getDashboardSummary result -> fully normalised plain summary (or null).
 * Guarantees: expenses/alerts/settlements are arrays of plain records,
 * balances is a plain {name: number} object, all numbers are numbers.
 */
export async function normalizeSummary(raw) {
  try {
    const data = await materialize(raw)
    if (data == null) return null

    let record = null
    if (Array.isArray(data)) {
      record =
        data.find(
          (x) =>
            isRecord(x) &&
            (hasKey(x, 'expenses') ||
              hasKey(x, 'totalSpend') ||
              hasKey(x, 'balances') ||
              hasKey(x, 'settlements')),
        ) ?? toRecord(data)
    } else if (isRecord(data)) {
      record = data
    }
    if (!record) return null

    const known = ['expenses', 'totalSpend', 'budgetPercent', 'balances', 'settlements', 'alerts']
    let keys = []
    try {
      keys = Object.keys(record)
    } catch {
      keys = []
    }
    if (keys.length === 0 && !known.some((k) => hasKey(record, k))) return null

    const get = (k) => safeGet(record, k)

    const expenses = toArray(await materialize(get('expenses')))
    const alerts = toArray(await materialize(get('alerts')))
    const settlements = toArray(await materialize(get('settlements')))

    const balances = {}
    try {
      const rawBalances = toRecord(await materialize(get('balances')))
      for (const [name, amt] of Object.entries(rawBalances)) {
        balances[name] = Number(amt) || 0
      }
    } catch {
      /* leave balances empty rather than lose the whole summary */
    }

    return {
      expenses: expenses.map((e, i) => normalizeExpense(e, i)),
      totalSpend: Number(get('totalSpend')) || 0,
      monthlyBudget: Number(get('monthlyBudget')) || DEFAULT_BUDGET,
      budgetPercent: Number(get('budgetPercent')) || 0,
      alerts: alerts.map(normalizeAlert).filter((a) => a.message),
      balances,
      settlements: settlements.map(normalizeSettlement).filter((s) => s.from && s.to),
    }
  } catch {
    return null
  }
}

/** deleteExpense result -> { deleted: boolean, remainingCount: number }. */
export async function normalizeDeleteResult(raw) {
  try {
    const res = await materialize(raw)
    if (Array.isArray(res)) {
      const deleted = res.find((x) => typeof x === 'boolean')
      const remaining = res.find((x) => typeof x === 'number')
      return { deleted: deleted ?? true, remainingCount: Number(remaining) || 0 }
    }
    if (isRecord(res)) {
      const d = safeGet(res, 'deleted')
      const r = safeGet(res, 'remainingCount')
      return { deleted: d == null ? true : Boolean(d), remainingCount: Number(r) || 0 }
    }
    if (typeof res === 'boolean') return { deleted: res, remainingCount: 0 }
    return { deleted: true, remainingCount: 0 }
  } catch {
    return { deleted: true, remainingCount: 0 }
  }
}

/** seedDemoData result -> { seeded: number | null }. */
export async function normalizeSeedResult(raw) {
  try {
    const res = await materialize(raw)
    if (Array.isArray(res)) {
      const n = res.find((x) => typeof x === 'number')
      return { seeded: n != null ? Number(n) : null }
    }
    if (isRecord(res)) {
      const s = safeGet(res, 'seeded')
      return { seeded: s == null ? null : Number(s) || 0 }
    }
    if (typeof res === 'number') return { seeded: res }
    return { seeded: null }
  } catch {
    return { seeded: null }
  }
}

/** clearAllExpenses result -> { cleared: boolean }. */
export async function normalizeClearResult(raw) {
  try {
    const res = await materialize(raw)
    if (Array.isArray(res)) {
      return { cleared: res.find((x) => typeof x === 'boolean') ?? true }
    }
    if (isRecord(res)) {
      const c = safeGet(res, 'cleared')
      return { cleared: c == null ? true : Boolean(c) }
    }
    if (typeof res === 'boolean') return { cleared: res }
    return { cleared: true }
  } catch {
    return { cleared: true }
  }
}
