const http = require("http");
const fs = require("fs/promises");
const fsSync = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const ROOT = __dirname;
loadEnvFile(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT || 4173);
const STATIC_ROOT = fsSync.existsSync(path.join(ROOT, "dist")) ? path.join(ROOT, "dist") : ROOT;
const DATA_FILE = path.join(ROOT, "db.json");

const SUPABASE_URL = stripTrailingSlash(process.env.SUPABASE_URL || "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const seedTasks = [
  {
    id: randomUUID(),
    title: "Design SaaS Product Logo",
    criteria: "Deliver a clean B2B SaaS logo. Must include both dark and light versions, and avoid generic template graphics.",
    amount: 35,
    deadline: nextDate(7),
    status: "submitted",
    delivery: "https://example.com/logo-delivery - includes SVG, PNG, black & white versions, and a one-page brand usage guide.",
    verdict: null,
    creator: "demo",
    chainRecord: {
      network: "bradbury",
      contractTaskId: null,
      createTxHash: null,
      submitTxHash: null,
      verdictTxHash: null,
      createStatus: null,
      submitStatus: null,
      verdictStatus: null,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: randomUUID(),
    title: "Fix login page mobile layout",
    criteria: "At 390px viewport width, the login card must not overflow, button text must be fully visible, and error messages must not cover the input fields.",
    amount: 18,
    deadline: nextDate(4),
    status: "open",
    delivery: "",
    verdict: null,
    creator: "demo",
    chainRecord: {
      network: "bradbury",
      contractTaskId: null,
      createTxHash: null,
      submitTxHash: null,
      verdictTxHash: null,
      createStatus: null,
      submitStatus: null,
      verdictStatus: null,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname.startsWith("/api/tasks")) {
      await handleTasks(req, res, url);
      return;
    }

    await serveStatic(url.pathname, res);
  } catch (error) {
    sendJson(res, 500, { error: "Internal server error", detail: error.message });
  }
});

server.listen(PORT, () => {
  console.log(`Verdict Desk running at http://127.0.0.1:${PORT}/`);
  console.log(`Storage: ${USE_SUPABASE ? "Supabase/Postgres" : "local db.json"}`);
});

async function handleTasks(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  const taskId = parts[2];

  if (req.method === "GET" && parts.length === 2) {
    const tasks = await listTasks();
    sendJson(res, 200, { tasks });
    return;
  }

  if (req.method === "POST" && parts.length === 2) {
    const body = await readBody(req);
    const now = new Date().toISOString();
    const task = {
      id: body.id || randomUUID(),
      title: sanitizeText(body.title),
      criteria: sanitizeText(body.criteria),
      amount: Number(body.amount),
      deadline: sanitizeText(body.deadline),
      status: "open",
      delivery: "",
      verdict: null,
      creator: sanitizeText(body.creator || ""),
      claimedBy: sanitizeText(body.claimedBy || ""),
      chainRecord: body.chainRecord || {
        network: sanitizeText(body.network || "bradbury"),
        contractTaskId: body.contractTaskId || null,
        createTxHash: body.createTxHash || null,
        submitTxHash: body.submitTxHash || null,
        verdictTxHash: null,
        createStatus: body.createStatus || "pending",
        submitStatus: null,
        verdictStatus: null,
      },
      createdAt: now,
      updatedAt: now,
    };

    const savedTask = await insertTask(task);
    sendJson(res, 201, { task: savedTask });
    return;
  }

  if (req.method === "PATCH" && parts.length === 3 && taskId) {
    const body = await readBody(req);
    const allowed = ["status", "delivery", "verdict", "claimedBy", "submittedBy", "judgedBy", "chainRecord"];
    const patch = {};
    allowed.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        patch[key] = body[key];
      }
    });
    patch.updatedAt = new Date().toISOString();

    const task = await updateTask(taskId, patch);
    if (!task) {
      sendJson(res, 404, { error: "Task not found" });
      return;
    }
    sendJson(res, 200, { task });
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

