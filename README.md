# SplitGuard 💸

**Real-time expense & bill-splitting co-pilot — with ZERO REST APIs.**

A solo hackathon entry for *"Build Without APIs – Powered by Graftcode"*.

SplitGuard tracks group expenses, computes fair splits and settlements, and fires
smart alerts for duplicate expenses, spending spikes, and budget overruns —
all computed on a plain Node.js backend and called from React **without a single
HTTP endpoint, controller, or `fetch()` call**.

---

## What SplitGuard solves

| Problem | How SplitGuard handles it |
|---|---|
| "Who owes whom?" after a trip | Equal-split balance math per expense + simplified greedy settlements (`From → To: ₹X`) |
| Duplicate expenses logged twice | Backend compares **amount + category within 24h** and returns a `duplicate` alert |
| Silent budget blowouts | Live **Budget Used %** bar (green < 80%, amber ≥ 80%, red > 100%) with `budget` alerts at 80% / 100% |
| One-off spending spikes | Any single expense **> 40% of budget** triggers a `spike` alert |
| Policy & Ledger Q&A | Local retrieval (`frontend/src/policy-rag.js`) over `POL-01`–`POL-05` spending policies + live Graftcode RPC ledger data, citing exact `₹` figures and retrieved sources |
| Reconciling a messy ledger | One-click **Seed Demo Data** (4 realistic expenses incl. a duplicate pair) and **Clear All** |

---

## How Graftcode connects React → Node.js (no REST, no fetch)

```
┌──────────────────────────┐        WebSocket (ws://localhost:80/ws)       ┌─────────────────────────────┐
│  frontend/  (React+Vite) │  ───────────────────────────────────────────▶ │  backend/  (plain Node.js)   │
│  Graftcode Caller        │   generated @graft/npm-splitguard-service     │  Graftcode Receiver (gg)     │
│                          │   GraftConfig.host + stateless=true          │  SplitGuardService (static)  │
│  SplitGuardService.      │ ────────────────────────────────────────────▶ │  .addExpense(...)            │
│    getDashboardSummary() │   method invocation over the Graftcode        │  .getDashboardSummary(...)   │
│    addExpense(...)       │   Gateway — no routes, no controllers         │  .deleteExpense(...)         │
└──────────────────────────┘                                              └─────────────────────────────┘
```

- **Backend** (`backend/index.js`) is a plain CommonJS module exporting
  `module.exports = { SplitGuardService }`. Every method is a **static method**
  taking/returning only portable types (strings, numbers, booleans, arrays,
  plain objects). It's hosted by the **Graftcode Gateway** (`gg ./package.json`).
- **Frontend** (`frontend/src/App.jsx`) imports the generated package
  `@graft/npm-splitguard-service`, configures `GraftConfig.host` /
  `GraftConfig.stateless = true`, then calls `SplitGuardService.*` directly.
  Results come back over the Gateway — **there is no Express server, no REST
  controller, no route file, and no `fetch()`/`axios` anywhere in this repo.**
- The generated package name and `GraftConfig` shape were taken from the
  installed package source, never guessed.

---

## Setup (for judges)

### 1. Secrets

```bash
cp .env.example .env
# then edit .env and set your real key:
# GC_PROJECT_KEY=...
```

`.env` is git-ignored and **never committed** (see Security below).

### 2. Start the backend Gateway

**Option A — local `gg` binary** (from the repo root):

```bash
cd backend
gg ./package.json        # or: gg.exe ./package.json on Windows
```

**Option B — Docker** (from the repo root, uses `--env-file .env`):

```bash
docker build -t splitguard-service backend/
docker run --env-file .env -p 80:80 splitguard-service
```

The Gateway listens on **`ws://localhost:80/ws`**.

### 3. Start the frontend

```bash
cd frontend
npm install
# installs the generated backend package (exact command from Graftcode Vision):
# npm install --registry https://grft.dev/01a244b9-96f7-7ae9-af1f-dccf2b9dafd5__graftcode @graft/npm-splitguard-service@1.0.0

npm run dev
```

Open the printed URL (default **http://localhost:5173**).

> The frontend reads `VITE_GRAFT_HOST` from `frontend/.env`
> (defaults to `ws://localhost:80/ws` if unset).

### 4. Demo in 10 seconds

1. Click **Seed Demo Data** → 4 expenses load (including a duplicate pair).
2. Watch **Smart Alerts** flag the duplicate `Travel` expense.
3. Lower the **Monthly Budget** → the Budget Used bar turns amber, then red.
4. Add an expense → splits, balances and settlements update live.

---

## Verify the backend standalone (no Gateway needed)

```bash
node backend/test-local.js
```

Prints seed results, duplicate alerts, the full dashboard summary, and a delete
check — should finish with `=== done: zero errors ===`.

---

## Security note

- ✅ **No secrets committed** — `.env`, `GC_PROJECT_KEY`, and API keys are all
  in `.gitignore`.
- ✅ `.env.example` ships with placeholders only.
- ✅ No hardcoded tokens in source, and no server-side credentials exposed to
  the browser (the frontend only knows the Gateway WebSocket URL).
- ✅ Binaries are ignored too (`backend/gg.exe`, `*.zip`) to keep the repo clean.

---

## Project layout

```text
splitguard/
├── CONTEXT.md              # Architecture rules + progress/history log
├── README.md               # This file
├── .gitignore
├── .env.example            # GC_PROJECT_KEY, VITE_GRAFT_HOST
├── backend/                # Graftcode Receiver (plain Node.js + gg + Docker)
│   ├── package.json        # zero dependencies
│   ├── index.js            # SplitGuardService static methods
│   ├── store.js            # JSON file persistence
│   ├── Dockerfile
│   └── test-local.js       # standalone smoke test
└── frontend/               # React (Vite) Graftcode Caller
    ├── .env.example        # VITE_GRAFT_HOST
    └── src/
        ├── App.jsx         # UI + Graftcode wiring (no fetch/axios)
        ├── policy-rag.js   # Local policy & ledger RAG over live RPC data
        ├── App.css         # ezBookkeeping-inspired dark ledger UI
        └── index.css       # design tokens
```
