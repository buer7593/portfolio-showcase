import os
from pathlib import Path

from app.server import create_server


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    port = int(os.environ.get("PORT", "8791"))
    server = create_server("127.0.0.1", port, root)
    print(f"项目需求拆解与研发协同平台已启动：http://127.0.0.1:{port}")
    print(f"工作区：{root}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()
