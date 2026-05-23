import {
  createChainTask,
  getChainTxStatus,
  hasRealContract,
  judgeChainTask,
  submitChainDelivery,
} from "./genlayer-client.js";

const networks = {
  studionet: {
    label: "Studionet",
    rpcUrl: "https://studio.genlayer.com/api",
    chainId: 61999,
    hexChainId: "0xf22f",
  },
  localnet: {
    label: "Localnet",
    rpcUrl: "http://localhost:4000/api",
    chainId: 61127,
    hexChainId: "0xeec7",
  },
  bradbury: {
    label: "Bradbury",
    rpcUrl: "https://rpc-bradbury.genlayer.com",
    chainId: 4221,
    hexChainId: "0x107d",
  },
};

const statusMap = {
  open: { label: "待交付", className: "" },
  submitted: { label: "Pending", className: "submitted" },
  judged_pass: { label: "Passed", className: "judged-pass" },
  judged_fail: { label: "Failed", className: "judged-fail" },
};

const initialTasks = [
  {
    id: crypto.randomUUID(),
    title: "Design SaaS 产品 Logo",
    criteria:
      "交付一个适合 B2B SaaS 的简洁 Logo，必须包含深色和浅色两个版本，不能使用明显的模板图形。",
    amount: 35,
    deadline: nextDate(7),
    status: "submitted",
    delivery:
      "https://example.com/logo-delivery - 包含 SVG、PNG、黑白版本，以及一页Brand使用说明。",
    verdict: null,
    createdAt: new Date().toISOString(),
  },
  {
    id: crypto.randomUUID(),
    title: "修复登录页移动端布局",
    criteria:
      "移动端宽度 390px 下登录卡片不可溢出，按钮文字完整显示，错误提示不能覆盖输入框。",
    amount: 18,
    deadline: nextDate(4),
    status: "open",
    delivery: "",
    verdict: null,
    createdAt: new Date().toISOString(),
  },
];

const state = {
  network: "studionet",
  wallet: "",
  walletProviderKey: "",
  tasks: structuredClone(initialTasks),
  selectedId: "",
  filter: "all",
  apiOnline: false,
  role: "publisher",
};

const localAppUrl = "http://127.0.0.1:4173/";
const announcedWallets = [];

const dom = {
  connectWallet: document.querySelector("#connectWallet"),
  walletStatus: null,
  walletChoice: null,
  openCreate: document.querySelector("#openCreate"),
  createPanel: document.querySelector("#createPanel"),
  taskForm: document.querySelector("#taskForm"),
  taskTitle: document.querySelector("#taskTitle"),
  taskCriteria: document.querySelector("#taskCriteria"),
  taskAmount: document.querySelector("#taskAmount"),
  taskDeadline: document.querySelector("#taskDeadline"),
  taskList: document.querySelector("#taskList"),
  taskTemplate: document.querySelector("#taskCardTemplate"),
  detailPanel: document.querySelector("#detailPanel"),
  filters: document.querySelectorAll("[data-filter]"),
  metricLocked: document.querySelector("#metricLocked"),
  metricOpen: document.querySelector("#metricOpen"),
  metricJudged: document.querySelector("#metricJudged"),
  roleSwitcher: document.querySelector("#roleSwitcher"),
  titleHint: document.querySelector("#titleHint"),
  criteriaHint: document.querySelector("#criteriaHint"),
  submitBtn: null,
};

// ===== 反女巫表单校验 =====
const TITLE_MIN = 5;
const TITLE_MAX = 80;
const CRITERIA_MIN = 50;
const CRITERIA_MAX = 2000;

