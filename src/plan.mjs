// FREE: largest payout that keeps the floor. Client-computed from the on-chain balance; not a signed verdict.
// npm run plan -- <treasury 0x...> <floor USDC> [payout USDC]
import { usdcBalance, atoms, usdc } from "./lib.mjs";
const [addr, floor, payout] = process.argv.slice(2);
if (!addr || floor === undefined) { console.log("usage: npm run plan -- <treasury 0x...> <floor USDC> [payout USDC]"); process.exit(2); }
const reserve = await usdcBalance(addr), f = atoms(floor), safe = reserve > f ? reserve - f : 0n;
console.log(JSON.stringify({ reserve_usdc: usdc(reserve), floor_usdc: floor, max_safe_payout_usdc: usdc(safe),
  ...(payout !== undefined ? { payout_usdc: payout, fits_floor: atoms(payout) <= safe } : {}),
  note: "client-computed and free; for a signed ALLOW/BLOCK receipt run: npm run check" }, null, 2));
