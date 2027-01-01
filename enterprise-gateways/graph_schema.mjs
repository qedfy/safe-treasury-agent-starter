// The only place that knows the JSON shape of the two graph classes sent to /v1/call.
import { createHash } from 'node:crypto';
import { PolicyError, stringifyIntegerJson } from './integer_json.mjs';

const U64_MAX = (1n << 64n) - 1n;
export const UNIT = 'USDC_micro';

export function u64(value, name) {
  const v = typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : value;
  if (typeof v !== 'bigint') throw new PolicyError(`${name} is not an integer`);
  if (v < 0n || v > U64_MAX) throw new PolicyError(`${name} is outside uint64`);
  return v;
}

export function ledgerConservation({ total, ops, expiry }) {
  return {
    class: 'ledger_conservation',
    unit: UNIT,
    total: u64(total, 'total'),
    ops: ops.map((op, i) => ({ amount: u64(op.amount, `ops[${i}].amount`), kind: 'debit', ref: String(op.ref) })),
    ...(expiry === undefined ? {} : { expiry: u64(expiry, 'expiry') }),
  };
}

export function timeReserveNetting({ reserve, floor, flows, periodS, start, expiry }) {
  return {
    class: 'time_reserve_netting',
    unit: UNIT,
    reserve: u64(reserve, 'reserve'),
    floor: u64(floor, 'floor'),
    flows: flows.map((f, i) => ({ at: u64(f.at, `flows[${i}].at`), out: u64(f.out, `flows[${i}].out`), ref: String(f.ref) })),
    ...(periodS === undefined ? {} : { period_s: u64(periodS, 'period_s') }),
    ...(start === undefined ? {} : { start: u64(start, 'start') }),
    ...(expiry === undefined ? {} : { expiry: u64(expiry, 'expiry') }),
  };
}

export function encodeGraph(graph) {
  const body = stringifyIntegerJson(graph);
  return { body, req_sha256: createHash('sha256').update(body, 'utf8').digest('hex') };
}
