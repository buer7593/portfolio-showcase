class HubError(Exception):
    """可安全返回给客户端的业务错误。"""

    status_code = 400
    code = "hub_error"

    def __init__(self, message: str, *, details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}

    def as_dict(self) -> dict:
        return {"error": self.code, "message": self.message, "details": self.details}


class NotFoundError(HubError):
    status_code = 404
    code = "not_found"


class ForbiddenError(HubError):
    status_code = 403
    code = "forbidden"


class ConflictError(HubError):
    status_code = 409
    code = "revision_conflict"


class ValidationError(HubError):
    status_code = 422
    code = "validation_error"


class AuthenticationError(HubError):
    status_code = 401
    code = "authentication_failed"


class ToolError(HubError):
    status_code = 422
    code = "tool_error"
