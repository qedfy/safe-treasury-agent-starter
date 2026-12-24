# upstream-prs — reference integrations (adapt before opening a PR)

Self-contained reference implementations that reuse the **tested** `@qedfy/guard` adapters (AgentKit / ElizaOS / LangGraph)
and `@qedfy/verify` input lock. They are honest, non-custodial, §8.55-clean. They are NOT yet verified against each
upstream project's current internal API — adapt the shape to each repo before submitting a PR. The guard logic they
call is covered by `@qedfy/guard` tests (adapters.test.mjs) and `safe-treasury-agent-starter` (agentkit.test.mjs).
