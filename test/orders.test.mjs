// $0 end-to-end: receive-orders.mjs answers 428, fetchWithQedfy428 pays a mock node, replays with the receipt → 200 accepted.
import { test } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { canonical } from "@qedfy/verify";
import { fetchWithQedfy428, QedfyBlockedError, USDC_BASE, QEDFY_SAFE } from "@qedfy/guard";
import { server, orderToRequest } from "../src/receive-orders.mjs";

const enc = new TextEncoder();
const toHex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
const sha = async (x) => new Uint8Array(await crypto.subtle.digest("SHA-256", x));
const FEEPAYER = "0x7be2e8df9b7da4f70362b4be3914e7229c884060";
const feePayer = { address: FEEPAYER, async signTypedData() { return "0x" + "11".repeat(65); } };

async function mockNode(sk, verdictFor) {
  const srv = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    if (!req.headers["payment-signature"]) {
      const pr = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", asset: USDC_BASE, payTo: QEDFY_SAFE, amount: "250000", resource: "/v1/call" }] })).toString("base64");
      res.writeHead(402, { "payment-required": pr }).end("{}"); return;
    }
    const verdict = verdictFor(raw), result = { verdict: verdict === 1 ? "ALLOW" : "BLOCK" };
    const body = new Uint8Array(268); body.set(enc.encode("M4-CALL-v1"), 0);
    new DataView(body.buffer).setBigUint64(16, 8453n, false);
    body.set((await sha(enc.encode(raw))).slice(0, 32), 56);
    body.set((await sha(enc.encode(canonical(result)))).slice(0, 32), 88);
    body.set(Uint8Array.from(FEEPAYER.slice(2).match(/../g).map((h) => parseInt(h, 16))), 120);
    new DataView(body.buffer).setBigUint64(212, 250000n, false);
    new DataView(body.buffer).setBigUint64(220, BigInt(Math.floor(Date.now() / 1000)), false);
    body[228] = 1; body[229] = verdict;
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, sk, body));
    const frame = new Uint8Array(332); frame.set(body, 0); frame.set(sig, 268);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ m4call01: toHex(frame), result }));
  });
  await new Promise((r) => srv.listen(0, r));
  return { srv, url: "http://127.0.0.1:" + srv.address().port };
}
const listen = (srv) => new Promise((r) => srv.listen(0, () => r("http://127.0.0.1:" + srv.address().port + "/payout-orders")));

test("starter receive-orders: 428 gate → fetchWithQedfy428 pays mock node ($0) → 200 accepted", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const node = await mockNode(kp.privateKey, () => 1);
  const app = server(async (o) => ({ accepted: true, amount: o.amount }), { trustedKeys: [pub], nodeUrl: node.url });
  const url = await listen(app);
  const order = { reserve: 100, floor: 10, amount: 20 };
  const res = await fetchWithQedfy428(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(order) },
    { feePayer, nodeUrl: node.url, trustedKeys: [pub] });
  assert.strictEqual(res.status, 200);
  const j = await res.json(); assert.ok(j.accepted === true && typeof j.receipt_sha256 === "string");
  // and the raw 428 is real when no receipt is attached:
  const bare = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(order) });
  assert.strictEqual(bare.status, 428);
  assert.ok(JSON.parse(bare.headers.get("x-qedfy-challenge")).canonical_request === canonical(orderToRequest(order)));
  node.srv.closeAllConnections?.(); app.closeAllConnections?.(); node.srv.close(); app.close();
});

test("starter receive-orders: BLOCK → QedfyBlockedError, server never accepts", async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const node = await mockNode(kp.privateKey, () => 2);
  let accepted = false;
  const app = server(async () => { accepted = true; return { accepted: true }; }, { trustedKeys: [pub], nodeUrl: node.url });
  const url = await listen(app);
  await assert.rejects(
    fetchWithQedfy428(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reserve: 100, floor: 90, amount: 50 }) }, { feePayer, nodeUrl: node.url, trustedKeys: [pub] }),
    (e) => e instanceof QedfyBlockedError && e.decision.verdict === "BLOCK");
  assert.strictEqual(accepted, false);
  node.srv.closeAllConnections?.(); app.closeAllConnections?.(); node.srv.close(); app.close();
});
