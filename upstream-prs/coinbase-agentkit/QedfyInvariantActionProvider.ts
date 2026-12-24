// Reference: a Coinbase AgentKit action provider that guards every payout with QEDFY. Reuses the tested adapter.
// Adapt `ActionProvider`/`@Action` decorators to AgentKit's current API before opening the PR.
import { qedfyGuardAgentKitAction, type QedfyGuardConfig } from "@qedfy/guard";

export function qedfyInvariantAction(cfg: QedfyGuardConfig, transfer: { name: string; description: string; invoke: (a: any) => Promise<any> }) {
  // Wrap your existing transfer/payout action; it runs only on a signed ALLOW (0.25 USDC check via K8-r2).
  return qedfyGuardAgentKitAction(cfg, transfer);
}
