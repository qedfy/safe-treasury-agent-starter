#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PolicyError, parseIntegerJson, stringifyIntegerJson } from './integer_json.mjs';
import { encodeGraph, ledgerConservation, timeReserveNetting, u64 } from './graph_schema.mjs';

export { PolicyError } from './integer_json.mjs';
export const CALL_URL = 'https://api.qedfy.com/v1/call';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const BASE_NAMES = new Set(['base', 'eip155:8453']);
const refuse = (detail) => { throw new PolicyError(detail); };

function onlyKeys(policy, allowed) {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) refuse('policy is not an object');
  for (const key of Object.keys(policy)) if (!allowed.has(key)) refuse(`field ${key}`);
}

function need(policy, key) {
  if (!(key in policy)) refuse(`missing field ${key}`);
  return policy[key];
}

function address(value, name) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) refuse(`${name} is not an EVM address`);
  return value.toLowerCase();
}

// Turnkey: only the exact USDC-transfer cap on Base has a lossless integer image. Anything else is refused.
function fromTurnkey(policy) {
  onlyKeys(policy, new Set(['policyId', 'policyName', 'effect', 'condition', 'consensus', 'notes']));
  if (need(policy, 'effect') !== 'EFFECT_ALLOW') refuse(`effect ${policy.effect}`);
  if (policy.consensus !== undefined && policy.consensus !== '') refuse('consensus expression');
  const condition = need(policy, 'condition');
  if (typeof condition !== 'string') refuse('condition is not a string');
  const seen = {};
  const put = (name, value) => { if (name in seen) refuse(`repeated predicate ${name}`); seen[name] = value; };
  for (const raw of condition.split('&&')) {
    const term = raw.trim();
    let m;
    if ((m = /^eth\.tx\.chain_id\s*==\s*([0-9]+)$/.exec(term))) put('chain', BigInt(m[1]));
    else if ((m = /^eth\.tx\.to\s*==\s*(['"])(0x[0-9a-fA-F]{40})\1$/.exec(term))) put('to', m[2].toLowerCase());
    else if ((m = /^eth\.tx\.function_name\s*==\s*(['"])(\w+)\1$/.exec(term))) put('fn', m[2]);
    else if ((m = /^eth\.tx\.contract_call_args\[(['"])value\1\]\s*(<=|<)\s*(0|[1-9][0-9]*)$/.exec(term))) {
      const limit = BigInt(m[3]);
      if (m[2] === '<' && limit === 0n) refuse('empty range value < 0');
      put('cap', m[2] === '<' ? limit - 1n : limit);
    } else refuse(`predicate "${term.slice(0, 120)}"`);
  }
  if (seen.chain !== 8453n) refuse('chain_id is not pinned to 8453');
  if (seen.to !== USDC) refuse('target contract is not pinned to Base USDC');
  if (seen.fn !== 'transfer') refuse('function is not pinned to transfer');
  if (seen.cap === undefined) refuse('no upper bound on value');
  return {
    identity: { policy_id: policy.policyId ?? null, policy_name: policy.policyName ?? null },
    graphs: [ledgerConservation({ total: seen.cap, ops: [{ amount: seen.cap, ref: 'max_single_transfer' }] })],
  };
}

// Coinbase CDP Spend Permission: allowance per period inside [start, end).
function fromCoinbase(policy) {
  onlyKeys(policy, new Set(['account', 'spender', 'token', 'allowance', 'period', 'start', 'end', 'salt', 'extraData', 'network']));
  if (policy.network !== undefined && !BASE_NAMES.has(policy.network)) refuse(`network ${policy.network}`);
  const token = need(policy, 'token');
  if (token !== 'usdc' && address(token, 'token') !== USDC) refuse('token is not Base USDC');
  if (policy.extraData !== undefined && policy.extraData !== '0x') refuse('extraData');
  const period = u64(need(policy, 'period'), 'period');
  const start = u64(need(policy, 'start'), 'start');
  const end = u64(need(policy, 'end'), 'end');
  if (period === 0n || start >= end) refuse('empty period or time window');
  const allowance = u64(need(policy, 'allowance'), 'allowance');
  return {
    identity: {
      account: address(need(policy, 'account'), 'account'),
      spender: address(need(policy, 'spender'), 'spender'),
      salt: policy.salt ?? null,
    },
    graphs: [timeReserveNetting({
      reserve: allowance, floor: 0n, periodS: period, start, expiry: end, flows: [{ at: 0n, out: allowance, ref: 'max_period_spend' }],
    })],
  };
}

// x402 budget: every limit gets its own graph; all graphs must be ALLOW.
function fromX402(policy) {
  onlyKeys(policy, new Set(['x402Version', 'network', 'asset', 'maxAmountPerRequest', 'budget', 'period', 'validUntil']));
  if (!BASE_NAMES.has(need(policy, 'network'))) refuse(`network ${policy.network}`);
  if (address(need(policy, 'asset'), 'asset') !== USDC) refuse('asset is not Base USDC');
  if (policy.x402Version !== undefined && policy.x402Version !== 1n && policy.x402Version !== 2n) refuse(`x402Version ${policy.x402Version}`);
  const expiry = policy.validUntil;
  const graphs = [];
  if (policy.maxAmountPerRequest !== undefined) {
    const cap = u64(policy.maxAmountPerRequest, 'maxAmountPerRequest');
    graphs.push(ledgerConservation({ total: cap, expiry, ops: [{ amount: cap, ref: 'max_single_request' }] }));
  }
  if (policy.budget !== undefined) {
    const budget = u64(policy.budget, 'budget');
    if (policy.period === undefined) {
      graphs.push(ledgerConservation({ total: budget, expiry, ops: [{ amount: budget, ref: 'max_total_spend' }] }));
    } else {
      if (u64(policy.period, 'period') === 0n) refuse('empty period');
      graphs.push(timeReserveNetting({
        reserve: budget, floor: 0n, periodS: policy.period, expiry, flows: [{ at: 0n, out: budget, ref: 'max_period_spend' }],
      }));
    }
  } else if (policy.period !== undefined) refuse('period without budget');
  if (graphs.length === 0) refuse('no amount limit');
  return { identity: {}, graphs };
}

const CONVERTERS = { turnkey: fromTurnkey, 'coinbase-cdp': fromCoinbase, x402: fromX402 };

export function migratePolicy(format, text) {
  if (!Object.hasOwn(CONVERTERS, format)) refuse(`format ${format}`);
  const { identity, graphs } = CONVERTERS[format](parseIntegerJson(text));
  return {
    format: 'QEDFY-POLICY-MIGRATION-v1',
    source_format: format,
    source_sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    endpoint: CALL_URL,
    identity,
    requests: graphs.map((graph) => ({ method: 'POST', url: CALL_URL, ...encodeGraph(graph), graph })),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [format, file] = process.argv.slice(2);
  if (!format || !file) {
    console.error('usage: policy_migrator_m6.mjs <turnkey|coinbase-cdp|x402> <policy.json>');
    process.exit(2);
  }
  try {
    console.log(stringifyIntegerJson(migratePolicy(format, readFileSync(file, 'utf8'))));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
