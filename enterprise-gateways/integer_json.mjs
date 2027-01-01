// Lossless JSON for money: integers become BigInt; floats, exponents, negative zero and duplicate keys are refused.
export class PolicyError extends Error {
  constructor(detail, code = 'UNSUPPORTED_POLICY_PREDICATE') {
    super(`${code}: ${detail}`);
    this.name = 'PolicyError';
    this.code = code;
    this.detail = detail;
  }
}

const TOKEN = /[ \t\r\n]*(?:([{}[\]:,])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?[0-9][0-9.eE+-]*)|(true|false|null))/y;

export function parseIntegerJson(text) {
  let at = 0;
  let depth = 0;
  const next = () => {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) throw new PolicyError(`malformed JSON at offset ${at}`, 'POLICY_JSON_MALFORMED');
    at = TOKEN.lastIndex;
    return m;
  };
  const fail = () => { throw new PolicyError(`malformed JSON at offset ${at}`, 'POLICY_JSON_MALFORMED'); };
  const value = (m) => {
    if (m[2] !== undefined) return JSON.parse(m[2]);
    if (m[3] !== undefined) {
      if (!/^(0|-?[1-9][0-9]*)$/.test(m[3])) throw new PolicyError(`non-integer number ${m[3].slice(0, 40)}`);
      return BigInt(m[3]);
    }
    if (m[4] !== undefined) return { true: true, false: false, null: null }[m[4]];
    depth += 1;
    if (depth > 32) fail();
    const result = m[1] === '{' ? object() : m[1] === '[' ? array() : fail();
    depth -= 1;
    return result;
  };
  const object = () => {
    const out = Object.create(null);
    let m = next();
    if (m[1] === '}') return out;
    for (;;) {
      if (m[2] === undefined) fail();
      const key = JSON.parse(m[2]);
      if (key in out) throw new PolicyError(`duplicate key ${key}`);
      if (next()[1] !== ':') fail();
      out[key] = value(next());
      const sep = next()[1];
      if (sep === '}') return out;
      if (sep !== ',') fail();
      m = next();
    }
  };
  const array = () => {
    const out = [];
    let m = next();
    if (m[1] === ']') return out;
    for (;;) {
      out.push(value(m));
      const sep = next()[1];
      if (sep === ']') return out;
      if (sep !== ',') fail();
      m = next();
    }
  };
  const result = value(next());
  if (text.slice(at).trim() !== '') fail();
  return result;
}

export function stringifyIntegerJson(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stringifyIntegerJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stringifyIntegerJson(value[k])}`).join(',')}}`;
  }
  throw new PolicyError(`value of type ${typeof value}`);
}
