# safe-treasury-agent-starter

[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/qedfy/safe-treasury-agent-starter)

⭐ **If QEDFY is useful to you, please star this repository** — it helps other agent builders find it. Try a receipt check in your browser: https://qedfy.com/verify.html

A starter for an AI agent that pays out USDC on Base. Every payout gets a signed **ALLOW** before it is signed; on **BLOCK** it never reaches the signer.

| File | What it does | Cost |
|---|---|---|
| `src/guarded-wallet.mjs` | viem wallet client wrapped by [`@qedfy/guard`](https://github.com/qedfy/qedfy-guard): a USDC outflow is checked against `reserve − payout ≥ floor` before signing | 0.25 USDC per checked payout |
| `src/plan.mjs` | the largest payout that keeps the floor, from the on-chain balance (two public RPCs must agree) | free |
| `src/check.mjs` | one signed ALLOW/BLOCK for a payout, receipt verified offline | 0.25 USDC |
| `src/swarm-budget.mjs` | budgets handed to sub-agents (treasury → orchestrator → agents): shape and loop check for free, `--check` for a signed `backing_roots` verdict | free / 0.25 USDC |
| `src/receive-orders.mjs` | server that accepts a payout order only with a receipt covering that exact order, otherwise **HTTP 428** + `X-QEDFY-Challenge` ([`@qedfy/verify`](https://github.com/qedfy/qedfy-verify)) | free |
| `AGENTS.md`, `CLAUDE.md`, `.cursorrules` | rules for coding agents working in this repo | — |

## Start

```bash
git clone https://github.com/qedfy/safe-treasury-agent-starter && cd safe-treasury-agent-starter && npm install
npm test                                                    # offline
npm run plan -- 0xYourTreasury 20000 1500                   # free
npm run swarm                                               # free shape + loop check
QEDFY_FEE_PAYER_KEY_FILE=~/keys/fee-payer.txt npm run check -- 0xYourTreasury 20000 1500   # 0.25 USDC
```

```js
import { guardedWalletClient } from "./src/guarded-wallet.mjs";
const wallet = guardedWalletClient({ account, provider, feePayer, floorUsdcAtoms: 20_000_000_000n });
await wallet.writeContract({ address: USDC, abi, functionName: "transfer", args: [to, amount] }); // throws QedfyBlockedError on BLOCK
```

- **Fee payer:** a separate small wallet with a little USDC (no ETH needed: the fee is a signed USDC authorization). Never the treasury.
- **Budget:** `QEDFY_MAX_PAID_CALLS` (default 4 = at most 1 USDC per run).
- **Limits:** up to 100 nodes and 9,900 edges in a backing structure; up to 32 scenarios of up to 100 steps.
- **Not in this version:** Solana; simulation of arbitrary contract calls (blocked by default); on-chain enforcement (planned, requires audit). A client-side guard protects honest code from mistakes and prompt injection; code with direct key access can bypass it.
- **Not yet live-tested in this starter:** the paid paths (`check`, `swarm --check`, the guarded wallet) — the same calls are live-tested in `qedfy-mcp`.

A receipt is a signed result for the numbers supplied: not permission to execute, not proof of solvency, not proof the numbers are true. Service AS IS, no SLA. https://qedfy.com · Terms: https://qedfy.com/terms.html · MIT

## Canonical Discovery & Provenance
- Paid calls: the enclave `https://p8090.m357.opf-mainnet-rofl-35.rofl.app/v1/call` (default in `@qedfy/guard`); gateway `https://api.qedfy.com/v1/call` for standard x402 clients. After you sent a `PAYMENT-SIGNATURE`, a 503 or a dropped connection means: re-send the same header, never sign a new payment.
- Manifests: `https://qedfy.com/.well-known/mcp.json` · `https://qedfy.com/.well-known/trust-proofs.json`
- npm (provenance) and JSR: `@qedfy/guard@^0.1.6` · `@qedfy/verify@^0.1.5`

## Documentation

- [FAQ](docs/FAQ.md) — what QEDFY checks, price, verdicts, receipts, “signed once, never twice”
- [API reference](docs/API.md) — every exported function, type and option
- [Troubleshooting](docs/TROUBLESHOOTING.md) — every error message and what to do
- Spec for agents: https://qedfy.com/llms-full.txt · OpenAPI: https://qedfy.com/openapi.json

## Enterprise Fleet Interceptors (enterprise-gateways/)

Running a multi-agent cluster or managed wallet pipeline? See [enterprise-gateways/](./enterprise-gateways/README.md) for zero-custody Envoy ext_authz, Nginx auth_request, LiteLLM Python budget callbacks, n8n treasury gates, and @qedfy/guard 0.1.9 (qedfy-ows-policy, qedfy-rpc-shield, Chameleon Mode 1 and Solana Memo).
