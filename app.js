import {
  claimChainTask,
  createChainTask,
  getChainTxStatus,
  hasRealContract,
  judgeChainTask,
  submitChainDelivery,
} from "./genlayer-client.js";

// ── Network config ────────────────────────────────────────────────────────────
const networks = {
  studionet: { label: "Studionet", rpcUrl: "https://studio.genlayer.com/api", chainId: 61999, hexChainId: "0xf22f" },
  localnet:  { label: "Localnet",  rpcUrl: "http://localhost:4000/api",        chainId: 61127, hexChainId: "0xeec7" },
  bradbury:  { label: "Bradbury",  rpcUrl: "https://rpc-bradbury.genlayer.com",chainId: 4221,  hexChainId: "0x107d" },
};

const statusMap = {
  open:        { label: "Open",           className: "" },
  claimed:     { label: "Claimed",        className: "claimed" },
  submitted:   { label: "Pending Verdict",className: "submitted" },
  judged_pass: { label: "Passed",         className: "judged-pass" },
  judged_fail: { label: "Failed",         className: "judged-fail" },
};

// ── Demo seed tasks ───────────────────────────────────────────────────────────
const initialTasks = [
  {
    id: crypto.randomUUID(),
    title: "Design SaaS Product Logo",
    criteria:
      "Deliver a clean B2B SaaS logo. Must include both dark and light versions, and avoid generic template graphics.",
    amount: 35,
    deadline: nextDate(7),
    status: "submitted",
    delivery:
      "https://example.com/logo-delivery — includes SVG, PNG, black & white versions, and a one-page brand usage guide.",
    verdict: null,
    creator: "",
    claimedBy: "",
    createdAt: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    title: "Fix login page mobile layout",
    criteria:
      "At 390px viewport width, the login card must not overflow, button text must be fully visible, and error messages must not cover the input fields.",
    amount: 18,
    deadline: nextDate(4),
    status: "open",
    delivery: "",
    verdict: null,
    creator: "",
    claimedBy: "",
    createdAt: new Date().toISOString(),
  },
];

// ── App state ─────────────────────────────────────────────────────────────────
const state = {
  network: "studionet",
  wallet: "",
  walletProviderKey: "",
  tasks: structuredClone(initialTasks),
  selectedId: "",
  filter: "all",
  apiOnline: false,
};

const localAppUrl = "http://127.0.0.1:4173/";
const announcedWallets = [];

// ── DOM refs ──────────────────────────────────────────────────────────────────
const dom = {
  connectWallet: document.querySelector("#connectWallet"),
  openCreate:    document.querySelector("#openCreate"),
  createPanel:   document.querySelector("#createPanel"),
  taskForm:      document.querySelector("#taskForm"),
  taskTitle:     document.querySelector("#taskTitle"),
  taskCriteria:  document.querySelector("#taskCriteria"),
  taskAmount:    document.querySelector("#taskAmount"),
  taskDeadline:  document.querySelector("#taskDeadline"),
  taskList:      document.querySelector("#taskList"),
  taskTemplate:  document.querySelector("#taskCardTemplate"),
  detailPanel:   document.querySelector("#detailPanel"),
  filters:       document.querySelectorAll("[data-filter]"),
  metricLocked:  document.querySelector("#metricLocked"),
  metricOpen:    document.querySelector("#metricOpen"),
  metricJudged:  document.querySelector("#metricJudged"),
  titleHint:     document.querySelector("#titleHint"),
  criteriaHint:  document.querySelector("#criteriaHint"),
  submitBtn:     null,
};

// ── Validation ────────────────────────────────────────────────────────────────
const TITLE_MIN = 5, TITLE_MAX = 80, CRITERIA_MIN = 50, CRITERIA_MAX = 2000;

