# CLAUDE.md — rules for Claude Code in this repository

This project moves real money (USDC on Base). Follow these rules when you write or change code here.

1. **Every USDC outflow goes through the guarded wallet.** Send payouts only through `guardedWalletClient` (`src/guarded-wallet.mjs`). Do not create a second wallet client, call the signer directly, or use `eth_sendRawTransaction` to get around it.
2. **On BLOCK, do not execute.** Do not retry the same payout split into smaller parts to get around a BLOCK. Report the block and `maxSafePayoutAtoms` to a human or to the calling agent.
3. **Each check costs 0.25 USDC** (x402 on Base) and is paid by a separate fee-payer wallet. Keep the budget cap `QEDFY_MAX_PAID_CALLS` (default 4 = at most 1 USDC per run). Raise it only when the user asks.
4. **Use the free steps first:** `npm run plan` (max safe payout from the on-chain balance) and the local shape and loop checks in `src/swarm-budget.mjs`. Pay for a signed check only when a payout is actually about to be sent.
5. **Keys:** never put a private key in code, logs, prompts, or `.env` files that get committed. The treasury key is never handled here. The fee-payer key is read from the file named in `QEDFY_FEE_PAYER_KEY_FILE`.
6. **Incoming orders** are accepted only with a valid receipt that covers that exact order (`src/receive-orders.mjs`, HTTP 428 otherwise). Do not weaken `expectedRequest`.
7. **Amounts** are integer USDC atoms (1 USDC = 1,000,000) with unit `USDC_micro`. No floats.
8. **What a receipt means:** a receipt is a signed result for the numbers supplied. It is not permission to execute, not proof of solvency, and not proof that the numbers are true. Your own policy still decides.

- Releases (npm with provenance, also on JSR): `@qedfy/guard@^0.1.6` (fee authorization signed once, never re-signed), `@qedfy/verify@^0.1.5`. PyPI: `qedfy-mcp>=0.1.10`, `qedfy-agentkit>=0.1.2`.
