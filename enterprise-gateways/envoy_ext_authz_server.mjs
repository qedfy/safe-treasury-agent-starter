#!/usr/bin/env node
// HTTP ext_authz service for Envoy and Nginx auth_request. No network calls: every decision is local.
import http from 'node:http';
import { createHash, verify } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CANON } from '../cockpit-engine/m4_layout.mjs';
import { ed25519PublicKey, verifiedReceipt } from '../cockpit-engine/hex_inspector.mjs';
import { assertLoopbackBind } from '../cockpit-engine/airlock.mjs';
import { parseIntegerJson, stringifyIntegerJson } from './integer_json.mjs';
import { encodeGraph, timeReserveNetting, u64 } from './graph_schema.mjs';

const CAPSULE_DOMAIN = Buffer.from('QEDFY-SWARM-BUDGET-v1\u0000', 'utf8');
const CAPSULE_KEYS = 'USDC_micro,capsule_id,expires_unix_s,issued_unix_s,token_budget,tool_call_quota,v';
const MAX_TRACKED = 100000;
const CLOCK_SKEW_S = 30;
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

export const capsuleMessage = (jsonBytes) => Buffer.concat([CAPSULE_DOMAIN, jsonBytes]);

function costFrom(headers, name, fallback) {
  const raw = headers[name];
  if (raw === undefined) return fallback;
  return /^(0|[1-9][0-9]{0,18})$/.test(raw) ? BigInt(raw) : null;
}

export class ExtAuthz {
  constructor({
    reserveAtoms, floorAtoms, defaultAmountAtoms, defaultTokenCharge = 1n, capsuleIssuers = [], receiptMaxAgeS = 300,
    issuerPubkey = CANON.issuerPubkey, nowS = () => Math.floor(Date.now() / 1000), bootS = nowS(),
  }) {
    this.reserve = u64(reserveAtoms, 'reserve_atoms');
    this.floor = u64(floorAtoms, 'floor_atoms');
    this.defaultAmount = u64(defaultAmountAtoms, 'default_amount_atoms');
    this.defaultTokenCharge = u64(defaultTokenCharge, 'default_token_charge');
    Object.assign(this, { capsuleIssuers, receiptMaxAgeS, issuerPubkey, nowS, bootS });
    this.usedReceipts = new Map();
    this.capsules = new Map();
  }

  // Reserve and floor come from the recipient's own config. The caller supplies only the amount it asks for.
  graphFor(resource, amount, slot) {
    return encodeGraph(timeReserveNetting({
      reserve: this.reserve,
      floor: this.floor,
      flows: [{ at: 0n, out: amount, ref: sha256Hex(resource).slice(0, 32) }],
      expiry: BigInt((slot + 2) * this.receiptMaxAgeS),
    }));
  }

