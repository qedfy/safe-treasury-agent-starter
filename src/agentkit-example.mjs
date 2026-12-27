// Working example: a Coinbase AgentKit payout action wrapped by the QEDFY guard. Non-custodial, honest:
// the agent pays 0.25 USDC to the QEDFY TDX enclave, and the transfer runs ONLY on a signed ALLOW receipt.
// Env: QEDFY_NODE (or QEDFY_GATEWAY), QEDFY_FEE_PAYER_KEY_FILE, QEDFY_REFERRER (optional).
import { qedfyGuardAgentKitAction } from "@qedfy/guard";

// Your real AgentKit payout action (here: a stub transfer you replace with the on-chain call).
const transferAction = { name: "transfer", description: "send USDC from the Safe to a recipient", invoke: async ({ to, payout }) => {
  // ... your real viem/AgentKit transfer here ...
  return { submitted: true, to, amount_atoms: String(payout) };
} };

export function makeGuardedTransfer({ feePayer, nodeUrl, trustedKeys, referrer = process.env.QEDFY_REFERRER }) {
  return qedfyGuardAgentKitAction({ feePayer, nodeUrl, trustedKeys, referrer }, transferAction);
}
