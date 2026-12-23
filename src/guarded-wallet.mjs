// The one line that matters: every USDC outflow from this wallet needs a signed QEDFY ALLOW first.
import { createWalletClient, custom } from "viem";
import { base } from "viem/chains";
import { createQedfyTransport } from "@qedfy/guard";

/**
 * provider: the EIP-1193 provider your agent signs with (Safe app, injected wallet, KMS adapter...).
 * feePayer: separate small wallet that pays 0.25 USDC per check. floorUsdcAtoms: what must stay in the treasury.
 * On BLOCK the transaction never reaches the signer: QedfyBlockedError with decision.maxSafePayoutAtoms.
 */
export function guardedWalletClient({ account, provider, feePayer, floorUsdcAtoms, payoutsAboveAtoms, onDecision }) {
  return createWalletClient({ account, chain: base, transport: custom(createQedfyTransport({
    provider, feePayer, floorAtoms: floorUsdcAtoms, payoutsAboveAtoms, onDecision,
    unknown: "block",              // anything the guard cannot read is not sent
  })) });
}
