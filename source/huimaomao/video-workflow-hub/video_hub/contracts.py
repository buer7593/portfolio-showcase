from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from .errors import ValidationError


class ContractRegistry:
    def __init__(self, project_root: Path):
        self.schema_dir = project_root / "schemas"
        self._validators: dict[str, Draft202012Validator] = {}
        for name in ("project-create", "stage-submit", "approval", "tool-run", "pipeline"):
            path = self.schema_dir / f"{name}.schema.json"
            schema = json.loads(path.read_text(encoding="utf-8"))
            Draft202012Validator.check_schema(schema)
            self._validators[name] = Draft202012Validator(schema)

    def validate(self, contract: str, payload: Any) -> None:
        validator = self._validators[contract]
        errors = sorted(validator.iter_errors(payload), key=lambda item: list(item.path))
        if not errors:
            return
        details = []
        for error in errors:
            path = ".".join(str(item) for item in error.absolute_path) or "$"
            details.append({"path": path, "message": error.message})
        raise ValidationError("请求数据不符合契约", details={"errors": details})
