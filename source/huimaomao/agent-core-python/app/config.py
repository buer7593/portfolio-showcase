from __future__ import annotations

import os
from dataclasses import dataclass


def _integer(name: str, default: int, minimum: int = 1) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        return default
    return value if value >= minimum else default


@dataclass(frozen=True)
class Config:
    host: str
    port: int
    service_token: str
    hmac_secret: str
    signature_ttl_seconds: int
    max_body_bytes: int

    @classmethod
    def load(cls) -> "Config":
        host = os.getenv("AGENT_CORE_HOST", "127.0.0.1")
        port = _integer("AGENT_CORE_PORT", 3014)
        if host != "127.0.0.1":
            raise RuntimeError("AGENT_CORE_HOST must be 127.0.0.1")
        if port != 3014:
            raise RuntimeError("AGENT_CORE_PORT must be 3014")
        service_token = (
            os.getenv("AGENT_INTERNAL_TOKEN")
            or os.getenv("AGENT_INTERNAL_SERVICE_TOKEN")
            or ""
        )
        hmac_secret = (
            os.getenv("AGENT_OWNER_SECRET")
            or os.getenv("AGENT_OWNER_SIGNING_SECRET")
            or ""
        )
        if len(service_token) < 24:
            raise RuntimeError("AGENT_INTERNAL_TOKEN must be at least 24 characters")
        if len(hmac_secret) < 32:
            raise RuntimeError("AGENT_OWNER_SECRET must be at least 32 characters")
        return cls(
            host=host,
            port=port,
            service_token=service_token,
            hmac_secret=hmac_secret,
            signature_ttl_seconds=_integer("AGENT_SIGNATURE_TTL_SECONDS", 60),
            max_body_bytes=_integer("AGENT_CORE_MAX_BODY_BYTES", 2 * 1024 * 1024),
        )
