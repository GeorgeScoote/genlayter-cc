# Verdict Desk

Escrow tasks judged by GenLayer AI consensus. Hybrid architecture: task metadata lives in the backend database; create, submit, and judge actions are written to a real GenLayer contract.

## Run

```bash
npm install
npm run build
npm start
```

Open:

```text
http://localhost:4173
```

## Features

- Wallet connection required for create / submit / judge
- Create an escrow task
- Submit a delivery link or description
- Real `create_task`, `submit_work`, `judge_task` calls once the contract address is configured
- Shows escrow amount, pending tasks, and judged tasks
- `/api/tasks` REST endpoint for shared task data
- Supabase / Postgres in production
- Falls back to `db.json` locally
- Falls back to `localStorage` when the API is unreachable

## Supabase

1. Run `supabase.sql` in the Supabase SQL Editor
2. Copy variables from `.env.example` into your deployment environment
3. Set:

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
```

`SUPABASE_SERVICE_ROLE_KEY` must stay in backend env vars — never expose it to the frontend.

## GenLayer Contract

Contract source:

```text
contracts/VerdictEscrow.py
```

Deploy:

```bash
GENLAYER_NETWORK=bradbury GENLAYER_PRIVATE_KEY=0x... npm run deploy:contract
```

After deploy, set the contract address:

```text
VITE_GENLAYER_CONTRACT_ADDRESS=0x...
```

Rebuild the frontend:

```bash
npm run build
npm start
```

Flow with a real contract:

```text
Create task   -> create_task on GenLayer, value = escrow amount -> DB stores createTxHash
Submit work   -> submit_work on GenLayer                        -> DB stores submitTxHash
Judge task    -> judge_task on GenLayer -> get_task reads the on-chain verdict -> DB stores verdictTxHash and verdict
```

Without `VITE_GENLAYER_CONTRACT_ADDRESS`, task creation is blocked with a clear error.

## Storage Split

```text
Backend database
- title
- acceptance criteria
- escrow amount
- deadline
- delivery
- creator / submitter / judge

On-chain
- contractTaskId
- createTxHash / submitTxHash / verdictTxHash
- verdict passed / reason / confidence
```

## Contract Interface

```text
create_task(task_id, title, criteria, amount, deadline)
submit_work(task_id, delivery)
judge_task(task_id)
get_task(task_id)
```

The current contract is a minimal stable version: the contract stores the active task, the database stores the full task list.

## GenLayer Studio Notes

GenLayer Studio's wallet activity page may not always reflect the final consensus state. Trust GenLayer RPC instead:

```text
transaction status = FINALIZED
result = MAJORITY_AGREE
receipt status = 0x1
get_task returns the task
```