  #challenge(reason, resource, amount) {
    const { body, req_sha256 } = this.graphFor(resource, amount, Math.floor(this.nowS() / this.receiptMaxAgeS));
    const challenge = stringifyIntegerJson({
      v: 'QEDFY-CHALLENGE-v1',
      reason,
      method: 'POST',
      url: CANON.callUrl,
      price_atoms: CANON.priceAtoms,
      chain_id: CANON.chainId,
      asset: CANON.usdc,
      pay_to: CANON.treasury,
      body,
      req_sha256,
      retry_header: 'X-QEDFY-Receipt',
      locally_feasible: this.reserve >= this.floor && this.reserve - this.floor >= amount,
    });
    return {
      status: 428,
      headers: { 'x-qedfy-challenge': Buffer.from(challenge, 'utf8').toString('base64url'), 'x-qedfy-reason': reason },
      body: { code: reason },
    };
  }

  static #refuse(code) {
    return { status: 403, headers: { 'x-qedfy-reason': code }, body: { code } };
  }

  static #allow(via, extra = {}) {
    return { status: 200, headers: { 'x-qedfy-admitted': via, ...extra }, body: { code: 'ADMITTED' } };
  }

  static #prune(map, now) {
    if (map.size < MAX_TRACKED) return true;
    for (const [key, entry] of map) if (entry.until < now) map.delete(key);
    return map.size < MAX_TRACKED;
  }

  authorize({ method, resource, headers }) {
    const target = `${method} ${resource}`;
    const amount = costFrom(headers, 'x-qedfy-amount-atoms', this.defaultAmount);
    const tokens = costFrom(headers, 'x-qedfy-token-cost', this.defaultTokenCharge);
    const calls = costFrom(headers, 'x-qedfy-tool-calls', 1n);
    if (amount === null || tokens === null || calls === null) return ExtAuthz.#refuse('COST_HEADER_MALFORMED');
    const receipt = headers['x-qedfy-receipt'];
    const capsule = headers['x-qedfy-capsule'];
    if (receipt !== undefined) return this.#byReceipt(receipt, target, amount);
    if (capsule !== undefined) return this.#byCapsule(capsule, target, { amount, tokens, calls });
    return this.#challenge('RECEIPT_REQUIRED', target, amount);
  }

  #byReceipt(text, target, amount) {
    const now = this.nowS();
    const hex = /^[0-9a-fA-F]{664}$/.test(text) ? text : Buffer.from(text, 'base64').toString('hex');
    const r = verifiedReceipt(hex, { issuerPubkey: this.issuerPubkey });
    if (!r.ok) return this.#challenge('RECEIPT_UNVERIFIED', target, amount);
    if (r.fields.verdict !== 'ALLOW') return ExtAuthz.#refuse(`VERDICT_${r.fields.verdict}`);
    const issued = Number(r.fields.issued_unix_s);
    if (issued > now + CLOCK_SKEW_S || now - issued >= this.receiptMaxAgeS) return this.#challenge('RECEIPT_EXPIRED', target, amount);
    // The replay register lives in memory, so receipts from before this start are refused rather than trusted twice.
    if (issued <= this.bootS) return this.#challenge('RECEIPT_PREDATES_GATE', target, amount);
    const slot = Math.floor(now / this.receiptMaxAgeS);
    const bound = [slot, slot - 1].some((s) => this.graphFor(target, amount, s).req_sha256 === r.fields.req_sha256);
    if (!bound) return this.#challenge('RECEIPT_NOT_FOR_THIS_REQUEST', target, amount);
    const id = sha256Hex(r.body_hex);
    if (this.usedReceipts.has(id)) return this.#challenge('RECEIPT_ALREADY_USED', target, amount);
    if (!ExtAuthz.#prune(this.usedReceipts, now)) return ExtAuthz.#refuse('GATE_SATURATED');
    this.usedReceipts.set(id, { until: issued + this.receiptMaxAgeS });
    return ExtAuthz.#allow('receipt', { 'x-qedfy-payer': r.fields.payer_evm });
  }

  #openCapsule(text) {
    const parts = text.split('.');
    if (text.length > 4096 || parts.length !== 2) return null;
    const json = Buffer.from(parts[0], 'base64url');
    const signature = Buffer.from(parts[1], 'base64url');
    const message = capsuleMessage(json);
    if (signature.length !== 64 || !this.capsuleIssuers.some((k) => verify(null, message, ed25519PublicKey(k), signature))) return null;
    try {
      const c = parseIntegerJson(json.toString('utf8'));
      if (Object.keys(c).sort().join() !== CAPSULE_KEYS || c.v !== 'QEDFY-SWARM-BUDGET-v1' || typeof c.capsule_id !== 'string') return null;
      for (const k of ['USDC_micro', 'token_budget', 'tool_call_quota', 'issued_unix_s', 'expires_unix_s']) c[k] = u64(c[k], k);
      return c;
    } catch { return null; }
  }

  #byCapsule(text, target, cost) {
    const now = this.nowS();
    const c = this.#openCapsule(text);
    if (!c) return this.#challenge('CAPSULE_UNVERIFIED', target, cost.amount);
    if (BigInt(now) >= c.expires_unix_s || c.issued_unix_s > BigInt(now + CLOCK_SKEW_S)) return this.#challenge('CAPSULE_EXPIRED', target, cost.amount);
    if (c.issued_unix_s <= BigInt(this.bootS)) return this.#challenge('CAPSULE_PREDATES_GATE', target, cost.amount);
    const spent = this.capsules.get(c.capsule_id) ?? { usdc: 0n, tokens: 0n, calls: 0n, until: Number(c.expires_unix_s), sha: sha256Hex(text.split('.')[0]) };
    if (spent.sha !== sha256Hex(text.split('.')[0])) return this.#challenge('CAPSULE_ID_REUSED', target, cost.amount);
    const usdc = spent.usdc + cost.amount;
    const tokens = spent.tokens + cost.tokens;
    const calls = spent.calls + cost.calls;
    if (usdc > c.USDC_micro || tokens > c.token_budget || calls > c.tool_call_quota) return this.#challenge('BUDGET_EXHAUSTED', target, cost.amount);
    if (!this.capsules.has(c.capsule_id) && !ExtAuthz.#prune(this.capsules, now)) return ExtAuthz.#refuse('GATE_SATURATED');
    this.capsules.set(c.capsule_id, { ...spent, usdc, tokens, calls });
    return ExtAuthz.#allow('capsule', {
      'x-qedfy-left-usdc': String(c.USDC_micro - usdc),
      'x-qedfy-left-tokens': String(c.token_budget - tokens),
      'x-qedfy-left-tool-calls': String(c.tool_call_quota - calls),
    });
  }
}

