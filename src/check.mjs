// PAID (0.25 USDC from the fee payer): signed ALLOW/BLOCK for one payout, receipt verified offline.
// QEDFY_FEE_PAYER_KEY_FILE=~/keys/fee-payer.txt npm run check -- <treasury 0x...> <floor USDC> <payout USDC>
import { qedfyPaidCall, payoutRequest } from "@qedfy/guard";
import { usdcBalance, atoms, feePayerFromFile, spendOne } from "./lib.mjs";
const [addr, floor, payout] = process.argv.slice(2);
if (!addr || floor === undefined || payout === undefined) { console.log("usage: npm run check -- <treasury 0x...> <floor USDC> <payout USDC>"); process.exit(2); }
const reserve = await usdcBalance(addr); spendOne();
const r = await qedfyPaidCall(payoutRequest(reserve, atoms(floor), atoms(payout)), { feePayer: await feePayerFromFile() });
console.log(JSON.stringify({ verdict: r.verdict, decision: r.verdict === "ALLOW" ? "EXECUTE_IF_YOUR_POLICY_ALLOWS" : "DO_NOT_EXECUTE",
  receipt_sha256: r.receiptSha256, payment_tx: r.tx, receipt_hex: r.receiptHex, result: r.result }, null, 2));
