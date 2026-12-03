package gui

import (
	"html/template"
	"net/http"
	"strings"
)

var nativeSharedLogin = template.Must(template.New("shared-sign-in").Parse(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>magpie · 登录管理控制台</title><style>
:root{color-scheme:light;--purple:#5546ee;--ink:#26262c;--muted:#777780;--line:#e8e8ed}
*{box-sizing:border-box}body{margin:0;min-height:100vh;color:var(--ink);font:14px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei UI',sans-serif;background:#f5f5f7;display:grid;place-items:center}
main{width:min(420px,calc(100% - 32px));padding:42px 36px;background:#fff;border:1px solid var(--line);border-radius:20px;box-shadow:0 12px 44px #27223c06;margin:32px 0}
.brand{display:flex;justify-content:center;align-items:center;gap:10px;font-size:23px;font-weight:650;margin-bottom:32px}.mark{display:grid;place-items:center;background:var(--purple);color:white;width:36px;height:36px;border-radius:12px;font-size:29px}
h1{font-size:21px;line-height:1.4;letter-spacing:-.4px;margin:0 0 10px}p{margin:0 0 16px}.muted{color:var(--muted);font-size:13px}
.alert{font-size:12px;background:#f5f3ff;border:1px solid #e3dfff;color:#635691;border-radius:9px;padding:10px 12px;margin:22px 0}
label{font-size:13px;font-weight:550;display:block;margin:22px 0 7px}input{width:100%;height:44px;border:1px solid #d8d6e1;background:#fafafb;border-radius:9px;padding:0 12px;font:inherit}
input:focus{outline:3px solid #e8e3ff;border-color:var(--purple)}button{width:100%;height:44px;border:0;border-radius:9px;background:var(--purple);color:white;font:inherit;font-weight:550;margin-top:20px;cursor:pointer}
button:hover{background:#4434d7}button:focus-visible{outline:3px solid #c6bcff;outline-offset:3px}.fine{font-size:12px;color:var(--muted);margin:22px 0 0;line-height:1.8}.footer{margin-top:28px;border-top:1px solid var(--line);padding-top:20px;text-align:center;color:var(--muted);font-size:11px}
@media(max-width:480px){main{padding:32px 24px}}
</style></head><body><main aria-labelledby="login-title">
<div class="brand"><span class="mark" aria-hidden="true">m</span><span>magpie</span></div>
<h1 id="login-title">登录管理控制台</h1><p class="muted">供应商、模型、路由与网关，集中在这里管理。</p>
<div class="alert" role="alert">{{.Message}}</div>
<form method="post" action="/_magpie/sign-in"><input type="hidden" name="back" value="{{.Back}}">
<label for="management-key">管理登录密码 / 密钥</label>
<input id="management-key" name="key" type="password" autocomplete="current-password" required autofocus>
<button type="submit">登录</button></form>
<p class="fine">继续使用原 CPA 控制台密码，或此服务器的管理密钥。模型调用密钥用于应用接入。</p>
<div class="footer">Magpie · 服务器共享管理</div></main></body></html>`))

func nativeSharedTurnedAway(w http.ResponseWriter, r *http.Request, back, why string) {
	message := "尚未登录，或当前登录信息已失效。请重新登录。"
	if strings.Contains(why, "That key is not") {
		message = "管理登录密码或密钥不正确，请检查后重试。"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
	w.WriteHeader(http.StatusUnauthorized)
	_ = nativeSharedLogin.Execute(w, struct{ Message, Back string }{message, localPath(back)})
}