function validateTitle(raw) {
  const value = String(raw || "").trim();
  if (!value) return { ok: false, msg: "Title is required" };
  if (value.length < TITLE_MIN) {
    return { ok: false, msg: `Title too short (${value.length}/${TITLE_MIN})` };
  }
  if (value.length > TITLE_MAX) {
    return { ok: false, msg: `Title too long (${value.length}/${TITLE_MAX})` };
  }
  // 全是数字（含空格/符号过滤）
  const lettersOnly = value.replace(/[\s\d\W_]/g, "");
  if (lettersOnly.length === 0) {
    return { ok: false, msg: "Title cannot be all digits or symbols" };
  }
  // 重复字符过多（如 aaaaaaaa）
  const uniqueChars = new Set(value.replace(/\s/g, "")).size;
  if (uniqueChars < 3) {
    return { ok: false, msg: "Title looks like spam (too few unique chars)" };
  }
  return { ok: true, msg: `Looks good (${value.length} chars)` };
}

function validateCriteria(raw) {
  const value = String(raw || "").trim();
  if (!value) return { ok: false, msg: "Criteria is required" };
  if (value.length < CRITERIA_MIN) {
    return { ok: false, msg: `Criteria too short (${value.length}/${CRITERIA_MIN})` };
  }
  if (value.length > CRITERIA_MAX) {
    return { ok: false, msg: `Criteria too long (${value.length}/${CRITERIA_MAX})` };
  }
  const uniqueChars = new Set(value.replace(/\s/g, "")).size;
  if (uniqueChars < 8) {
    return { ok: false, msg: "Criteria looks like spam (too few unique chars)" };
  }
  return { ok: true, msg: `Looks good (${value.length} chars)` };
}

function updateFormValidity() {
  const titleResult = validateTitle(dom.taskTitle?.value);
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
  if (dom.submitBtn && state.wallet) {
    dom.submitBtn.disabled = !allValid;
  }
  return { titleResult, criteriaResult, allValid };
}

window.addEventListener("eip6963:announceProvider", (event) => {
  const provider = event.detail?.provider;
  if (provider && !announcedWallets.some((wallet) => wallet.provider === provider)) {
    announcedWallets.push({
      provider,
      name: event.detail?.info?.name || labelWalletProvider(provider),
      rdns: event.detail?.info?.rdns || "",
    });
    render();
  }
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

boot();

async function boot() {
  dom.taskDeadline.value = nextDate(10);
  bindEvents();
  restoreConnectedWallet();
  render();
  await refreshTasks();
}

function bindEvents() {
  dom.filters.forEach((button) => {
    button.addEventListener("click", () => {
      state.filter = button.dataset.filter;
      renderTasks();
    });
  });

  dom.connectWallet.addEventListener("click", connectWallet);

  // 角色切换
  if (dom.roleSwitcher) {
    dom.roleSwitcher.querySelectorAll("[data-role]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.role = btn.dataset.role;
        dom.roleSwitcher.querySelectorAll("[data-role]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderCreatePanel();
        renderDetail();
      });
    });
  }
  dom.walletChoice?.addEventListener("change", () => {
    state.walletProviderKey = dom.walletChoice.value;
    renderNetwork();
  });
  if (dom.openCreate) {
    dom.openCreate.addEventListener("click", () => {
      if (!requireWallet()) return;
      dom.createPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      dom.taskTitle.focus();
    });
  }

  dom.taskForm.addEventListener("submit", (event) => {
    event.preventDefault();
    createTask();
  });

  // 反女巫：实时校验
  dom.submitBtn = dom.taskForm.querySelector('button[type="submit"]');
  dom.taskTitle?.addEventListener("input", updateFormValidity);
  dom.taskCriteria?.addEventListener("input", updateFormValidity);
  updateFormValidity();
}

function renderCreatePanel() {
  const panel = document.querySelector("#createPanel");
  if (!panel) return;
  panel.style.display = state.role === "publisher" ? "" : "none";
}

function render() {
  renderNetwork();
  renderMetrics();
  renderTasks();
  renderDetail();
  renderCreatePanel();
  syncWalletLockedControls();
  updateFormValidity();
}

