#!/usr/bin/env python3
"""LiteLLM proxy hook: integer token and tool-call budget of an agent swarm, opened by a verified M4CALL01 receipt.

config.yaml:   litellm_settings: {callbacks: litellm_budget_hook.proxy_handler_instance}
environment:   QEDFY_BUDGET_LEDGER=/path/to/ledger.json
open a window: python3 litellm_budget_hook.py open --swarm TEAM --receipt-hex HEX --tokens N --token-floor N --tool-calls N
"""
import argparse
import fcntl
import hashlib
import json
import os
import struct
import sys
import tempfile
import time
import uuid

try:
    from litellm.integrations.custom_logger import CustomLogger
except ImportError:  # the ledger and the command line work without the proxy installed
    CustomLogger = object

ISSUER_PUBKEY = "ad284d1b606fcef165989ade94f4ad4c62bcb0f303b9d1dec7b42fe2ec10a660"
BODY = struct.Struct(">16sQ32s32s32s20s32sQ32sQQBB6x32s")
MAGIC = b"M4-CALL-v1\x00\x00\x00\x00\x00\x00"
SIGN_DOMAIN = b"M4-CALL-v1\x00"
CLOCK_SKEW_S = 30
MESSAGE_OVERHEAD_TOKENS = 16


class QedfyBudgetError(Exception):
    """LiteLLM reads status_code and returns it to the caller."""

    def __init__(self, code, status_code=428):
        super().__init__(code)
        self.code = code
        self.status_code = status_code
        self.message = code
        self.detail = {"code": code}


