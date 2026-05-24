import { createClient } from "genlayer-js";
import { localnet, studionet, testnetBradbury } from "genlayer-js/chains";
import { ExecutionResult, TransactionStatus } from "genlayer-js/types";

const CONTRACT_ADDRESS = import.meta.env.VITE_GENLAYER_CONTRACT_ADDRESS || "";

const chainByNetwork = {
  localnet,
  studionet,
  bradbury: testnetBradbury,
};

const STUDIO_WALLET_GAS_FLOOR = 8_000_000n;

export function hasRealContract() {
  return Boolean(CONTRACT_ADDRESS);
}

// ── Create task ──────────────────────────────────────────────────────────────
export async function createChainTask({ task, wallet, network, provider }) {
  requireContractAddress();
  const writeClient = await createWriteClient({ wallet, network, provider });
  const txHash = await writeClient.writeContract({
    address: CONTRACT_ADDRESS,
    functionName: "create_task",
    args: [task.id, task.title, task.criteria, String(task.amount), task.deadline],
    value: BigInt(0),
  });
  return {
    network,
    contractTaskId: task.id,
    createTxHash: txHash,
    submitTxHash: null,
    verdictTxHash: null,
    createStatus: "pending",
    submitStatus: null,
    verdictStatus: null,
  };
}

// ── Claim task ───────────────────────────────────────────────────────────────
export async function claimChainTask({ task, wallet, network, provider }) {
  requireContractAddress();
  const writeClient = await createWriteClient({ wallet, network, provider });
  const txHash = await writeClient.writeContract({
    address: CONTRACT_ADDRESS,
    functionName: "claim_task",
    args: [task.id],
    value: BigInt(0),
  });
  return {
    ...(task.chainRecord || {}),
    network,
    claimTxHash: txHash,
    claimStatus: "pending",
  };
}

// ── Submit delivery ──────────────────────────────────────────────────────────
export async function submitChainDelivery({ task, delivery, wallet, network, provider }) {
  requireContractAddress();
  const writeClient = await createWriteClient({ wallet, network, provider });
  const txHash = await writeClient.writeContract({
    address: CONTRACT_ADDRESS,
    functionName: "submit_work",
    args: [task.id, delivery],
    value: BigInt(0),
  });
  return {
    ...(task.chainRecord || {}),
    network,
    submitTxHash: txHash,
    submitStatus: "pending",
  };
}

// ── Judge task ───────────────────────────────────────────────────────────────
export async function judgeChainTask({ task, wallet, network, provider }) {
  requireContractAddress();
  const writeClient = await createWriteClient({ wallet, network, provider });
  const txHash = await writeClient.writeContract({
    address: CONTRACT_ADDRESS,
    functionName: "judge_task",
    args: [task.id],
    value: BigInt(0),
  });

  const receipt = await waitForAcceptedTx({ txHash, network });
  assertSuccessfulExecution(receipt);

  const readClient = createReadClient(network);
  const taskJson = await readClient.readContract({
    address: CONTRACT_ADDRESS,
    functionName: "get_task",
    args: [task.id],
  });

  const onchainTask = JSON.parse(String(taskJson));
  return {
    chainRecord: {
      ...(task.chainRecord || {}),
      network,
      verdictTxHash: txHash,
      verdictStatus: "finalized",
    },
    verdict: {
      passed: Boolean(onchainTask.verdict_passed),
      confidence: Number(onchainTask.confidence || 0),
      reason: String(onchainTask.verdict_reason || ""),
      judgedAt: new Date().toISOString(),
    },
    onchainCreator: onchainTask.creator || "",
    onchainClaimedBy: onchainTask.claimed_by || "",
  };
}

// ── Poll tx status ───────────────────────────────────────────────────────────
export async function getChainTxStatus({ txHash, network }) {
  const readClient = createReadClient(network);
  const tx = await readClient.getTransaction({ hash: txHash });
  const validatorResults = Array.isArray(tx?.consensus_data?.validators)
    ? tx.consensus_data.validators.map((v) => v?.execution_result).filter(Boolean)
    : [];

  return {
    status: normalizeTxStatus(tx),
    statusName: tx?.statusName || "",
    resultName: tx?.result_name || tx?.resultName || "",
    validatorResults,
  };
}