function renderNetwork() {
  const wallets = getWalletOptions();
  const wallet = getSelectedWallet(wallets);
  syncWalletChoice(wallets);
  const wrongProtocol = isUnsupportedProtocol();
  dom.connectWallet.textContent = wrongProtocol
    ? "Wrong protocol"
    : state.wallet
      ? shortAddress(state.wallet)
      : wallet
        ? "Connect Wallet"
        : "未检测到钱包";
  if (dom.walletStatus) {
    dom.walletStatus.textContent = wrongProtocol
      ? `当前是 file:// 打开，请改用 ${localAppUrl}`
      : state.wallet
        ? `Passed ${wallet?.name || "钱包"} 连接 ${shortAddress(state.wallet)}`
        : wallet
          ? `检测到 ${wallet.name}，点击连接`
          : "未检测到 MetaMask 或 OKX 钱包，请在 Chrome 扩展里启用钱包";
    dom.walletStatus.classList.toggle("error", wrongProtocol || (!state.wallet && !wallet));
  }
}

function syncWalletLockedControls() {
  const locked = !state.wallet;
  dom.taskForm.querySelectorAll("input, textarea, button").forEach((control) => {
    control.disabled = locked;
  });
}

function renderMetrics() {
  const locked = state.tasks
    .filter((task) => !task.status.startsWith("judged"))
    .reduce((sum, task) => sum + Number(task.amount), 0);
  const open = state.tasks.filter((task) => task.status === "submitted").length;
  const judged = state.tasks.filter((task) => task.status.startsWith("judged")).length;

  dom.metricLocked.textContent = `${trimNumber(locked)} GEN`;
  dom.metricOpen.textContent = String(open);
  dom.metricJudged.textContent = String(judged);
}

function renderTasks() {
  dom.taskList.replaceChildren();

  const tasks = filteredTasks();
  if (!tasks.length) {
    const empty = document.createElement("p");
    empty.className = "criteria";
    empty.textContent = "当前筛选下没有任务。";
    dom.taskList.append(empty);
    return;
  }

  tasks.forEach((task) => {
    const node = dom.taskTemplate.content.firstElementChild.cloneNode(true);
    const status = statusMap[task.status] || statusMap.open;
    const badge = node.querySelector(".status-badge");

    node.classList.toggle("active", task.id === state.selectedId);
    badge.textContent = status.label;
    if (status.className) {
      badge.classList.add(status.className);
    }
    node.querySelector(".amount").textContent = `${trimNumber(task.amount)} GEN`;
    node.querySelector("h3").textContent = task.title;
    node.querySelector(".criteria").textContent = task.criteria;
    node.querySelector(".deadline").textContent = `Due ${task.deadline}`;
    node.querySelector("button").addEventListener("click", () => {
      state.selectedId = task.id;
      renderTasks();
      renderDetail();
    });
    node.addEventListener("click", (event) => {
      if (event.target.tagName !== "BUTTON") {
        state.selectedId = task.id;
        renderTasks();
        renderDetail();
      }
    });

    dom.taskList.append(node);
  });

  dom.filters.forEach((button) => {
    button.classList.toggle("active", button.dataset.filter === state.filter);
  });
}

