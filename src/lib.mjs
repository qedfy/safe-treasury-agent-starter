// Shared helpers. All amounts are USDC atoms (1 USDC = 1_000_000), integers only.
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const RPCS = (process.env.QEDFY_BASE_RPCS || "https://base-rpc.publicnode.com,https://base.gateway.tenderly.co").split(",");
export const atoms = (usdc) => { if (!/^\d+(\.\d{1,6})?$/.test(String(usdc))) throw new Error("amount: plain USDC number, up to 6 decimals"); const [i, f = ""] = String(usdc).split("."); return BigInt(i) * 1_000_000n + BigInt(f.padEnd(6, "0")); };
export const usdc = (a) => (Number(a) / 1e6).toFixed(6).replace(/\.?0+$/, "");

/** USDC balance of an address on Base, read from two public RPCs that must agree. Free. */
export async function usdcBalance(address, f = fetch) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error("address: 0x + 40 hex");
  const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
  const read = async (url) => { const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: USDC_BASE, data }, "latest"] }) }); const j = await r.json(); if (!j.result) throw new Error(url + ": " + JSON.stringify(j.error)); return BigInt(j.result); };
  const [a, b] = await Promise.all(RPCS.slice(0, 2).map(read));
  if (a !== b) throw new Error("RPCs disagree (" + a + " vs " + b + "); retry");
  return a;
}

/** A loop in a backing structure (a budget that ends up backing itself), or null. Free, offline. */
export function backingLoop(edges) {
  const adj = new Map(); for (const [a, b] of edges) adj.set(a, [...(adj.get(a) || []), b]);
  const state = new Map(), stack = [];
  const walk = (u) => { state.set(u, 1); stack.push(u);
    for (const v of adj.get(u) || []) { if (state.get(v) === 1) return [...stack.slice(stack.indexOf(v)), v]; if (!state.get(v)) { const c = walk(v); if (c) return c; } }
    state.set(u, 2); stack.pop(); return null; };
  for (const u of adj.keys()) if (!state.get(u)) { const c = walk(u); if (c) return c; }
  return null;
}

/** Fee payer for paid checks: a SEPARATE small wallet (a little USDC, no ETH needed). Key read from a file, never from code. */
export async function feePayerFromFile() {
  const p = process.env.QEDFY_FEE_PAYER_KEY_FILE; if (!p) throw new Error("set QEDFY_FEE_PAYER_KEY_FILE to a file with the fee-payer key (not the treasury key)");
  const { readFileSync } = await import("node:fs"); const { privateKeyToAccount } = await import("viem/accounts");
  return privateKeyToAccount(readFileSync(p, "utf8").trim());
}

/** Hard cap on paid checks per run (budget). Default 4 = at most 1 USDC. */
let spent = 0; export function spendOne() { const max = +(process.env.QEDFY_MAX_PAID_CALLS || 4); if (++spent > max) throw new Error("paid-check budget reached (" + max + "); raise QEDFY_MAX_PAID_CALLS deliberately"); }
