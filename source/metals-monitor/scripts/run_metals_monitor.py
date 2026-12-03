from __future__ import annotations

import sys
from pathlib import Path

from streamlit.web import cli as stcli


def main() -> int:
    app_path = Path(__file__).resolve().parents[1] / "src" / "metals_monitor" / "app.py"
    sys.argv = [
        "streamlit",
        "run",
        str(app_path),
        "--server.address",
        "127.0.0.1",
        "--server.port",
        "8501",
        "--client.toolbarMode",
        "minimal",
    ]
    return stcli.main()


if __name__ == "__main__":
    raise SystemExit(main())
