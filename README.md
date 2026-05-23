# Verdict Desk

一个 GenLayer AI 托管裁决 MVP。当前采用参赛版混合架构：任务详情存在后端数据库，创建、提交、裁决动作可写入真实 GenLayer 合约。

## Demo Contract

Bradbury demo contract:

```text
0xYOUR_BRADBURY_CONTRACT_ADDRESS
```

## 运行

```bash
npm install
npm run build
npm start
```

打开：

```text
http://localhost:4173
```

## 当前功能

- 创建、提交、裁决动作必须先连接钱包
- 创建托管任务
- 提交交付链接或说明
- 配置合约地址后调用真实 `create_task`、`submit_work`、`judge_task`
- 展示托管金额、待裁决任务、已裁决任务
- 通过 `/api/tasks` 读写共享任务数据
- 生产环境优先使用 Supabase/Postgres
- 未配置 Supabase 时使用 `db.json` 作为本地开发数据库
- API 不可用时退回 `localStorage`

## Supabase 配置

1. 在 Supabase SQL Editor 执行 `supabase.sql`
2. 复制 `.env.example` 里的变量到部署平台环境变量
3. 设置：

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
```

注意：`SUPABASE_SERVICE_ROLE_KEY` 只能放在后端环境变量里，不能暴露到前端。

## GenLayer 合约接入

合约代码：

```text
contracts/VerdictEscrow.py
```

部署：

```bash
GENLAYER_NETWORK=bradbury GENLAYER_PRIVATE_KEY=0x... npm run deploy:contract
```

部署成功后，把合约地址放进环境变量：

```text
VITE_GENLAYER_CONTRACT_ADDRESS=0x...
```

然后重新构建前端：

```bash
npm run build
npm start
```

接入后，前端流程会变成：

```text
创建任务 -> create_task 写 GenLayer，value = 托管金额 GEN -> 数据库保存 createTxHash
提交交付 -> submit_work 写 GenLayer -> 数据库保存 submitTxHash
触发裁决 -> judge_task 写 GenLayer -> get_task 读取链上 verdict -> 数据库保存 verdictTxHash 和 verdict
```

创建任务不会再 mock 链上记录；如果没有配置 `VITE_GENLAYER_CONTRACT_ADDRESS`，点击创建任务会直接提示缺少合约地址。

## 混合存储方案

当前数据划分：

```text
后端数据库
- 任务标题
- 验收标准
- 托管金额
- 截止日期
- 交付内容
- 创建者 / 提交者 / 裁决者

GenLayer 链上记录
- contractTaskId
- createTxHash
- submitTxHash
- verdictTxHash
- verdict passed / reason / confidence
```

未配置 `VITE_GENLAYER_CONTRACT_ADDRESS` 时，创建任务会被阻止并提示配置合约地址。

## 合约接口

前端按当前最小稳定合约方法组织：

```text
create_task(task_id, title, criteria, amount, deadline)
submit_work(task_id, delivery)
judge_task(task_id)
get_task(task_id)
```

当前 Studio 可部署合约是最小稳定版：合约内保存一个当前任务，数据库保存完整任务列表。这样可以先稳定完成比赛 demo 的真实链上记录。

## GenLayer Studio 注意事项

GenLayer Studio Network 的钱包活动页可能不会准确显示最终共识状态。项目内的链上记录以 GenLayer RPC 为准：

```text
transaction status = FINALIZED
result = MAJORITY_AGREE
receipt status = 0x1
get_task 能读出任务
```
