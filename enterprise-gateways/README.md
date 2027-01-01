# Enterprise Swarm Gateways (Envoy ext_authz, Nginx, LiteLLM, n8n, E2B)

Drop-in data-plane interceptors for multi-agent clusters. Outbound treasury or tool-budget execution is gated offline in under 5 ms against a 332-byte M4CALL01 ALLOW receipt (Ed25519 issuer ad284d1b606fcef165989ade94f4ad4c62bcb0f303b9d1dec7b42fe2ec10a660) or an integer SwarmBudgetCapsule backed by POST https://api.qedfy.com/v1/call (0.25 USDC = 250000 micro-atoms on Base eip155:8453 to Safe 0x06ff39b10ac09d48f391aadec277b6e093676826, batching up to 512 operations in ledger_conservation).

## Included Interceptors
- envoy_ext_authz_server.mjs + gateway-configs/envoy_ext_authz.yaml and nginx_auth_request.conf: loopback HTTP 428 (QEDFY-RECOVERY-v1) / 403 filter for Envoy and Nginx meshes.
- litellm_budget_hook.py: Python pre-call budget hook enforcing integer token_budget, tool_call_quota, and USDC_micro limits across multi-agent LiteLLM proxies.
- templates/n8n_qedfy_treasury_gate.json: ready-to-import n8n workflow gate passing ALLOW verdicts from https://api.qedfy.com/v1/call.
- templates/e2b.Dockerfile and devcontainer.json: sandboxed agent container templates pre-wired for @qedfy/guard@0.1.9 (qedfy-run / qedfy-rpc-shield / qedfy-ows-policy).
