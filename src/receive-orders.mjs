// Receiving side: accept a payout order only with a QEDFY receipt that covers THIS order. Otherwise HTTP 428 + X-QEDFY-Challenge.
import http from "node:http";
import { requireQedfyReceipt } from "@qedfy/verify";

export const orderToRequest = (o) => ({ kind: "time_reserve_netting", graph: { unit: "USDC_micro", reserve: o.reserve, floor: o.floor, scenarios: [[o.amount]] } });
export const makeLock = (opts = {}) => requireQedfyReceipt({ expectedRequest: orderToRequest, maxAgeSec: 600, ...opts });
export const lock = makeLock();

export function server(onAccepted = async () => ({ accepted: true }), lockOpts) {
  const L = lockOpts ? makeLock(lockOpts) : lock;
  return http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/payout-orders") { res.writeHead(404).end(); return; }
    let raw = ""; for await (const c of req) { raw += c; if (raw.length > 65536) { res.writeHead(413).end(); return; } }
    let order; try { order = JSON.parse(raw); } catch { res.writeHead(400).end("json"); return; }
    for (const k of ["reserve", "floor", "amount"]) if (!Number.isSafeInteger(order[k]) || order[k] < 0) { res.writeHead(400).end(k + ": integer atoms"); return; }
    const out = await L(req.headers["x-qedfy-receipt"], order);
    if (!out.ok) { res.writeHead(428, out.headers).end(JSON.stringify(out.body)); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...(await onAccepted(order, out)), receipt_sha256: out.receiptSha256 }));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) { const p = +(process.env.PORT || 8787); server().listen(p, () => console.log("POST http://localhost:" + p + "/payout-orders (needs X-QEDFY-Receipt)")); }