function renderDetail() {
  const task = selectedTask();
  if (!task) {
    return;
  }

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
      </div>

      ${renderDeliverySection(task)}
      ${renderChainRecord(task)}
      ${renderVerdict(task)}
    </div>
  `;

  const deliveryForm = dom.detailPanel.querySelector("#deliveryForm");
  if (deliveryForm) {
    deliveryForm.addEventListener("submit", (event) => {
      event.preventDefault();
      submitDelivery(task.id, new FormData(deliveryForm).get("delivery"));
    });
  }

  const judgeButton = dom.detailPanel.querySelector("#judgeTask");
  if (judgeButton) {
    judgeButton.addEventListener("click", () => judgeTask(task.id));
  }

  const refreshChainButton = dom.detailPanel.querySelector("#refreshChainStatus");
  if (refreshChainButton) {
    refreshChainButton.addEventListener("click", () => refreshTaskChainStatus(task.id, { notify: true }));
  }
}

function renderDeliverySection(task) {
  if (task.delivery) {
    return `
      <div class="verdict-box">
        <span>Delivery</span>
        <p class="verdict-reason">${escapeHtml(task.delivery)}</p>
      </div>
    `;
  }
  // Contractor且任务未提交，显示提交表单
  if (state.role === "contractor" && task.status === "open") {
    return `
      <form class="delivery-form" id="deliveryForm">
        <label>
          Submit Delivery
          <textarea name="delivery" rows="4" placeholder="Enter delivery link or description, e.g. https://..." required></textarea>
        </label>
        <button class="primary-button" type="submit">Submit</button>
      </form>
    `;
  }

  const disabled = state.wallet ? "" : "disabled";
  return `
    ${state.wallet ? "" : `<p class="locked-note">Connect Wallet后才能Submit。</p>`}
    <form class="delivery-form" id="deliveryForm">
      <label>
        Submit链接或说明
        <textarea name="delivery" rows="4" placeholder="粘贴交付链接，或描述已完成内容" required ${disabled}></textarea>
      </label>
      <button class="secondary-button" type="submit" ${disabled}>Submit</button>
    </form>
  `;
}

function renderVerdict(task) {
  if (task.verdict) {
    const className = task.verdict.passed ? "pass" : "fail";
    const action = task.verdict.passed ? "释放托管资金给交付方" : "Escrow refunded to publisher";
    return `
      <div class="verdict-box ${className}">
        <div class="verdict-header">
          <div>
            <span>GenLayer Verdict</span>
            <strong>${task.verdict.passed ? "通过" : "Failed"} · ${task.verdict.confidence}%</strong>
          </div>
          <span class="status-badge ${task.verdict.passed ? "judged-pass" : "judged-fail"}">${action}</span>
        </div>
        <p class="verdict-reason">${escapeHtml(task.verdict.reason)}</p>
      </div>
    `;
  }

  if (!task.delivery) {
    return "";
  }

  return `
    ${state.wallet ? "" : `<p class="locked-note">Connect Wallet后才能触发裁决。</p>`}
    ${state.role === "publisher" ? `<button class="primary-button" id="judgeTask" type="button" ${state.wallet ? "" : "disabled"}>Trigger GenLayer Verdict</button>` : ""}
  `;
}

function renderChainRecord(task) {
  const record = task.chainRecord || {};
  const hashes = [
    ["Create Tx", record.createTxHash, record.createStatus],
    ["Submit Tx", record.submitTxHash, record.submitStatus],
    ["Verdict Tx", record.verdictTxHash, record.verdictStatus],
  ].filter(([, hash]) => hash);

  if (!hashes.length) return "";

  return `
    <div class="verdict-box">
      <div class="chain-header">
        <span>On-chain Record</span>
        <button class="text-button" id="refreshChainStatus" type="button">Check Chain Status</button>
      </div>
      ${hashes
        .map(
          ([label, hash, status]) =>
            `<p class="chain-line"><strong>${label}</strong><span>${escapeHtml(shortHash(hash))}${status ? ` · ${escapeHtml(formatChainStatus(status))}` : ""}</span></p>`,
        )
        .join("")}
    </div>
  `;
}

async function restoreConnectedWallet() {
  const wallet = getSelectedWallet();
  if (!wallet) return;

  try {
    const accounts = await wallet.provider.request({ method: "eth_accounts" });
    state.wallet = accounts[0] || "";
    wallet.provider.on?.("accountsChanged", (accounts) => {
      state.wallet = accounts[0] || "";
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
    toast("MetaMask Connected ✓");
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

async function createTask() {
  if (!requireWallet()) return;

  // 反女巫：再次后置校验（防止用户绕过禁用按钮）
  const { titleResult, criteriaResult, allValid } = updateFormValidity();
  if (!allValid) {
    if (!titleResult.ok) {
      toast(titleResult.msg);
      dom.taskTitle?.focus();
    } else if (!criteriaResult.ok) {
      toast(criteriaResult.msg);
      dom.taskCriteria?.focus();
    }
    return;
  }

  const draft = {
    id: crypto.randomUUID(),
    title: dom.taskTitle.value.trim(),
    criteria: dom.taskCriteria.value.trim(),
    amount: Number(dom.taskAmount.value),
    deadline: dom.taskDeadline.value,
    creator: state.wallet,
    network: state.network,
    contractTaskId: null,
    createTxHash: null,
  };

  let chainRecord;
  try {
    toast(`Connecting to ${networks[state.network].label}，发起 0 GEN Create Tx...`);
    chainRecord = await createChainTask({
      task: draft,
      wallet: state.wallet,
      network: state.network,
      provider: getWalletProvider(),
    });
    draft.chainRecord = chainRecord;
    draft.contractTaskId = chainRecord.contractTaskId;
    draft.createTxHash = chainRecord.createTxHash;
  } catch (error) {
    toast(error.message || "Failed to create on-chain task.");
    return;
  }

  const fallbackTask = {
    ...draft,
    status: "open",
    delivery: "",
    verdict: null,
    chainRecord,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const task = await createTaskRecord(draft, fallbackTask);
  state.tasks.unshift(task);
  state.selectedId = task.id;
  dom.taskForm.reset();
  dom.taskDeadline.value = nextDate(10);
  render();
  toast("任务已创建，0 GEN 交易已提交，链上Pending。");
  window.setTimeout(() => refreshTaskChainStatus(task.id), 3000);
}

async function submitDelivery(taskId, delivery) {
  if (!requireWallet()) return;

  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;

  task.delivery = String(delivery).trim();
  task.status = "submitted";
  task.submittedBy = state.wallet;
  try {
    task.chainRecord = await submitChainDelivery({
      task,
      delivery: task.delivery,
      wallet: state.wallet,
      network: state.network,
      provider: getWalletProvider(),
    });
  } catch (error) {
    toast(error.message || "Failed to submit on-chain delivery.");
    return;
  }
  task.updatedAt = new Date().toISOString();
  await updateTaskRecord(task.id, {
    delivery: task.delivery,
    status: task.status,
    submittedBy: task.submittedBy,
    chainRecord: task.chainRecord,
  });
  render();
  toast("交付已提交，链上交易Pending。");
  window.setTimeout(() => refreshTaskChainStatus(task.id), 3000);
}

async function judgeTask(taskId) {
  if (!requireWallet()) return;

  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;

  let chainResult;
  try {
    chainResult = await judgeChainTask({
      task,
      wallet: state.wallet,
      network: state.network,
      provider: getWalletProvider(),
    });
  } catch (error) {
    toast(error.message || "On-chain verdict failed.");
    return;
  }

  const result = chainResult.verdict || simulateVerdict(task);
  task.verdict = {
    ...result,
    source: hasRealContract() ? "genlayer" : "mock",
  };
  task.status = result.passed ? "judged_pass" : "judged_fail";
  task.judgedBy = state.wallet;
  task.chainRecord = chainResult.chainRecord;
  task.updatedAt = new Date().toISOString();
  await updateTaskRecord(task.id, {
    verdict: task.verdict,
    status: task.status,
    judgedBy: task.judgedBy,
    chainRecord: task.chainRecord,
  });
  render();
  toast("Verdict complete.");
}

function requireWallet() {
  if (state.wallet) return true;
  toast("请先Connect Wallet。");
  dom.connectWallet.focus();
  return false;
}

function getWalletProvider() {
  return getSelectedWallet()?.provider || null;
}

function getWalletOptions() {
  const wallets = [];
  announcedWallets.forEach((wallet) => {
    addWalletOption(wallets, wallet.provider, wallet.name, wallet.rdns);
  });

  if (window.okxwallet) {
    addWalletOption(wallets, window.okxwallet.ethereum || window.okxwallet, "OKX Wallet", "com.okx.wallet");
  }

  const ethereum = window.ethereum;
  if (ethereum) {
    if (Array.isArray(ethereum.providers)) {
      ethereum.providers.forEach((provider) => addWalletOption(wallets, provider));
    } else {
      addWalletOption(wallets, ethereum);
    }
  }

  return wallets.sort((a, b) => walletPriority(a) - walletPriority(b));
}

function addWalletOption(wallets, provider, name = "", rdns = "") {
  if (!provider?.request || wallets.some((wallet) => wallet.provider === provider)) return;
  if (!provider.isMetaMask || provider.isPhantom || provider.isKeplr || provider._keplr) return;
  const key = walletKey(provider, name, rdns, wallets.length);
  if (wallets.some((wallet) => wallet.key === key)) return;
  const wallet = {
    provider,
    name: name || labelWalletProvider(provider),
    key,
  };
  wallets.push(wallet);
}

function getSelectedWallet(wallets = getWalletOptions()) {
  if (!wallets.length) return null;
  const selected = wallets.find((wallet) => wallet.key === state.walletProviderKey);
  if (selected) return selected;
  state.walletProviderKey = wallets[0].key;
  return wallets[0];
}

function syncWalletChoice(wallets) {
  if (!dom.walletChoice) return;
  dom.walletChoice.replaceChildren();

  if (!wallets.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "未检测到钱包";
    dom.walletChoice.append(option);
    dom.walletChoice.disabled = true;
    return;
  }

  dom.walletChoice.disabled = false;
  wallets.forEach((wallet) => {
    const option = document.createElement("option");
    option.value = wallet.key;
    option.textContent = wallet.name;
    option.selected = wallet.key === state.walletProviderKey;
    dom.walletChoice.append(option);
  });
}

function labelWalletProvider(provider) {
  if (provider?.isMetaMask) return "MetaMask";
  if (provider?.isOkxWallet || provider?.isOKExWallet || provider?.isOKXWallet) return "OKX Wallet";
  return "Injected Wallet";
}

function walletKey(provider, name, rdns, index) {
  if (provider?.isMetaMask) return "metamask";
  if (provider?.isOkxWallet || provider?.isOKExWallet || provider?.isOKXWallet || /okx/i.test(`${name} ${rdns}`)) {
    return "okx";
  }
  return `${rdns || name || "wallet"}-${index}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function walletPriority(wallet) {
  if (wallet.key === "metamask") return 1;
  if (wallet.key === "okx") return 2;
  return 10;
}

function isUnsupportedProtocol() {
  return window.location.protocol === "file:";
}

function simulateVerdict(task) {
  const criteriaWords = tokenize(task.criteria);
  const deliveryWords = tokenize(task.delivery);
  const matched = criteriaWords.filter((word) => deliveryWords.includes(word));
  const score = criteriaWords.length ? matched.length / criteriaWords.length : 0;
  const hasLink = /^https?:\/\//i.test(task.delivery) || task.delivery.length > 28;
  const passed = score >= 0.18 || hasLink;
  const confidence = Math.min(96, Math.max(58, Math.round(score * 100 + (hasLink ? 22 : 8))));

  return {
    passed,
    confidence,
    reason: passed
      ? `Delivery覆盖了验收标准中的关键要求，并提供了可核验的说明或链接。验证者建议执行放款。`
      : `Delivery与验收标准的匹配度偏低，且缺少足够可核验材料。验证者建议暂不放款。`,
    judgedAt: new Date().toISOString(),
  };
}

function filteredTasks() {
  if (state.filter === "submitted") {
    return state.tasks.filter((task) => task.status === "submitted");
  }
  if (state.filter === "judged") {
    return state.tasks.filter((task) => task.status.startsWith("judged"));
  }
  return state.tasks;
}

function selectedTask() {
  return state.tasks.find((task) => task.id === state.selectedId) || state.tasks[0];
}

async function refreshTasks() {
  state.tasks = await loadTasks();
  if (!state.selectedId || !state.tasks.some((task) => task.id === state.selectedId)) {
    state.selectedId = state.tasks[0]?.id || "";
  }
  render();
  refreshPendingChainStatuses();
}

async function refreshPendingChainStatuses() {
  if (!hasRealContract()) return;

  const pendingTasks = state.tasks.filter((task) => hasUnfinalizedChainStatus(task));
  for (const task of pendingTasks.slice(0, 4)) {
    await refreshTaskChainStatus(task.id);
  }
}

async function refreshTaskChainStatus(taskId, options = {}) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task?.chainRecord || !hasRealContract()) return;

  const nextRecord = { ...task.chainRecord };
  let changed = false;
  const checks = [
    ["createTxHash", "createStatus"],
    ["submitTxHash", "submitStatus"],
    ["verdictTxHash", "verdictStatus"],
  ];

  try {
    for (const [hashKey, statusKey] of checks) {
      const hash = nextRecord[hashKey];
      if (!hash || nextRecord[statusKey] === "finalized") continue;

      const txStatus = await getChainTxStatus({
        txHash: hash,
        network: nextRecord.network || task.network || state.network,
      });
      if (txStatus.status && txStatus.status !== nextRecord[statusKey]) {
        nextRecord[statusKey] = txStatus.status;
        changed = true;
      }
    }
  } catch (error) {
    if (options.notify) toast(error.message || "链上状态查询失败。");
    return;
  }

  if (!changed) {
    if (options.notify) toast("链上状态暂无变化。");
    return;
  }

  task.chainRecord = nextRecord;
  await updateTaskRecord(task.id, { chainRecord: nextRecord });
  render();
  if (options.notify) toast("链上状态已刷新。");
}