async function serveStatic(pathname, res) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(STATIC_ROOT, cleanPath));

  if (!filePath.startsWith(STATIC_ROOT)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    res.writeHead(200, { "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(content);
  } catch {
    sendText(res, 404, "Not found");
  }
}

async function readDb() {
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
  } catch {
    const db = { tasks: seedTasks };
    await writeDb(db);
    return db;
  }
}

async function writeDb(db) {
  await fs.writeFile(DATA_FILE, `${JSON.stringify(db, null, 2)}\n`);
}

async function listTasks() {
  if (USE_SUPABASE) {
    const rows = await supabaseRequest("/tasks?select=*&order=created_at.desc");
    return rows.map(rowToTask);
  }

  const db = await readDb();
  return db.tasks;
}

async function insertTask(task) {
  if (USE_SUPABASE) {
    const rows = await supabaseRequest("/tasks", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(taskToRow(task)),
    });
    return rowToTask(rows[0]);
  }

  const db = await readDb();
  db.tasks.unshift(task);
  await writeDb(db);
  return task;
}

async function updateTask(taskId, patch) {
  if (USE_SUPABASE) {
    const rows = await supabaseRequest(`/tasks?id=eq.${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(taskToRow(patch)),
    });
    return rows[0] ? rowToTask(rows[0]) : null;
  }

  const db = await readDb();
  const task = db.tasks.find((item) => item.id === taskId);
  if (!task) return null;
  Object.assign(task, patch);
  await writeDb(db);
  return task;
}

async function supabaseRequest(pathname, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1${pathname}`, {
    method: options.method || "GET",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    body: options.body,
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Supabase request failed: ${response.status} ${detail}`);
  }

  if (response.status === 204) return [];
  return response.json();
}

function taskToRow(task) {
  const row = {};
  if (task.id !== undefined) row.id = task.id;
  if (task.title !== undefined) row.title = task.title;
  if (task.criteria !== undefined) row.criteria = task.criteria;
  if (task.amount !== undefined) row.amount = task.amount;
  if (task.deadline !== undefined) row.deadline = task.deadline;
  if (task.status !== undefined) row.status = task.status;
  if (task.delivery !== undefined) row.delivery = task.delivery;
  if (task.verdict !== undefined) row.verdict = task.verdict;
  if (task.creator !== undefined) row.creator = task.creator;
  if (task.claimedBy !== undefined) row.claimed_by = task.claimedBy;
  if (task.submittedBy !== undefined) row.submitted_by = task.submittedBy;
  if (task.judgedBy !== undefined) row.judged_by = task.judgedBy;
  if (task.chainRecord !== undefined) row.chain_record = task.chainRecord;
  if (task.createdAt !== undefined) row.created_at = task.createdAt;
  if (task.updatedAt !== undefined) row.updated_at = task.updatedAt;
  return row;
}

function rowToTask(row) {
  return {
    id: row.id,
    title: row.title,
    criteria: row.criteria,
    amount: Number(row.amount),
    deadline: row.deadline,
    status: row.status,
    delivery: row.delivery || "",
    verdict: row.verdict,
    creator: row.creator,
    claimedBy: row.claimed_by || "",
    submittedBy: row.submitted_by,
    judgedBy: row.judged_by,
    chainRecord: row.chain_record || {
      network: "bradbury",
      contractTaskId: null,
      createTxHash: null,
      submitTxHash: null,
      verdictTxHash: null,
      createStatus: null,
      submitStatus: null,
      verdictStatus: null,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function sanitizeText(value) {
  return String(value || "").trim();
}

function stripTrailingSlash(value) {
  return value.replace(/\/+$/, "");
}

function loadEnvFile(filePath) {
  if (!fsSync.existsSync(filePath)) return;

  const lines = fsSync.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [key, ...valueParts] = trimmed.split("=");
    if (!process.env[key]) {
      process.env[key] = valueParts.join("=").replace(/^['"]|['"]$/g, "");
    }
  }
}

function nextDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}
