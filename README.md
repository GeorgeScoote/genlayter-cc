# Verdict Desk

A minimal escrow platform where task disputes are resolved by GenLayer's AI consensus instead of human arbitrators.

A publisher posts a task with acceptance criteria and locks funds. A contractor submits the delivery. When `judge_task` is called, GenLayer's validator network reads the criteria and the delivery, runs them through an LLM, reaches majority consensus, and writes the verdict (pass / fail) on-chain. The verdict can then drive release or refund of the escrow.

---

## Table of Contents

- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Storage layers](#storage-layers)
- [GenLayer contract](#genlayer-contract)
- [Frontend flow](#frontend-flow)
- [Anti-spam validation](#anti-spam-validation)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)

---

## How it works

```
 Publisher                       Verdict Desk                       GenLayer
 ─────────                       ────────────                       ────────
    │                                  │                                │
    │ 1. Create task + escrow          │                                │
    ├─────────────────────────────────▶│                                │
    │                                  │ create_task(id, title, ...)    │
    │                                  ├───────────────────────────────▶│
    │                                  │                                │ tx FINALIZED
    │                                  │◀───────────────────────────────┤
    │                                  │                                │
    │ 2. Contractor submits delivery   │                                │
    │◀─────────────────────────────────┤                                │
    │                                  │ submit_work(id, delivery)      │
    │                                  ├───────────────────────────────▶│
    │                                  │                                │
    │ 3. Publisher triggers verdict    │                                │
    ├─────────────────────────────────▶│                                │
    │                                  │ judge_task(id)                 │
    │                                  ├───────────────────────────────▶│
    │                                  │                       Validators run LLM
    │                                  │                       Majority consensus
    │                                  │ get_task(id) → verdict         │
    │                                  │◀───────────────────────────────┤
    │ 4. Verdict shown / payout        │                                │
    │◀─────────────────────────────────┤                                │
```

---

## Tech stack

| Layer            | Choice                                                |
| ---------------- | ----------------------------------------------------- |
| Frontend         | Vite + vanilla JavaScript (no UI framework)           |
| Wallet           | MetaMask via EIP-6963, with OKX Wallet fallback       |
| Chain SDK        | `genlayer-js` (viem under the hood)                   |
| Networks         | Studionet, Localnet, Bradbury testnet                 |
| Backend          | Node.js (built-in `http`, no Express)                 |
| Database         | Supabase / Postgres in production, `db.json` locally  |
| Smart contract   | Python intelligent contract on GenLayer Studio        |

---

## Project structure

```
verdict-desk-mvp/
├── index.html              Entry HTML
├── styles.css              Styles
├── app.js                  Frontend state machine and rendering
├── genlayer-client.js      Contract calls via genlayer-js
├── server.js               Node API + static server (no framework)
├── db.json                 Local development DB (gitignored)
├── supabase.sql            Schema for the Supabase deployment
├── .env.example            Required environment variables
├── vite.config.js
├── package.json
├── contracts/
│   └── VerdictEscrow.py    GenLayer intelligent contract
└── scripts/
    └── deploy-contract.mjs Deploys the contract to a GenLayer network
```

---

## Quick start

Requirements: Node 18+, an EVM wallet (MetaMask recommended).

```bash
npm install
npm run build
npm start
```

Open:

```
http://localhost:4173
```

For development with hot reload (frontend only):

```bash
npm run dev
```

The dev server runs on `http://127.0.0.1:5173` and proxies API calls to a separately running `node server.js`.

---

## Configuration

Copy `.env.example` to `.env` and fill in:

```bash
# Required to enable real on-chain writes
VITE_GENLAYER_CONTRACT_ADDRESS=0xYourDeployedContract

# Optional: enable Supabase storage instead of db.json
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...

# Optional: change the server port (default 4173)
PORT=4173
```

`SUPABASE_SERVICE_ROLE_KEY` is a backend-only secret and must never be shipped to the browser. Vite intentionally only exposes variables prefixed with `VITE_`.

---

## Storage layers

The app uses a three-tier fallback so it stays usable in any environment:

| Priority | Storage          | When it activates                                 |
| -------- | ---------------- | ------------------------------------------------- |
| 1        | Supabase         | `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set |
| 2        | `db.json`        | Server runs but Supabase is not configured        |
| 3        | `localStorage`   | The `/api/tasks` endpoint is unreachable          |

On startup the server prints which one is active:

```
Verdict Desk running at http://127.0.0.1:4173/
Storage: Supabase            # or:  Storage: local db.json
```

What is stored where:

```
Off-chain (DB)                     On-chain (GenLayer)
──────────────                     ───────────────────
title                              contractTaskId
acceptance criteria                createTxHash
escrow amount                      submitTxHash
deadline                           verdictTxHash
delivery                           verdict.passed
creator / submitter / judge        verdict.reason
                                   verdict.confidence
```

---

## GenLayer contract

Source: `contracts/VerdictEscrow.py`

Deploy from the command line:

```bash
GENLAYER_NETWORK=bradbury GENLAYER_PRIVATE_KEY=0x... npm run deploy:contract
```

After deploying, copy the contract address into `.env` and rebuild:

```bash
echo "VITE_GENLAYER_CONTRACT_ADDRESS=0xYourContract" >> .env
npm run build
npm start
```

Public interface:

```
create_task(task_id, title, criteria, amount, deadline)
submit_work(task_id, delivery)
judge_task(task_id)
get_task(task_id) -> JSON
```

This is the minimal stable surface used by the demo. The contract holds the active task in storage; the full history lives in the database.

---

## Frontend flow

State lives in a single `state` object inside `app.js`. The UI re-renders on every state change via four functions:

```
render()
  ├─ renderNetwork()       wallet button + status text
  ├─ renderMetrics()       Escrow / Pending / Judged counters
  ├─ renderTasks()         task cards in the queue
  ├─ renderDetail()        right-hand task detail panel
  ├─ renderCreatePanel()   show/hide based on Publisher/Contractor
  └─ syncWalletLockedControls()  disables inputs until wallet connected
```

Three on-chain actions, each writing one transaction:

```
createTask()      → create_task   → DB stores createTxHash
submitDelivery()  → submit_work   → DB stores submitTxHash
judgeTask()       → judge_task    → DB stores verdictTxHash + verdict
```

After each write, `refreshTaskChainStatus()` polls `getTransaction` until the status reaches `finalized`.

---

## Anti-spam validation

Task creation enforces basic sanity checks before any on-chain write:

| Field                  | Rule                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| Title                  | 5–80 characters, cannot be all digits/symbols, at least 3 unique chars |
| Acceptance criteria    | 50–2000 characters, at least 8 unique chars                          |

Hints update live as you type. The Create button is disabled until both fields pass; the form handler re-validates on submit so the rules cannot be bypassed by tampering with the DOM.

---

## Deployment

### Railway (recommended — keeps the Node backend)

1. Push the repo to GitHub
2. Create a new Railway project from the repo
3. Add the env vars under **Variables**:
   - `VITE_GENLAYER_CONTRACT_ADDRESS`
   - `SUPABASE_URL` (optional)
   - `SUPABASE_SERVICE_ROLE_KEY` (optional)
4. Generate a public domain under **Networking → Generate Domain**

Railway picks up `npm run build` and `npm start` automatically from `package.json`.

### Vercel (frontend only)

The static frontend can run on Vercel, but `server.js` would need to be converted into Vercel serverless functions. For a full-stack deployment without code changes, prefer Railway or Render.

---

## Troubleshooting

**"Invalid parameters: must provide an Ethereum address" on Studionet**

`eth_sendTransaction` is reaching the RPC without a `from` field. `genlayer-client.js` injects `from` automatically when the network is `studionet`. If you see this on a different network, make sure your wallet is unlocked and at least one account is selected.

**Browser keeps loading the old build**

Vite emits hashed asset names (`index-AbCdEfGh.js`). If the browser still serves a stale file after `npm run build`:

- Hard reload: `Cmd + Shift + R` (Mac) / `Ctrl + Shift + R` (Win/Linux)
- Or open the site in a Chrome Incognito window
- Or run the server on a different port: `PORT=5180 npm start`

**MetaMask popup appears but the transaction fails immediately**

Open DevTools → Network → look for the `eth_sendTransaction` call and inspect the response. The most common cause is being on the wrong chain — Studio (chainId 61999), Localnet (61127), and Bradbury (4221) all need different gas defaults.

**Studio wallet activity doesn't show the final status**

Studio's activity page does not always reflect the final consensus state. Trust the receipt fetched via RPC:

```
transaction status = FINALIZED
result = MAJORITY_AGREE
receipt status = 0x1
get_task returns the task
```

---

## Roadmap

- Lock the actual escrow amount on-chain (currently `value: 0`, full escrow handled off-chain)
- Add a `claim` step so a contractor must accept a task before submitting
- Release / refund logic driven by the verdict
- Human-in-the-loop appeal flow for disputed verdicts
- Email / push notifications for deadline and verdict events
- Wallet-level profiles and history

---

## License

MIT