function hasUnfinalizedChainStatus(task) {
  const record = task.chainRecord || {};
  return [
    ["createTxHash", "createStatus"],
    ["submitTxHash", "submitStatus"],
    ["verdictTxHash", "verdictStatus"],
  ].some(([hashKey, statusKey]) => record[hashKey] && record[statusKey] !== "finalized");
}

async function loadTasks() {
  try {
    const response = await fetch("/api/tasks");
    if (!response.ok) throw new Error("API unavailable");
    const data = await response.json();
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.apiOnline = true;
    return Array.isArray(tasks) && tasks.length ? tasks : structuredClone(initialTasks);
  } catch {
    state.apiOnline = false;
    return loadLocalTasks();
  }
}

async function createTaskRecord(draft, fallbackTask) {
  try {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
    if (!response.ok) throw new Error("Create failed");
    const data = await response.json();
    state.apiOnline = true;
    return data.task;
  } catch {
    state.apiOnline = false;
    saveLocalTasks([fallbackTask, ...state.tasks]);
    return fallbackTask;
  }
}

async function updateTaskRecord(taskId, patch) {
  try {
    const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!response.ok) throw new Error("Update failed");
    state.apiOnline = true;
  } catch {
    state.apiOnline = false;
    saveLocalTasks(state.tasks);
  }
}

