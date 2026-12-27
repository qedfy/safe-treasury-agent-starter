# API reference — safe-treasury-agent-starter

Generated from the published type declarations / source. Every exported symbol is listed with its signature and doc comment.

## `lib.mjs`

### `USDC_BASE`

```ts
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
```

### `RPCS`

```ts
export const RPCS = (process.env.QEDFY_BASE_RPCS || "https://base-rpc.publicnode.com,https://base.gateway.tenderly.co").split(",");
```

### `atoms`

```ts
export const atoms = (usdc) => { if (!/^\d+(\.\d{1,6})?$/.test(String(usdc))) throw new Error("amount: plain USDC number, up to 6 decimals"); const [i, f = ""] = String(usdc).split("."); return BigInt(i) * 1_000_000n + BigInt(f.padEnd(6, "0")); };
```

### `usdc`

```ts
export const usdc = (a) => (Number(a) / 1e6).toFixed(6).replace(/\.?0+$/, "");
```

### `usdcBalance`

USDC balance of an address on Base, read from two public RPCs that must agree. Free.

```ts
export async function usdcBalance(address, f = fetch) { … }
```

### `backingLoop`

A loop in a backing structure (a budget that ends up backing itself), or null. Free, offline.

```ts
export function backingLoop(edges) { … }
```

### `feePayerFromFile`

Fee payer for paid checks: a SEPARATE small wallet (a little USDC, no ETH needed). Key read from a file, never from code.

```ts
export async function feePayerFromFile() { … }
```

## `guarded-wallet.mjs`

### `guardedWalletClient`

provider: the EIP-1193 provider your agent signs with (Safe app, injected wallet, KMS adapter...). feePayer: separate small wallet that pays 0.25 USDC per check. floorUsdcAtoms: what must stay in the treasury. On BLOCK the transaction never reaches the signer: QedfyBlockedError with decision.maxSafePayoutAtoms.

```ts
export function guardedWalletClient({ account, provider, feePayer, floorUsdcAtoms, payoutsAboveAtoms, onDecision }) { … }
```

## `swarm-budget.mjs`

### `swarmGraph`

treasury -> orchestrator -> agents. caps: what each link may pass on; budgets: what each agent was promised. All in atoms.

```ts
export function swarmGraph({ treasuryAtoms, orchestratorCapAtoms, agents }) { … }
```

### `swarmRequest`

```ts
export function swarmRequest(graph, prev) { … }
```

## `receive-orders.mjs`

### `orderToRequest`

```ts
export const orderToRequest = (o) => ({ kind: "time_reserve_netting", graph: { unit: "USDC_micro", reserve: o.reserve, floor: o.floor, scenarios: [[o.amount]] } });
```

### `makeLock`

```ts
export const makeLock = (opts = {}) => requireQedfyReceipt({ expectedRequest: orderToRequest, maxAgeSec: 600, ...opts });
```

### `lock`

```ts
export const lock = makeLock();
```

### `server`

```ts
export function server(onAccepted = async () => ({ accepted: true }), lockOpts) { … }
```
