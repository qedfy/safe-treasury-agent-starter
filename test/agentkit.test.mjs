import { test } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { canonical } from "@qedfy/verify";
import { makeGuardedTransfer } from "../src/agentkit-example.mjs";

const enc = new TextEncoder(); const toHex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
const sha = async (x) => new Uint8Array(await crypto.subtle.digest("SHA-256", x));
const FP = "0x7be2e8df9b7da4f70362b4be3914e7229c884060";
const feePayer = { address: FP, async signTypedData() { return "0x" + "11".repeat(65); } };
async function mockNode(sk, verdict) { const srv = http.createServer(async (req, res) => { let raw = ""; for await (const c of req) raw += c; if (!req.headers["payment-signature"]) { const pr = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x06ff39b10ac09d48f391aadec277b6e093676826", amount: "250000", resource: "/v1/call" }] })).toString("base64"); res.writeHead(402, { "payment-required": pr }).end("{}"); return; } const result = { verdict: verdict === 1 ? "ALLOW" : "BLOCK" }; const body = new Uint8Array(268); body.set(enc.encode("M4-CALL-v1"), 0); new DataView(body.buffer).setBigUint64(16, 8453n, false); body.set((await sha(enc.encode(raw))).slice(0, 32), 56); body.set((await sha(enc.encode(canonical(result)))).slice(0, 32), 88); body.set(Uint8Array.from(FP.slice(2).match(/../g).map((h) => parseInt(h, 16))), 120); new DataView(body.buffer).setBigUint64(212, 250000n, false); new DataView(body.buffer).setBigUint64(220, BigInt(Math.floor(Date.now() / 1000)), false); body[228] = 1; body[229] = verdict; const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, sk, body)); const frame = new Uint8Array(332); frame.set(body, 0); frame.set(sig, 268); res.writeHead(200).end(JSON.stringify({ m4call01: toHex(frame), result })); }); await new Promise((r) => srv.listen(0, r)); return { srv, url: "http://127.0.0.1:" + srv.address().port }; }

test("starter AgentKit example: ALLOW transfers, BLOCK does not (mock node, $0)", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const a = await mockNode(kp.privateKey, 1);
  const okAct = makeGuardedTransfer({ feePayer, nodeUrl: a.url, trustedKeys: [pub], referrer: "demo" });
  const o1 = await okAct.invoke({ to: "0xrecipient", reserve: 100, floor: 10, payout: 20 });
  assert.ok(o1.executed && o1.result.submitted === true && o1.referrer === "demo");
  a.srv.closeAllConnections?.(); a.srv.close();
  const b = await mockNode(kp.privateKey, 2);
  const blockAct = makeGuardedTransfer({ feePayer, nodeUrl: b.url, trustedKeys: [pub] });
  const o2 = await blockAct.invoke({ to: "0xrecipient", reserve: 100, floor: 10, payout: 95 });
  assert.ok(!o2.executed && o2.verdict === "BLOCK" && o2.recovery.max_safe_payout_atoms === "90");
  b.srv.closeAllConnections?.(); b.srv.close();
});
