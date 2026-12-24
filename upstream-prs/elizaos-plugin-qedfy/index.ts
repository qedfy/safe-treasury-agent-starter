// Reference: an ElizaOS plugin exposing a QEDFY-guarded payout action. Reuses the tested adapter.
import { qedfyElizaPlugin, type QedfyGuardConfig } from "@qedfy/guard";
export function createQedfyPlugin(cfg: QedfyGuardConfig, payout: { name: string; handler: (a: any) => Promise<any> }) {
  return qedfyElizaPlugin(cfg, [payout]);
}