// Nginx auth_request accepts only 2xx, 401 and 403, so in that mode 428 travels as 401 plus X-QEDFY-Status.
export function createExtAuthzServer(gate, { nginx = false } = {}) {
  return http.createServer((req, res) => {
    req.resume();
    let out;
    try {
      const original = nginx
        ? { method: req.headers['x-original-method'], resource: req.headers['x-original-uri'] }
        : { method: req.method, resource: req.url };
      out = original.method && original.resource
        ? gate.authorize({ ...original, headers: req.headers })
        : { status: 403, headers: {}, body: { code: 'ORIGINAL_REQUEST_UNKNOWN' } };
    } catch {
      out = { status: 403, headers: {}, body: { code: 'GATE_INTERNAL_ERROR' } };
    }
    res.writeHead(nginx && out.status === 428 ? 401 : out.status, {
      ...out.headers, 'x-qedfy-status': String(out.status), 'content-type': 'application/json', 'cache-control': 'no-store',
    });
    res.end(JSON.stringify(out.body));
  });
}

export function gateFromConfig(text) {
  const c = parseIntegerJson(text);
  const known = new Set(['host', 'port', 'nginx', 'reserve_atoms', 'floor_atoms', 'default_amount_atoms', 'default_token_charge', 'capsule_issuer_pubkeys', 'receipt_max_age_s']);
  for (const key of Object.keys(c)) if (!known.has(key)) throw new Error(`CONFIG_UNKNOWN_KEY ${key}`);
  const maxAge = Number(c.receipt_max_age_s ?? 300n);
  if (!Number.isSafeInteger(maxAge) || maxAge < 10 || maxAge > 86400) throw new Error('CONFIG_VALUE_INVALID receipt_max_age_s');
  const issuers = c.capsule_issuer_pubkeys ?? [];
  issuers.forEach(ed25519PublicKey);
  return {
    host: assertLoopbackBind(c.host ?? '127.0.0.1'),
    port: Number(c.port ?? 18091n),
    nginx: c.nginx === true,
    gate: new ExtAuthz({
      reserveAtoms: c.reserve_atoms, floorAtoms: c.floor_atoms, defaultAmountAtoms: c.default_amount_atoms,
      defaultTokenCharge: c.default_token_charge ?? 1n, capsuleIssuers: issuers, receiptMaxAgeS: maxAge,
    }),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--config');
  if (at < 0 || !process.argv[at + 1]) {
    console.error('usage: node envoy_ext_authz_server.mjs --config <file.json>');
    process.exit(2);
  }
  const { host, port, nginx, gate } = gateFromConfig(readFileSync(process.argv[at + 1], 'utf8'));
  createExtAuthzServer(gate, { nginx }).listen({ host, port }, () => console.log(`qedfy ext_authz http://${host}:${port}`));
}