// ── Internals ────────────────────────────────────────────────────────────────
async function createWriteClient({ wallet, network, provider }) {
  const walletProvider = provider || getWalletProvider();
  if (!walletProvider) throw new Error("Wallet provider is required for GenLayer writes.");
  if (!wallet || !/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error("Invalid wallet address.");

  const client = createClient({
    chain: getChain(network),
    account: wallet,
    provider: createWalletProvider(network, walletProvider, wallet),
  });
  await switchWalletNetwork(network, walletProvider);
  return client;
}

function createReadClient(network) {
  return createClient({ chain: getChain(network) });
}

async function waitForAcceptedTx({ txHash, network }) {
  const readClient = createReadClient(network);
  return readClient.waitForTransactionReceipt({
    hash: txHash,
    status: TransactionStatus.ACCEPTED,
    fullTransaction: false,
  });
}

function assertSuccessfulExecution(receipt) {
  if (!receipt?.txExecutionResultName) return;
  if (receipt.txExecutionResultName === ExecutionResult.FINISHED_WITH_ERROR) {
    throw new Error("GenLayer contract execution failed.");
  }
}

function normalizeTxStatus(tx) {
  const statusName = String(tx?.statusName || "").toLowerCase();
  const resultName = String(tx?.result_name || tx?.resultName || "").toLowerCase();
  const validatorResults = Array.isArray(tx?.consensus_data?.validators)
    ? tx.consensus_data.validators.map((v) => String(v?.execution_result || "").toLowerCase())
    : [];

  if (
    statusName === "finalized" &&
    (resultName === "majority_agree" || validatorResults.some((r) => r === "success"))
  ) return "finalized";
  if (statusName === "finalized") return "finalized";
  if (statusName === "accepted") return "accepted";
  if (statusName === "undetermined" || statusName === "pending" || !statusName) return "pending";
  return statusName;
}

function getChain(network) {
  return chainByNetwork[network] || testnetBradbury;
}

function createWalletProvider(network, walletProvider, walletAddress = "") {
  return {
    request: async (payload) => {
      if (network !== "studionet" || payload?.method !== "eth_sendTransaction") {
        return walletProvider.request(payload);
      }
      const params = Array.isArray(payload.params) ? [...payload.params] : [];
      const tx = params[0] ? { ...params[0] } : {};
      if (!tx.from && walletAddress) tx.from = walletAddress;
      const currentGas = hexToBigInt(tx.gas);
      if (!currentGas || currentGas < STUDIO_WALLET_GAS_FLOOR) {
        tx.gas = `0x${STUDIO_WALLET_GAS_FLOOR.toString(16)}`;
      }
      params[0] = tx;
      return walletProvider.request({ ...payload, params });
    },
  };
}

function hexToBigInt(value) {
  if (!value) return 0n;
  try { return BigInt(value); } catch { return 0n; }
}

async function switchWalletNetwork(network, walletProvider) {
  const chain = getChain(network);
  const chainId = `0x${chain.id.toString(16)}`;
  const currentChainId = await walletProvider.request({ method: "eth_chainId" });
  if (currentChainId === chainId) return;
  try {
    await walletProvider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (error) {
    if (error?.code !== 4902) throw error;
    await walletProvider.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId,
        chainName: chain.name,
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: chain.rpcUrls.default.http,
        blockExplorerUrls: chain.blockExplorers?.default?.url ? [chain.blockExplorers.default.url] : [],
      }],
    });
  }
}

function getWalletProvider() {
  if (window.okxwallet) return window.okxwallet.ethereum || window.okxwallet;
  const ethereum = window.ethereum;
  if (!ethereum) return null;
  if (Array.isArray(ethereum.providers)) {
    return (
      ethereum.providers.find((p) => p.isMetaMask) ||
      ethereum.providers.find((p) => p.isOkxWallet || p.isOKExWallet || p.isOKXWallet) ||
      ethereum.providers[0]
    );
  }
  return ethereum;
}

function requireContractAddress() {
  if (!CONTRACT_ADDRESS) {
    throw new Error("Missing GenLayer contract address. Set VITE_GENLAYER_CONTRACT_ADDRESS and rebuild.");
  }
}