function loadLocalTasks() {
  const stored = localStorage.getItem("verdict-desk-tasks");
  if (!stored) return structuredClone(initialTasks);

  try {
    const tasks = JSON.parse(stored);
    return Array.isArray(tasks) && tasks.length ? tasks : structuredClone(initialTasks);
  } catch {
    return structuredClone(initialTasks);
  }
}

function saveLocalTasks(tasks) {
  localStorage.setItem("verdict-desk-tasks", JSON.stringify(tasks));
}

function buildChainRecord(existing = {}) {
  return {
    network: state.network,
    contractTaskId: existing.contractTaskId || null,
    createTxHash: existing.createTxHash || null,
    verdictTxHash: existing.verdictTxHash || null,
  };
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1);
}

function shortAddress(address) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function shortHash(hash) {
  const value = String(hash || "");
  if (value.length <= 18) return value;
  return `${value.slice(0, 10)}...${value.slice(-8)}`;
}

function formatChainStatus(status) {
  const labels = {
    pending: "Pending",
    accepted: "已接收",
    finalized: "Finalized",
    failed: "失败",
  };
  return labels[status] || status;
}

function trimNumber(value) {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function nextDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toast(message) {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const node = document.createElement("div");
  node.className = "toast";
  node.setAttribute("role", "status");
  node.textContent = message;
  document.body.append(node);
  window.setTimeout(() => node.remove(), 2800);
}
