import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAccount, createClient } from "genlayer-js";
import { localnet, studionet, testnetBradbury } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
await loadEnvFile(path.join(root, ".env"));

const chainByName = {
  localnet,
  studionet,
  bradbury: testnetBradbury,
};

const network = process.env.GENLAYER_NETWORK || "bradbury";
const privateKey = process.env.GENLAYER_PRIVATE_KEY;

if (!privateKey) {
  console.error("Missing GENLAYER_PRIVATE_KEY.");
  process.exit(1);
}

const chain = chainByName[network];
if (!chain) {
  console.error(`Unsupported GENLAYER_NETWORK: ${network}`);
  process.exit(1);
}

const code = await fs.readFile(path.join(root, "contracts", "VerdictEscrow.py"), "utf8");
const account = createAccount(privateKey);
const client = createClient({ chain, account });

console.log(`Deploying VerdictEscrow to ${network} from ${account.address}...`);
const txHash = await client.deployContract({
  code,
  args: [],
});

console.log(`Deploy tx: ${txHash}`);
const receipt = await client.waitForTransactionReceipt({
  hash: txHash,
  status: TransactionStatus.ACCEPTED,
  fullTransaction: false,
});

const contractAddress = receipt.contractAddress || receipt.data?.contractAddress || receipt.address;
console.log(`Contract address: ${contractAddress || "(check receipt below)"}`);
console.log(JSON.stringify(receipt, null, 2));

async function loadEnvFile(filePath) {
  try {
    const contents = await fs.readFile(filePath, "utf8");
    for (const line of contents.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const [key, ...valueParts] = trimmed.split("=");
      if (!process.env[key]) {
        process.env[key] = valueParts.join("=").replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // .env is optional; deployment platforms usually provide env vars directly.
  }
}
