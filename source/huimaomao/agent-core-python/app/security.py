from __future__ import annotations

import hashlib
import hmac
import re
import threading
import time
from dataclasses import dataclass

HEADER_TOKEN = "x-agent-token"
HEADER_OWNER = "x-agent-owner"
HEADER_ROLE = "x-agent-role"
HEADER_TIMESTAMP = "x-agent-timestamp"
HEADER_NONCE = "x-agent-nonce"
HEADER_BODY_SHA256 = "x-agent-body-sha256"
HEADER_SIGNATURE = "x-agent-signature"

_NONCE_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_HEX_RE = re.compile(r"^[a-f0-9]{64}$")


class SecurityError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code


@dataclass(frozen=True)
class Identity:
    owner: str
    role: str


class NonceStore:
    def __init__(self) -> None:
        self._values: dict[tuple[str, str], float] = {}
        self._lock = threading.Lock()

    def claim(self, owner: str, nonce: str, expires_at: float) -> None:
        now = time.time()
        key = (owner, nonce)
        with self._lock:
            if len(self._values) > 10_000:
                self._values = {
                    item: expiry
                    for item, expiry in self._values.items()
                    if expiry > now
                }
            if self._values.get(key, 0) > now:
                raise SecurityError(409, "nonce_replayed", "Request nonce was already used")
            self._values[key] = expires_at


def _canonical(
    method: str,
    pathname: str,
    owner: str,
    role: str,
    timestamp: str,
    nonce: str,
    body_sha256: str,
) -> str:
    return "\n".join(
        (method.upper(), pathname, owner, role, timestamp, nonce, body_sha256)
    )


def verify(
    *,
    method: str,
    pathname: str,
    headers: dict[str, str],
    raw_body: bytes,
    service_token: str,
    hmac_secret: str,
    ttl_seconds: int,
    nonce_store: NonceStore,
    now: float | None = None,
) -> Identity:
    def required(name: str) -> str:
        value = headers.get(name, "")
        if not value:
            raise SecurityError(401, "missing_signature_header", f"Missing {name}")
        return value

    token = required(HEADER_TOKEN)
    owner = required(HEADER_OWNER)
    role = required(HEADER_ROLE)
    timestamp = required(HEADER_TIMESTAMP)
    nonce = required(HEADER_NONCE)
    supplied_hash = required(HEADER_BODY_SHA256)
    signature = required(HEADER_SIGNATURE)
    if not hmac.compare_digest(token, service_token):
        raise SecurityError(401, "invalid_service_token", "Invalid service token")
    if len(owner) > 200 or any(char in owner for char in "\r\n\0"):
        raise SecurityError(401, "invalid_owner", "Invalid signed owner")
    if role not in {"user", "admin"}:
        raise SecurityError(403, "invalid_role", "Invalid signed role")
    if len(nonce) > 200 or not _NONCE_RE.fullmatch(nonce):
        raise SecurityError(401, "invalid_nonce", "Invalid request nonce")
    if not _HEX_RE.fullmatch(supplied_hash):
        raise SecurityError(401, "invalid_body_hash", "Invalid body hash")
    if not _HEX_RE.fullmatch(signature):
        raise SecurityError(401, "invalid_signature", "Invalid signature")
    current = time.time() if now is None else now
    try:
        request_time = int(timestamp)
    except ValueError as error:
        raise SecurityError(401, "expired_signature", "Signature is expired") from error
    if abs(current - request_time) > ttl_seconds:
        raise SecurityError(401, "expired_signature", "Signature is expired")
    actual_hash = hashlib.sha256(raw_body).hexdigest()
    if not hmac.compare_digest(actual_hash, supplied_hash):
        raise SecurityError(401, "body_hash_mismatch", "Body hash mismatch")
    expected = hmac.new(
        hmac_secret.encode("utf-8"),
        _canonical(
            method,
            pathname,
            owner,
            role,
            timestamp,
            nonce,
            supplied_hash,
        ).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise SecurityError(401, "invalid_signature", "Invalid signature")
    nonce_store.claim(owner, nonce, request_time + 120)
    return Identity(owner=owner, role=role)