function validateTitle(raw) {
  const v = String(raw || "").trim();
  if (!v) return { ok: false, msg: "Title is required" };
  if (v.length < TITLE_MIN) return { ok: false, msg: `Title too short (${v.length}/${TITLE_MIN})` };
  if (v.length > TITLE_MAX) return { ok: false, msg: `Title too long (${v.length}/${TITLE_MAX})` };
  if (!v.replace(/[\s\d\W_]/g, "").length) return { ok: false, msg: "Title cannot be all digits or symbols" };
  if (new Set(v.replace(/\s/g, "")).size < 3) return { ok: false, msg: "Title looks like spam" };
  return { ok: true, msg: `${v.length} chars` };
}

function validateCriteria(raw) {
  const v = String(raw || "").trim();
  if (!v) return { ok: false, msg: "Criteria is required" };
  if (v.length < CRITERIA_MIN) return { ok: false, msg: `Criteria too short (${v.length}/${CRITERIA_MIN})` };
  if (v.length > CRITERIA_MAX) return { ok: false, msg: `Criteria too long (${v.length}/${CRITERIA_MAX})` };
  if (new Set(v.replace(/\s/g, "")).size < 8) return { ok: false, msg: "Criteria looks like spam" };
  return { ok: true, msg: `${v.length} chars` };
}

function updateFormValidity() {
  const titleResult    = validateTitle(dom.taskTitle?.value);
  const criteriaResult = validateCriteria(dom.taskCriteria?.value);

  if (dom.titleHint) {
    dom.titleHint.textContent = titleResult.msg;
    dom.titleHint.classList.toggle("invalid", !titleResult.ok && Boolean(dom.taskTitle?.value));
    dom.titleHint.classList.toggle("valid", titleResult.ok);
  }
  if (dom.criteriaHint) {
    dom.criteriaHint.textContent = criteriaResult.msg;
    dom.criteriaHint.classList.toggle("invalid", !criteriaResult.ok && Boolean(dom.taskCriteria?.value));
    dom.criteriaHint.classList.toggle("valid", criteriaResult.ok);
  }

  const allValid = titleResult.ok && criteriaResult.ok;
  if (dom.submitBtn && state.wallet) dom.submitBtn.disabled = !allValid;
  return { titleResult, criteriaResult, allValid };
}

// ── Wallet role helpers ───────────────────────────────────────────────────────
function isCreator(task) {
  if (!state.wallet || !task.creator) return false;
  return task.creator.toLowerCase() === state.wallet.toLowerCase();
}

function isClaimer(task) {
  if (!state.wallet || !task.claimedBy) return false;
  return task.claimedBy.toLowerCase() === state.wallet.toLowerCase();
}

