// Budgets handed to sub-agents: is each one really backed by the treasury through the delegation chain?
// Free part: shape and loop check (a budget that backs itself). Paid part (--check): signed backing_roots ALLOW/BLOCK.
import { canonical } from "@qedfy/verify";
import { backingLoop, spendOne, feePayerFromFile } from "./lib.mjs";

/** treasury -> orchestrator -> agents. caps: what each link may pass on; budgets: what each agent was promised. All in atoms. */
export function swarmGraph({ treasuryAtoms, orchestratorCapAtoms, agents }) {
  const nodes = ["treasury", "orchestrator", ...agents.map((a) => a.id)];
  const edges = [["treasury", "orchestrator", orchestratorCapAtoms], ...agents.map((a) => ["orchestrator", a.id, a.capAtoms])];
  const demands = Object.fromEntries(agents.map((a) => [a.id, a.budgetAtoms]));
  if (nodes.length > 100 || new Set(nodes).size !== nodes.length) throw new Error("1..100 unique ids");
  for (const id of nodes) if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || id === "SRC" || id === "SNK") throw new Error("bad id " + id);
  for (const v of [treasuryAtoms, orchestratorCapAtoms, ...agents.flatMap((a) => [a.capAtoms, a.budgetAtoms])]) if (!Number.isSafeInteger(v) || v < 0) throw new Error("amounts: non-negative integers (atoms)");
  return { unit: "USDC_micro", nodes, roots: { treasury: treasuryAtoms }, demands, edges };
}

export function swarmRequest(graph, prev) {
  const loop = backingLoop(graph.edges);
  if (loop) return { decision: "DO_NOT_EXECUTE", charged: false, reason: "LOOP_DETECTED", loop };
  const r = { kind: "backing_roots", graph }; if (prev) r.prev_receipt_sha256 = prev;
  return { body: canonical(r) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const g = swarmGraph({ treasuryAtoms: 1_000_000_000, orchestratorCapAtoms: 800_000_000, agents: [
    { id: "research", capAtoms: 300_000_000, budgetAtoms: 250_000_000 },
    { id: "trading", capAtoms: 500_000_000, budgetAtoms: 450_000_000 },
  ] });
  const q = swarmRequest(g);
  if (!q.body || !process.argv.includes("--check")) { console.log(JSON.stringify(q.body ? { request: JSON.parse(q.body), note: "free shape check passed; add --check for a signed verdict (0.25 USDC)" } : q, null, 2)); process.exit(0); }
  const { qedfyPaidCall } = await import("@qedfy/guard"); spendOne();
  const r = await qedfyPaidCall(q.body, { feePayer: await feePayerFromFile() });
  console.log(JSON.stringify({ verdict: r.verdict, receipt_sha256: r.receiptSha256, payment_tx: r.tx, result: r.result,
    note: "signed result for the structure you supplied, not proof the funds exist" }, null, 2));
}
