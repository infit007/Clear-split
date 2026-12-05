const { readExpenses, writeExpenses } = require('./store');

const DEFAULT_BUDGET = 10000;
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const SPIKE_RATIO = 0.4; // 40% of budget

function makeId() {
  return 'exp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function parseParticipants(participantsCsv) {
  return String(participantsCsv || '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

function isPositiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

class SplitGuardService {
  /**
   * Validates, saves an expense, and returns it plus any duplicate/spike alerts.
   * @param {string} title
   * @param {number|string} amount
   * @param {string} paidBy
   * @param {string} participantsCsv  e.g. "Aarav, Meera, Zoe"
   * @param {string} category
   * @returns {{ expense: object, alerts: Array<object> }}
   */
  static addExpense(title, amount, paidBy, participantsCsv, category) {
    const alerts = [];

    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('title is required');

    if (!isPositiveNumber(amount)) throw new Error('amount must be a positive number');
    const amountValue = round2(Number(amount));

    const cleanPaidBy = String(paidBy || '').trim();
    if (!cleanPaidBy) throw new Error('paidBy is required');

    const participants = parseParticipants(participantsCsv);
    if (participants.length === 0) throw new Error('participantsCsv must contain at least one name');

    const cleanCategory = String(category || '').trim();
    if (!cleanCategory) throw new Error('category is required');

    const now = Date.now();
    const expenses = readExpenses();

    // Duplicate check: same amount + same category within 24h
    const duplicate = expenses.find(
      (e) =>
        round2(Number(e.amount)) === amountValue &&
        String(e.category || '').toLowerCase() === cleanCategory.toLowerCase() &&
        Math.abs(new Date(e.timestamp).getTime() - now) <= DUPLICATE_WINDOW_MS
    );
    if (duplicate) {
      alerts.push({
        type: 'duplicate',
        message:
          'Possible duplicate: ' +
          amountValue +
          ' (' +
          cleanCategory +
          ') already logged as "' +
          duplicate.title +
          '" within 24h.',
      });
    }

    // Spike check: > 40% of the default 10000 budget
    if (amountValue > DEFAULT_BUDGET * SPIKE_RATIO) {
      alerts.push({
        type: 'spike',
        message:
          'Budget spike: ' +
          amountValue +
          ' exceeds 40% of the ' +
          DEFAULT_BUDGET +
          ' default budget.',
      });
    }

    const expense = {
      id: makeId(),
      title: cleanTitle,
      amount: amountValue,
      paidBy: cleanPaidBy,
      participants,
      category: cleanCategory,
      timestamp: new Date(now).toISOString(),
    };

    expenses.push(expense);
    writeExpenses(expenses);

    return { expense, alerts };
  }

  /**
   * Returns the full dashboard: expenses, spend totals, budget alerts,
   * per-person balances (equal split) and simplified settlements.
   * @param {number|string} monthlyBudget
   */
  static getDashboardSummary(monthlyBudget) {
    const budget = isPositiveNumber(monthlyBudget) ? Number(monthlyBudget) : DEFAULT_BUDGET;
    const expenses = readExpenses();

    const totalSpend = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const budgetPercent = budget > 0 ? round2((totalSpend / budget) * 100) : 0;

    const alerts = [];
    if (budgetPercent >= 100) {
      alerts.push({
        type: 'budget',
        level: 'critical',
        message: 'Over budget: ' + budgetPercent + '% of ' + budget + ' spent.',
      });
    } else if (budgetPercent >= 80) {
      alerts.push({
        type: 'budget',
        level: 'warning',
        message: 'Budget alert: ' + budgetPercent + '% of ' + budget + ' spent.',
      });
    }

    // Equal split per participant -> net balances (positive = is owed, negative = owes)
    const balances = {};
    const track = (name) => {
      if (!(name in balances)) balances[name] = 0;
      return balances[name];
    };

    expenses.forEach((e) => {
      const amount = Number(e.amount || 0);
      const participants =
        Array.isArray(e.participants) && e.participants.length > 0
          ? e.participants
          : [e.paidBy];
      const share = amount / participants.length;

      track(e.paidBy);
      balances[e.paidBy] += amount;

      participants.forEach((p) => {
        track(p);
        balances[p] -= share;
      });
    });

    Object.keys(balances).forEach((name) => {
      balances[name] = round2(balances[name]);
    });

    // Simplified "who owes whom": greedy match largest debtor -> largest creditor
    const creditors = [];
    const debtors = [];
    Object.keys(balances).forEach((name) => {
      const b = balances[name];
      if (b > 0.009) creditors.push({ name, amount: b });
      else if (b < -0.009) debtors.push({ name, amount: -b });
    });

    creditors.sort((a, b) => b.amount - a.amount);
    debtors.sort((a, b) => b.amount - a.amount);

    const settlements = [];
    let ci = 0;
    let di = 0;
    while (ci < creditors.length && di < debtors.length) {
      const c = creditors[ci];
      const d = debtors[di];
      const pay = Math.min(c.amount, d.amount);
      if (pay > 0.009) {
        settlements.push({ from: d.name, to: c.name, amount: round2(pay) });
      }
      c.amount = round2(c.amount - pay);
      d.amount = round2(d.amount - pay);
      if (c.amount <= 0.009) ci++;
      if (d.amount <= 0.009) di++;
    }

    return {
      expenses,
      totalSpend: round2(totalSpend),
      monthlyBudget: budget,
      budgetPercent,
      alerts,
      balances,
      settlements,
    };
  }

  /**
   * Removes an expense by id.
   * @param {string} expenseId
   * @returns {{ deleted: boolean, remainingCount: number }}
   */
  static deleteExpense(expenseId) {
    const expenses = readExpenses();
    const idx = expenses.findIndex((e) => String(e.id) === String(expenseId));
    if (idx === -1) {
      return { deleted: false, remainingCount: expenses.length };
    }
    expenses.splice(idx, 1);
    writeExpenses(expenses);
    return { deleted: true, remainingCount: expenses.length };
  }

  /**
   * Clears all expenses and inserts 4 realistic samples, including one
   * duplicate-amount pair so alerts fire visibly in demos.
   * @returns {{ seeded: number }}
   */
  static seedDemoData() {
    const now = Date.now();
    const iso = (offsetMs) => new Date(now - offsetMs).toISOString();

    const seed = [
      {
        id: makeId(),
        title: 'Team dinner at Pasta House',
        amount: 4800,
        paidBy: 'Aarav',
        participants: ['Aarav', 'Meera', 'Zoe', 'Liam'],
        category: 'Food',
        timestamp: iso(2 * 60 * 60 * 1000),
      },
      {
        id: makeId(),
        title: 'Groceries — weekly run',
        amount: 1250,
        paidBy: 'Meera',
        participants: ['Aarav', 'Meera', 'Zoe'],
        category: 'Groceries',
        timestamp: iso(5 * 60 * 60 * 1000),
      },
      {
        id: makeId(),
        title: 'Uber to airport',
        amount: 640,
        paidBy: 'Zoe',
        participants: ['Zoe', 'Liam'],
        category: 'Travel',
        timestamp: iso(8 * 60 * 60 * 1000),
      },
      {
        // Duplicate pair: same amount + category as above, within 24h
        id: makeId(),
        title: 'Uber airport return',
        amount: 640,
        paidBy: 'Liam',
        participants: ['Zoe', 'Liam'],
        category: 'Travel',
        timestamp: iso(10 * 60 * 1000),
      },
    ];

    writeExpenses(seed);
    return { seeded: 4 };
  }

  /**
   * Removes every expense.
   * @returns {{ cleared: boolean }}
   */
  static clearAllExpenses() {
    writeExpenses([]);
    return { cleared: true };
  }
}

module.exports = { SplitGuardService };