# --- Ed25519 verification, RFC 8032, standard library only -------------------------------------------------
_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_I = pow(2, (_P - 1) // 4, _P)


def _add(a, b):
    x1, y1, z1, t1 = a
    x2, y2, z2, t2 = b
    m = (y1 - x1) * (y2 - x2) % _P
    n = (y1 + x1) * (y2 + x2) % _P
    c = 2 * t1 * t2 * _D % _P
    d = 2 * z1 * z2 % _P
    e, f, g, h = n - m, d - c, d + c, n + m
    return e * f % _P, g * h % _P, f * g % _P, e * h % _P


def _mul(k, point):
    acc = (0, 1, 1, 0)
    while k:
        if k & 1:
            acc = _add(acc, point)
        point = _add(point, point)
        k >>= 1
    return acc


def _decode_point(raw):
    y = int.from_bytes(raw, "little")
    sign, y = y >> 255, y & (2**255 - 1)
    if y >= _P:
        return None
    u, v = (y * y - 1) % _P, (_D * y * y + 1) % _P
    x = u * pow(v, 3, _P) * pow(u * pow(v, 7, _P), (_P - 5) // 8, _P) % _P
    if (v * x * x - u) % _P:
        x = x * _I % _P
        if (v * x * x - u) % _P:
            return None
    if x == 0 and sign:
        return None
    if x & 1 != sign:
        x = _P - x
    return x, y, 1, x * y % _P


def _encode_point(point):
    x, y, z, _ = point
    inv = pow(z, _P - 2, _P)
    x, y = x * inv % _P, y * inv % _P
    return (y | (x & 1) << 255).to_bytes(32, "little")


_BASE = _decode_point(bytes.fromhex("5866666666666666666666666666666666666666666666666666666666666666"))


def ed25519_verify(public_key, message, signature):
    if len(public_key) != 32 or len(signature) != 64:
        return False
    a = _decode_point(public_key)
    s = int.from_bytes(signature[32:], "little")
    if a is None or s >= _L:
        return False
    k = int.from_bytes(hashlib.sha512(signature[:32] + public_key + message).digest(), "little") % _L
    minus_a = (_P - a[0], a[1], 1, _P - a[3])
    return _encode_point(_add(_mul(s, _BASE), _mul(k, minus_a))) == signature[:32]


def verify_receipt(receipt, issuer_pubkey=ISSUER_PUBKEY):
    """Returns the decoded fields of a verified ALLOW receipt or raises."""
    if len(receipt) != 332:
        raise QedfyBudgetError("RECEIPT_LENGTH")
    body, signature = receipt[:268], receipt[268:]
    (magic, chain_id, _req, _res, issuer, payer, tx_hash, _bn, _bh, amount, issued, _st, verdict, _pol) = BODY.unpack(body)
    if magic != MAGIC or chain_id != 8453 or body[230:236] != bytes(6) or issuer.hex() != issuer_pubkey:
        raise QedfyBudgetError("RECEIPT_UNVERIFIED")
    if not ed25519_verify(issuer, SIGN_DOMAIN + body, signature):
        raise QedfyBudgetError("RECEIPT_UNVERIFIED")
    if verdict != 1:
        raise QedfyBudgetError("RECEIPT_VERDICT_NOT_ALLOW", 403)
    return {"payer": "0x" + payer.hex(), "tx_hash": tx_hash.hex(), "issued": issued, "amount": amount,
            "id": hashlib.sha256(body).hexdigest()}


def _natural(value, name):
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise QedfyBudgetError("NOT_A_NATURAL_" + name.upper(), 400)
    return value


class BudgetLedger:
    """One JSON file under an exclusive lock: atomic across threads and across proxy worker processes."""

    def __init__(self, path, issuer_pubkey=ISSUER_PUBKEY, now=lambda: int(time.time())):
        self.path = os.path.abspath(path)
        self.issuer_pubkey = issuer_pubkey
        self.now = now

    def _transaction(self, change):
        with open(self.path + ".lock", "a+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                with open(self.path, encoding="utf-8") as fh:
                    state = json.load(fh, parse_float=self._no_float)
            except FileNotFoundError:
                state = {"windows": {}, "receipts": {}}
            except ValueError as exc:
                raise QedfyBudgetError("LEDGER_CORRUPT", 503) from exc
            result = change(state)
            fd, tmp = tempfile.mkstemp(dir=os.path.dirname(self.path), prefix=".ledger-")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump(state, fh, sort_keys=True)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.replace(tmp, self.path)
            except BaseException:
                os.unlink(tmp)
                raise
            return result

    @staticmethod
    def _no_float(text):
        raise ValueError("float in ledger: " + text)

    def open_window(self, swarm, receipt, token_budget, tool_call_quota, token_floor=0, window_s=3600):
        for name, value in (("token_budget", token_budget), ("tool_call_quota", tool_call_quota),
                            ("token_floor", token_floor), ("window_s", window_s)):
            _natural(value, name)
        fields = verify_receipt(receipt, self.issuer_pubkey)
        now = self.now()
        expires = fields["issued"] + window_s
        if fields["issued"] > now + CLOCK_SKEW_S or now >= expires:
            raise QedfyBudgetError("RECEIPT_EXPIRED")

        def change(state):
            if fields["id"] in state["receipts"]:
                raise QedfyBudgetError("RECEIPT_ALREADY_USED")
            state["receipts"][fields["id"]] = expires
            state["windows"][swarm] = {
                "receipt": fields["id"], "expires": expires, "token_floor": token_floor,
                "tokens_left": token_budget, "calls_left": tool_call_quota, "reservations": {},
            }
            return expires
        return self._transaction(change)

    def _window(self, state, swarm):
        window = state["windows"].get(swarm)
        if window is None:
            raise QedfyBudgetError("BUDGET_WINDOW_NOT_OPEN")
        if self.now() >= window["expires"]:
            raise QedfyBudgetError("BUDGET_WINDOW_EXPIRED")
        return window

    def reserve(self, swarm, tokens, calls):
        _natural(tokens, "tokens")
        _natural(calls, "calls")

        def change(state):
            window = self._window(state, swarm)
            if window["tokens_left"] - tokens < window["token_floor"]:
                raise QedfyBudgetError("TOKEN_FLOOR_BREACH")
            if window["calls_left"] < calls:
                raise QedfyBudgetError("TOOL_CALL_QUOTA_EXHAUSTED")
            window["tokens_left"] -= tokens
            window["calls_left"] -= calls
            rid = uuid.uuid4().hex
            window["reservations"][rid] = [tokens, calls]
            return rid
        return self._transaction(change)

    def settle(self, swarm, rid, tokens, calls):
        """Replaces the reservation with the actual use. Unknown or repeated ids change nothing."""
        _natural(tokens, "tokens")
        _natural(calls, "calls")

        def change(state):
            window = state["windows"].get(swarm)
            held = window["reservations"].pop(rid, None) if window else None
            if held is None:
                return False
            window["tokens_left"] += held[0] - tokens
            window["calls_left"] += held[1] - calls
            return True
        return self._transaction(change)

    def snapshot(self, swarm):
        def change(state):
            window = state["windows"].get(swarm)
            return None if window is None else dict(window, reservations=len(window["reservations"]))
        return self._transaction(change)


def _field(obj, name, default=None):
    return obj.get(name, default) if isinstance(obj, dict) else getattr(obj, name, default)


def _call_signature(tool_calls):
    parts = []
    for call in tool_calls:
        fn = _field(call, "function") or {}
        args = _field(fn, "arguments") or ""
        try:
            args = json.dumps(json.loads(args), sort_keys=True)
        except (TypeError, ValueError):
            args = str(args)
        parts.append([str(_field(fn, "name")), args])
    return json.dumps(sorted(parts))


def trailing_repeats(messages):
    """How many times in a row the agent has just issued the very same tool calls."""
    signatures = [_call_signature(_field(m, "tool_calls")) for m in messages
                  if _field(m, "role") == "assistant" and _field(m, "tool_calls")]
    count = 0
    for signature in reversed(signatures):
        if signature != signatures[-1]:
            break
        count += 1
    return count


class QedfyBudgetHook(CustomLogger):
    def __init__(self, ledger, default_max_tokens=4096, max_identical_calls=3):
        super().__init__()
        self.ledger = ledger
        self.default_max_tokens = default_max_tokens
        self.max_identical_calls = max_identical_calls

    @staticmethod
    def swarm_of(user_api_key_dict):
        # Identity comes from the key the proxy authenticated, never from the request body.
        for name in ("team_id", "api_key", "token"):
            value = _field(user_api_key_dict, name)
            if value:
                return str(value)
        raise QedfyBudgetError("SWARM_IDENTITY_MISSING", 403)

    def _worst_case_tokens(self, data):
        # A token is at least one byte, so the UTF-8 length bounds the prompt from above.
        content = {k: data[k] for k in ("messages", "tools", "functions", "prompt", "input", "system") if data.get(k) is not None}
        size = len(json.dumps(content, ensure_ascii=False, default=str).encode("utf-8"))
        limits = [data[k] for k in ("max_tokens", "max_completion_tokens") if data.get(k) is not None]
        for limit in limits:
            _natural(limit, "max_tokens")
        if not limits:
            data["max_tokens"] = self.default_max_tokens
            limits = [self.default_max_tokens]
        choices = data.get("n")
        copies = 1 if choices is None else max(1, _natural(choices, "n"))
        return size + MESSAGE_OVERHEAD_TOKENS * len(data.get("messages") or []) + max(limits) * copies

    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        if self.ledger is None:
            raise QedfyBudgetError("BUDGET_LEDGER_NOT_CONFIGURED", 503)
        swarm = self.swarm_of(user_api_key_dict)
        if trailing_repeats(data.get("messages") or []) >= self.max_identical_calls:
            raise QedfyBudgetError("TOOL_LOOP_DETECTED")
        rid = self.ledger.reserve(swarm, self._worst_case_tokens(data), 1 if data.get("tools") or data.get("functions") else 0)
        data["metadata"] = dict(data.get("metadata") or {}, qedfy_reservation=[swarm, rid])
        return data

    @staticmethod
    def _reservation(kwargs):
        for holder in (_field(kwargs.get("litellm_params") or {}, "metadata"), kwargs.get("metadata")):
            found = _field(holder or {}, "qedfy_reservation")
            if found:
                return found
        return None

    async def async_log_success_event(self, kwargs, response_obj, start_time, end_time):
        reservation = self._reservation(kwargs)
        total = _field(_field(response_obj, "usage"), "total_tokens")
        if reservation is None or not isinstance(total, int):
            return  # without reported usage the worst-case reservation stays charged
        calls = 0
        for choice in _field(response_obj, "choices") or []:
            calls += len(_field(_field(choice, "message"), "tool_calls") or [])
        self.ledger.settle(reservation[0], reservation[1], total, calls)

    async def async_log_failure_event(self, kwargs, response_obj, start_time, end_time):
        reservation = self._reservation(kwargs)
        if reservation is not None:
            self.ledger.settle(reservation[0], reservation[1], 0, 0)


def hook_from_env():
    path = os.environ.get("QEDFY_BUDGET_LEDGER")
    return QedfyBudgetHook(BudgetLedger(path) if path else None)


proxy_handler_instance = hook_from_env()


def main(argv):
    parser = argparse.ArgumentParser(prog="litellm_budget_hook.py")
    parser.add_argument("command", choices=["open", "show"])
    parser.add_argument("--ledger", default=os.environ.get("QEDFY_BUDGET_LEDGER"))
    parser.add_argument("--swarm", required=True)
    parser.add_argument("--receipt-hex")
    parser.add_argument("--tokens", type=int, default=0)
    parser.add_argument("--token-floor", type=int, default=0)
    parser.add_argument("--tool-calls", type=int, default=0)
    parser.add_argument("--window-s", type=int, default=3600)
    args = parser.parse_args(argv)
    if not args.ledger:
        parser.error("--ledger or QEDFY_BUDGET_LEDGER is required")
    ledger = BudgetLedger(args.ledger)
    try:
        if args.command == "open":
            ledger.open_window(args.swarm, bytes.fromhex(args.receipt_hex or ""), args.tokens, args.tool_calls,
                               args.token_floor, args.window_s)
        print(json.dumps(ledger.snapshot(args.swarm), sort_keys=True))
    except (QedfyBudgetError, ValueError) as exc:
        print(getattr(exc, "code", "RECEIPT_HEX_MALFORMED"), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