// ── EIP-6963 wallet detection ─────────────────────────────────────────────────
window.addEventListener("eip6963:announceProvider", (event) => {
  const provider = event.detail?.provider;
  if (provider && !announcedWallets.some((w) => w.provider === provider)) {
    announcedWallets.push({
      provider,
      name: event.detail?.info?.name || labelWalletProvider(provider),
      rdns: event.detail?.info?.rdns || "",
    });
    render();
  }
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

// ── Boot ──────────────────────────────────────────────────────────────────────
boot();

async function boot() {
  dom.taskDeadline.value = nextDate(10);
  bindEvents();
  restoreConnectedWallet();
  render();
  await refreshTasks();
}

function bindEvents() {
  dom.filters.forEach((btn) => {
    btn.addEventListener("click", () => { state.filter = btn.dataset.filter; renderTasks(); });
  });

  dom.connectWallet.addEventListener("click", connectWallet);

  if (dom.openCreate) {
    dom.openCreate.addEventListener("click", () => {
      if (!requireWallet()) return;
      dom.createPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      dom.taskTitle.focus();
    });
  }

  dom.taskForm.addEventListener("submit", (e) => { e.preventDefault(); createTask(); });
  dom.submitBtn = dom.taskForm.querySelector('button[type="submit"]');
  dom.taskTitle?.addEventListener("input", updateFormValidity);
  dom.taskCriteria?.addEventListener("input", updateFormValidity);
  updateFormValidity();
}

// ── Render ────────────────────────────────────────────────────────────────────
function render() {
  renderNetwork();
  renderMetrics();
  renderTasks();
  renderDetail();
  syncWalletLockedControls();
  updateFormValidity();
}

function renderNetwork() {
  const wallets     = getWalletOptions();
  const wallet      = getSelectedWallet(wallets);
  const wrongProto  = isUnsupportedProtocol();
  dom.connectWallet.textContent = wrongProto
    ? "Wrong protocol"
    : state.wallet
      ? shortAddress(state.wallet)
      : wallet
        ? "Connect Wallet"
        : "No wallet detected";
}

function syncWalletLockedControls() {
  const locked = !state.wallet;
  dom.taskForm.querySelectorAll("input, textarea, button").forEach((el) => { el.disabled = locked; });
}

function renderMetrics() {
  const locked  = state.tasks
    .filter((t) => !t.status.startsWith("judged"))
    .reduce((s, t) => s + Number(t.amount), 0);
  const pending = state.tasks.filter((t) => t.status === "submitted").length;
  const judged  = state.tasks.filter((t) => t.status.startsWith("judged")).length;
  dom.metricLocked.textContent = `${trimNumber(locked)} GEN`;
  dom.metricOpen.textContent   = String(pending);
  dom.metricJudged.textContent = String(judged);
}

function renderTasks() {
  dom.taskList.replaceChildren();

  const tasks = filteredTasks();
  if (!tasks.length) {
    const empty = document.createElement("p");
    empty.className = "criteria";
    empty.textContent = "No tasks match this filter.";
    dom.taskList.append(empty);
    return;
  }

  tasks.forEach((task) => {
    const node   = dom.taskTemplate.content.firstElementChild.cloneNode(true);
    const status = statusMap[task.status] || statusMap.open;
    const badge  = node.querySelector(".status-badge");

    node.classList.toggle("active", task.id === state.selectedId);
    badge.textContent = status.label;
    if (status.className) badge.classList.add(status.className);
    node.querySelector(".amount").textContent  = `${trimNumber(task.amount)} GEN`;
    node.querySelector("h3").textContent       = task.title;
    node.querySelector(".criteria").textContent = task.criteria;
    node.querySelector(".deadline").textContent = `Due ${task.deadline}`;

    const select = () => { state.selectedId = task.id; renderTasks(); renderDetail(); };
    node.querySelector("button").addEventListener("click", select);
    node.addEventListener("click", (e) => { if (e.target.tagName !== "BUTTON") select(); });
    dom.taskList.append(node);
  });

  dom.filters.forEach((btn) => btn.classList.toggle("active", btn.dataset.filter === state.filter));
}

function renderDetail() {
  const task = selectedTask();
  if (!task) return;

  const status = statusMap[task.status] || statusMap.open;
  dom.detailPanel.innerHTML = `
    <div class="detail-stack">
      <div class="detail-title">
        <span class="status-badge ${status.className}">${status.label}</span>
        <h2>${escapeHtml(task.title)}</h2>
        <p>${escapeHtml(task.criteria)}</p>
      </div>

      <div class="info-grid">
        <div>
          <span>Escrow Amount</span>
          <strong>${trimNumber(task.amount)} GEN</strong>
        </div>
        <div>
          <span>Deadline</span>
          <strong>${escapeHtml(task.deadline)}</strong>
        </div>
        <div>
          <span>Publisher</span>
          <strong class="addr">${task.creator ? shortAddress(task.creator) : "—"}</strong>
        </div>
        <div>
          <span>Contractor</span>
          <strong class="addr">${task.claimedBy ? shortAddress(task.claimedBy) : "Not claimed yet"}</strong>
        </div>
      </div>

      ${renderDeliverySection(task)}
      ${renderChainRecord(task)}
      ${renderVerdict(task)}
    </div>
  `;

  const deliveryForm = dom.detailPanel.querySelector("#deliveryForm");
  if (deliveryForm) {
    deliveryForm.addEventListener("submit", (e) => {
      e.preventDefault();
      submitDelivery(task.id, new FormData(deliveryForm).get("delivery"));
    });
  }

  dom.detailPanel.querySelector("#claimTask")?.addEventListener("click",  () => claimTask(task.id));
  dom.detailPanel.querySelector("#judgeTask")?.addEventListener("click",  () => judgeTask(task.id));
  dom.detailPanel.querySelector("#refreshChainStatus")?.addEventListener("click", () =>
    refreshTaskChainStatus(task.id, { notify: true })
  );
}

// ── Detail sub-sections ───────────────────────────────────────────────────────
function renderDeliverySection(task) {
  // Already has delivery – show it (all statuses past "submitted")
  if (task.delivery) {
    return `
      <div class="verdict-box">
        <span>Delivery</span>
        <p class="verdict-reason">${escapeHtml(task.delivery)}</p>
      </div>
    `;
  }

  // No wallet
  if (!state.wallet) {
    return `<p class="locked-note">Connect wallet to interact with this task.</p>`;
  }

  // Open task
  if (task.status === "open") {
    if (isCreator(task)) {
      return `<p class="locked-note">Waiting for a contractor to submit a delivery.</p>`;
    }
    // Contractor: submit directly (contract allows claim+submit in one step)
    return `
      <form class="delivery-form" id="deliveryForm">
        <label>
          Submit Delivery
          <textarea name="delivery" rows="4"
            placeholder="Paste a link or describe the completed work…" required></textarea>
        </label>
        <button class="primary-button" type="submit">Submit Delivery</button>
      </form>
    `;
  }

  // Claimed task
  if (task.status === "claimed") {
    if (isCreator(task)) {
      return `<p class="locked-note">Task claimed by ${shortAddress(task.claimedBy)} — waiting for their delivery.</p>`;
    }
    if (isClaimer(task)) {
      return `
        <form class="delivery-form" id="deliveryForm">
          <label>
            Submit Your Delivery
            <textarea name="delivery" rows="4"
              placeholder="Paste a link or describe the completed work…" required></textarea>
          </label>
          <button class="primary-button" type="submit">Submit Delivery</button>
        </form>
      `;
    }
    return `<p class="locked-note">Task is claimed by another contractor.</p>`;
  }

  return "";
}

function renderVerdict(task) {
  // Show completed verdict
  if (task.verdict) {
    const cls    = task.verdict.passed ? "pass" : "fail";
    const action = task.verdict.passed
      ? "✓ Escrow released to contractor"
      : "✗ Escrow refunded to publisher";
    return `
      <div class="verdict-box ${cls}">
        <div class="verdict-header">
          <div>
            <span>GenLayer AI Verdict</span>
            <strong>${task.verdict.passed ? "Passed" : "Failed"} · ${task.verdict.confidence}% confidence</strong>
          </div>
          <span class="status-badge ${task.verdict.passed ? "judged-pass" : "judged-fail"}">${action}</span>
        </div>
        <p class="verdict-reason">${escapeHtml(task.verdict.reason)}</p>
      </div>
    `;
  }

  if (task.status !== "submitted") return "";

  if (!state.wallet) {
    return `<p class="locked-note">Connect wallet to trigger the verdict.</p>`;
  }

  if (isCreator(task)) {
    return `
      <button class="primary-button" id="judgeTask" type="button">
        Trigger GenLayer Verdict
      </button>
    `;
  }

  if (isClaimer(task)) {
    return `<p class="locked-note">Delivery submitted — waiting for the publisher to trigger the verdict.</p>`;
  }

  return `<p class="locked-note">Awaiting verdict from the publisher.</p>`;
}

function renderChainRecord(task) {
  const record = task.chainRecord || {};
  const hashes = [
    ["Create Tx",  record.createTxHash,  record.createStatus],
    ["Claim Tx",   record.claimTxHash,   record.claimStatus],
    ["Submit Tx",  record.submitTxHash,  record.submitStatus],
    ["Verdict Tx", record.verdictTxHash, record.verdictStatus],
  ].filter(([, hash]) => hash);

  if (!hashes.length) return "";

  return `
    <div class="verdict-box">
      <div class="chain-header">
        <span>On-chain Record</span>
        <button class="text-button" id="refreshChainStatus" type="button">Check Status</button>
      </div>
      ${hashes.map(([label, hash, status]) =>
        `<p class="chain-line">
           <strong>${label}</strong>
           <span>${escapeHtml(shortHash(hash))}${status ? ` · ${escapeHtml(formatChainStatus(status))}` : ""}</span>
         </p>`
      ).join("")}
    </div>
  `;
}

// ── Wallet ────────────────────────────────────────────────────────────────────
async function restoreConnectedWallet() {
  const wallet = getSelectedWallet();
  if (!wallet) return;
  try {
    const accounts = await wallet.provider.request({ method: "eth_accounts" });
    state.wallet = accounts[0] || "";
    wallet.provider.on?.("accountsChanged", (accs) => {
      state.wallet = accs[0] || "";
      render();
      toast(state.wallet ? "Wallet account updated." : "Wallet disconnected.");
    });
  } catch {
    state.wallet = "";
  } finally {
    render();
  }
}

async function connectWallet() {
  const provider = getMetaMaskProvider();
  if (!provider) {
    toast("MetaMask not found. Please install MetaMask.");
    window.open("https://metamask.io", "_blank");
    return;
  }
  try {
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    state.wallet = accounts[0] || "";
    state._walletProvider = provider;
    render();
    toast("Wallet connected.");
  } catch (error) {
    toast(error?.message || "Wallet connection cancelled.");
  }
}

function getMetaMaskProvider() {
  const eth = window.ethereum;
  if (!eth) return null;
  if (Array.isArray(eth.providers)) {
    return eth.providers.find(
      (p) => p.isMetaMask && !p.isPhantom && !p.isKeplr && !p._keplr && !p.isBrave && !p.isCoinbaseWallet
    ) || null;
  }
  if (eth.isMetaMask && !eth.isPhantom && !eth.isKeplr && !eth._keplr) return eth;
  return null;
}

// ── Actions ───────────────────────────────────────────────────────────────────
async function createTask() {
  if (!requireWallet()) return;
  const { titleResult, criteriaResult, allValid } = updateFormValidity();
  if (!allValid) {
    toast(!titleResult.ok ? titleResult.msg : criteriaResult.msg);
    (!titleResult.ok ? dom.taskTitle : dom.taskCriteria)?.focus();
    return;
  }

  const draft = {
    id:       crypto.randomUUID(),
    title:    dom.taskTitle.value.trim(),
    criteria: dom.taskCriteria.value.trim(),
    amount:   Number(dom.taskAmount.value),
    deadline: dom.taskDeadline.value,
    creator:  state.wallet,
    network:  state.network,
  };

  let chainRecord;
  try {
    toast(`Connecting to ${networks[state.network].label}, sending create_task…`);
    chainRecord = await createChainTask({
      task: draft, wallet: state.wallet, network: state.network, provider: getWalletProvider(),
    });
  } catch (error) {
    toast(error.message || "Failed to create on-chain task.");
    return;
  }

  const task = {
    ...draft,
    status:    "open",
    delivery:  "",
    verdict:   null,
    claimedBy: "",
    chainRecord,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const saved = await createTaskRecord(draft, task);
  state.tasks.unshift(saved);
  state.selectedId = saved.id;
  dom.taskForm.reset();
  dom.taskDeadline.value = nextDate(10);
  render();
  toast("Task created. Transaction pending on-chain.");
  window.setTimeout(() => refreshTaskChainStatus(saved.id), 3000);
}

async function claimTask(taskId) {
  if (!requireWallet()) return;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  if (isCreator(task)) { toast("You cannot claim your own task."); return; }

  try {
    toast("Sending claim_task transaction…");
    const chainRecord = await claimChainTask({
      task, wallet: state.wallet, network: state.network, provider: getWalletProvider(),
    });
    task.claimedBy = state.wallet;
    task.status    = "claimed";
    task.chainRecord = chainRecord;
    task.updatedAt = new Date().toISOString();
  } catch (error) {
    toast(error.message || "Failed to claim task on-chain.");
    return;
  }

  await updateTaskRecord(task.id, { claimedBy: task.claimedBy, status: task.status, chainRecord: task.chainRecord });
  render();
  toast("Task claimed. You can now submit your delivery.");
}

async function submitDelivery(taskId, delivery) {
  if (!requireWallet()) return;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  if (isCreator(task)) { toast("Publishers cannot submit deliveries."); return; }

  const trimmed = String(delivery).trim();
  if (!trimmed) { toast("Delivery cannot be empty."); return; }

  try {
    toast("Sending submit_work transaction…");
    task.chainRecord = await submitChainDelivery({
      task, delivery: trimmed, wallet: state.wallet, network: state.network, provider: getWalletProvider(),
    });
  } catch (error) {
    toast(error.message || "Failed to submit delivery on-chain.");
    return;
  }

  task.delivery    = trimmed;
  task.status      = "submitted";
  task.claimedBy   = state.wallet;
  task.submittedBy = state.wallet;
  task.updatedAt   = new Date().toISOString();

  await updateTaskRecord(task.id, {
    delivery: task.delivery, status: task.status,
    claimedBy: task.claimedBy, submittedBy: task.submittedBy, chainRecord: task.chainRecord,
  });
  render();
  toast("Delivery submitted. Transaction pending on-chain.");
  window.setTimeout(() => refreshTaskChainStatus(task.id), 3000);
}

async function judgeTask(taskId) {
  if (!requireWallet()) return;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  if (!isCreator(task)) { toast("Only the publisher can trigger the verdict."); return; }

  try {
    toast("Triggering AI verdict on GenLayer… this may take a minute.");
    const chainResult = await judgeChainTask({
      task, wallet: state.wallet, network: state.network, provider: getWalletProvider(),
    });

    const verdict = chainResult.verdict || simulateVerdict(task);
    task.verdict     = { ...verdict, source: hasRealContract() ? "genlayer" : "mock" };
    task.status      = verdict.passed ? "judged_pass" : "judged_fail";
    task.judgedBy    = state.wallet;
    task.chainRecord = chainResult.chainRecord;
  } catch (error) {
    // Fallback to local simulation if contract call fails
    const simulated  = simulateVerdict(task);
    task.verdict     = { ...simulated, source: "mock" };
    task.status      = simulated.passed ? "judged_pass" : "judged_fail";
    task.judgedBy    = state.wallet;
    toast(`On-chain verdict failed, used simulation. (${error.message})`);
  }

  task.updatedAt = new Date().toISOString();
  await updateTaskRecord(task.id, {
    verdict: task.verdict, status: task.status,
    judgedBy: task.judgedBy, chainRecord: task.chainRecord,
  });
  render();
  toast("Verdict complete.");
}

// ── Chain status polling ──────────────────────────────────────────────────────
async function refreshPendingChainStatuses() {
  if (!hasRealContract()) return;
  const pending = state.tasks.filter(hasUnfinalizedChainStatus);
  for (const task of pending.slice(0, 4)) await refreshTaskChainStatus(task.id);
}

async function refreshTaskChainStatus(taskId, options = {}) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task?.chainRecord || !hasRealContract()) return;

  const nextRecord = { ...task.chainRecord };
  let changed = false;
  const checks = [
    ["createTxHash",  "createStatus"],
    ["claimTxHash",   "claimStatus"],
    ["submitTxHash",  "submitStatus"],
    ["verdictTxHash", "verdictStatus"],
  ];

  try {
    for (const [hashKey, statusKey] of checks) {
      const hash = nextRecord[hashKey];
      if (!hash || nextRecord[statusKey] === "finalized") continue;
      const txStatus = await getChainTxStatus({ txHash: hash, network: nextRecord.network || state.network });
      if (txStatus.status && txStatus.status !== nextRecord[statusKey]) {
        nextRecord[statusKey] = txStatus.status;
        changed = true;
      }
    }
  } catch (error) {
    if (options.notify) toast(error.message || "Failed to fetch on-chain status.");
    return;
  }

  if (!changed) { if (options.notify) toast("No status change yet."); return; }
  task.chainRecord = nextRecord;
  await updateTaskRecord(task.id, { chainRecord: nextRecord });
  render();
  if (options.notify) toast("On-chain status updated.");
}

function hasUnfinalizedChainStatus(task) {
  const r = task.chainRecord || {};
  return [
    ["createTxHash",  "createStatus"],
    ["claimTxHash",   "claimStatus"],
    ["submitTxHash",  "submitStatus"],
    ["verdictTxHash", "verdictStatus"],
  ].some(([hk, sk]) => r[hk] && r[sk] !== "finalized");
}

// ── API helpers ───────────────────────────────────────────────────────────────
async function refreshTasks() {
  state.tasks = await loadTasks();
  if (!state.selectedId || !state.tasks.some((t) => t.id === state.selectedId)) {
    state.selectedId = state.tasks[0]?.id || "";
  }
  render();
  refreshPendingChainStatuses();
}

async function loadTasks() {
  try {
    const res  = await fetch("/api/tasks");
    if (!res.ok) throw new Error("API unavailable");
    const data = await res.json();
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.apiOnline = true;
    return tasks.length ? tasks : structuredClone(initialTasks);
  } catch {
    state.apiOnline = false;
    return loadLocalTasks();
  }
}

async function createTaskRecord(draft, fallback) {
  try {
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
    if (!res.ok) throw new Error("Create failed");
    const data = await res.json();
    state.apiOnline = true;
    return data.task;
  } catch {
    state.apiOnline = false;
    saveLocalTasks([fallback, ...state.tasks]);
    return fallback;
  }
}

async function updateTaskRecord(taskId, patch) {
  try {
    const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error("Update failed");
    state.apiOnline = true;
  } catch {
    state.apiOnline = false;
    saveLocalTasks(state.tasks);
  }
}

function loadLocalTasks() {
  try {
    const tasks = JSON.parse(localStorage.getItem("verdict-desk-tasks") || "[]");
    return Array.isArray(tasks) && tasks.length ? tasks : structuredClone(initialTasks);
  } catch {
    return structuredClone(initialTasks);
  }
}

function saveLocalTasks(tasks) {
  localStorage.setItem("verdict-desk-tasks", JSON.stringify(tasks));
}

// ── Wallet selection helpers ───────────────────────────────────────────────────
function getWalletProvider()           { return getSelectedWallet()?.provider || null; }
function requireWallet()               { if (state.wallet) return true; toast("Please connect your wallet first."); dom.connectWallet.focus(); return false; }
function filteredTasks() {
  if (state.filter === "submitted") return state.tasks.filter((t) => t.status === "submitted");
  if (state.filter === "judged")    return state.tasks.filter((t) => t.status.startsWith("judged"));
  return state.tasks;
}
function selectedTask() { return state.tasks.find((t) => t.id === state.selectedId) || state.tasks[0]; }

function getWalletOptions() {
  const wallets = [];
  announcedWallets.forEach((w) => addWalletOption(wallets, w.provider, w.name, w.rdns));
  if (window.okxwallet) addWalletOption(wallets, window.okxwallet.ethereum || window.okxwallet, "OKX Wallet", "com.okx.wallet");
  const eth = window.ethereum;
  if (eth) {
    if (Array.isArray(eth.providers)) eth.providers.forEach((p) => addWalletOption(wallets, p));
    else addWalletOption(wallets, eth);
  }
  return wallets.sort((a, b) => walletPriority(a) - walletPriority(b));
}

function addWalletOption(wallets, provider, name = "", rdns = "") {
  if (!provider?.request || wallets.some((w) => w.provider === provider)) return;
  if (!provider.isMetaMask || provider.isPhantom || provider.isKeplr || provider._keplr) return;
  const key = walletKey(provider, name, rdns, wallets.length);
  if (wallets.some((w) => w.key === key)) return;
  wallets.push({ provider, name: name || labelWalletProvider(provider), key });
}

function getSelectedWallet(wallets = getWalletOptions()) {
  if (!wallets.length) return null;
  const sel = wallets.find((w) => w.key === state.walletProviderKey);
  if (sel) return sel;
  state.walletProviderKey = wallets[0].key;
  return wallets[0];
}

function labelWalletProvider(p) {
  if (p?.isMetaMask) return "MetaMask";
  if (p?.isOkxWallet || p?.isOKExWallet || p?.isOKXWallet) return "OKX Wallet";
  return "Injected Wallet";
}

function walletKey(p, name, rdns, idx) {
  if (p?.isMetaMask) return "metamask";
  if (p?.isOkxWallet || p?.isOKExWallet || p?.isOKXWallet || /okx/i.test(`${name} ${rdns}`)) return "okx";
  return `${rdns || name || "wallet"}-${idx}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function walletPriority(w) { return w.key === "metamask" ? 1 : w.key === "okx" ? 2 : 10; }
function isUnsupportedProtocol() { return window.location.protocol === "file:"; }

// ── Fallback local verdict simulation ─────────────────────────────────────────
function simulateVerdict(task) {
  const criteriaWords = tokenize(task.criteria);
  const deliveryWords = tokenize(task.delivery);
  const matched = criteriaWords.filter((w) => deliveryWords.includes(w));
  const score   = criteriaWords.length ? matched.length / criteriaWords.length : 0;
  const hasLink = /^https?:\/\//i.test(task.delivery) || task.delivery.length > 28;
  const passed  = score >= 0.18 || hasLink;
  const confidence = Math.min(96, Math.max(58, Math.round(score * 100 + (hasLink ? 22 : 8))));
  return {
    passed,
    confidence,
    reason: passed
      ? "Delivery covers the key acceptance criteria and provides verifiable evidence. Validators recommend releasing the escrow."
      : "Delivery does not sufficiently match the acceptance criteria. Validators recommend withholding the escrow.",
    judgedAt: new Date().toISOString(),
  };
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function tokenize(text) {
  return String(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1);
}
function shortAddress(addr) { return `${addr.slice(0, 6)}…${addr.slice(-4)}`; }
function shortHash(hash) { const v = String(hash || ""); return v.length <= 18 ? v : `${v.slice(0, 10)}…${v.slice(-8)}`; }
function formatChainStatus(s) {
  return { pending: "Pending", accepted: "Accepted", finalized: "Finalized", failed: "Failed" }[s] || s;
}
function trimNumber(v) { return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }); }
function nextDate(days) { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10); }
function escapeHtml(v) {
  return String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");
}
function toast(message) {
  document.querySelector(".toast")?.remove();
  const node = document.createElement("div");
  node.className = "toast";
  node.setAttribute("role", "status");
  node.textContent = message;
  document.body.append(node);
  window.setTimeout(() => node.remove(), 3200);
}
