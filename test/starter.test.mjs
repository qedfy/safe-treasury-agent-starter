import test from "node:test"; import assert from "node:assert/strict";
import { swarmGraph, swarmRequest } from "../src/swarm-budget.mjs";
import { server } from "../src/receive-orders.mjs";
import { atoms, backingLoop, usdcBalance } from "../src/lib.mjs";

test("swarm: valid graph builds a canonical backing_roots request", () => {
  const g = swarmGraph({ treasuryAtoms: 1000, orchestratorCapAtoms: 800, agents: [{ id: "a1", capAtoms: 700, budgetAtoms: 600 }] });
  const q = swarmRequest(g); const r = JSON.parse(q.body);
  assert.equal(r.kind, "backing_roots"); assert.deepEqual(r.graph.roots, { treasury: 1000 }); assert.equal(r.graph.unit, "USDC_micro");
  assert.ok(q.body.indexOf('"graph"') < q.body.indexOf('"kind"'), "sorted keys");
});
test("swarm: loop is refused for free, nothing charged", () => {
  const q = swarmRequest({ unit: "USDC_micro", nodes: ["a", "b"], roots: { a: 1 }, demands: { b: 1 }, edges: [["a", "b", 1], ["b", "a", 1]] });
  assert.equal(q.decision, "DO_NOT_EXECUTE"); assert.equal(q.charged, false); assert.deepEqual(backingLoop([["a", "b"], ["b", "a"]]), ["a", "b", "a"]);
});
test("swarm: bad ids and floats rejected", () => {
  assert.throws(() => swarmGraph({ treasuryAtoms: 1, orchestratorCapAtoms: 1, agents: [{ id: "SRC", capAtoms: 1, budgetAtoms: 1 }] }));
  assert.throws(() => swarmGraph({ treasuryAtoms: 1.5, orchestratorCapAtoms: 1, agents: [{ id: "x", capAtoms: 1, budgetAtoms: 1 }] }));
});
test("amounts: USDC to atoms, integers only", () => {
  assert.equal(atoms("1500"), 1_500_000_000n); assert.equal(atoms("0.25"), 250_000n); assert.throws(() => atoms("1e3")); assert.throws(() => atoms("0.0000001"));
});
test("balance: two RPCs must agree", async () => {
  const f = (v) => async (url) => ({ json: async () => ({ result: "0x" + (url.includes("publicnode") ? 5n : v).toString(16) }) });
  assert.equal(await usdcBalance("0x" + "11".repeat(20), f(5n)), 5n);
  await assert.rejects(usdcBalance("0x" + "11".repeat(20), f(6n)), /disagree/);
});
test("receive-orders: no receipt -> 428 with challenge bound to this order", async () => {
  const s = server().listen(0); const port = s.address().port;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/payout-orders`, { method: "POST", body: JSON.stringify({ reserve: 100, floor: 20, amount: 30 }) });
    assert.equal(r.status, 428); const ch = JSON.parse(r.headers.get("x-qedfy-challenge"));
    assert.match(ch.expected_req_sha256, /^[0-9a-f]{64}$/); assert.equal(JSON.parse(ch.canonical_request).graph.scenarios[0][0], 30); assert.equal(ch.price_usdc, "0.25");
    const bad = await fetch(`http://127.0.0.1:${port}/payout-orders`, { method: "POST", body: JSON.stringify({ reserve: 1.5, floor: 0, amount: 0 }) });
    assert.equal(bad.status, 400);
  } finally { s.close(); }
});
