// Reference: an x402-style Express middleware that requires a QEDFY ALLOW receipt (HTTP 428 otherwise).
import { expressRequireQedfyReceipt } from "@qedfy/verify";
export const qedfyReceiptGate = expressRequireQedfyReceipt;
// app.post("/paid-endpoint", qedfyReceiptGate({ orderFrom: (req) => req.body, expectedRequest: (o) => ({ kind: "time_reserve_netting", graph: { unit: "USDC_micro", reserve: o.reserve, floor: o.floor, scenarios: [[o.payout]] } }) }), handler);
