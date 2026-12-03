const params = new URLSearchParams(window.location.search);
const nextUrl = sanitizeNextUrl(params.get("next"));

const loginTab = document.querySelector("#loginTab");
const registerTab = document.querySelector("#registerTab");
const loginForm = document.querySelector("#loginForm");
const registerForm = document.querySelector("#registerForm");
const loginMessage = document.querySelector("#loginMessage");
const registerMessage = document.querySelector("#registerMessage");
const loginButton = document.querySelector("#loginButton");
const registerButton = document.querySelector("#registerButton");

loginTab.addEventListener("click", () => setMode("login"));
registerTab.addEventListener("click", () => setMode("register"));
loginForm.addEventListener("submit", handleLogin);
registerForm.addEventListener("submit", handleRegister);

checkExistingSession();

function setMode(mode) {
  const isLogin = mode === "login";
  loginTab.classList.toggle("active", isLogin);
  registerTab.classList.toggle("active", !isLogin);
  loginTab.setAttribute("aria-selected", String(isLogin));
  registerTab.setAttribute("aria-selected", String(!isLogin));
  loginForm.classList.toggle("active", isLogin);
  registerForm.classList.toggle("active", !isLogin);
  clearMessage(loginMessage);
  clearMessage(registerMessage);
}

async function handleLogin(event) {
  event.preventDefault();
  clearMessage(loginMessage);
  loginButton.disabled = true;
  loginButton.textContent = "登录中...";

  try {
    const body = {
      username: document.querySelector("#loginUsername").value.trim(),
      password: document.querySelector("#loginPassword").value
    };
    const response = await fetchJson("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (response.ok) {
      setSuccess(loginMessage, "登录成功，正在进入工作台。");
      window.location.assign(nextUrl);
    }
  } catch (error) {
    setError(loginMessage, error.message || "登录失败，请稍后重试。");
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "登录";
  }
}

async function handleRegister(event) {
  event.preventDefault();
  clearMessage(registerMessage);

  const password = document.querySelector("#registerPassword").value;
  const confirm = document.querySelector("#registerConfirm").value;
  if (password !== confirm) {
    setError(registerMessage, "两次输入的密码不一致。");
    return;
  }

  registerButton.disabled = true;
  registerButton.textContent = "提交中...";

  try {
    await fetchJson("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: document.querySelector("#registerUsername").value.trim(),
        password,
        inviteCode: document.querySelector("#inviteCode").value.trim()
      })
    });
    setSuccess(registerMessage, "注册成功，请切换登录。");
  } catch (error) {
    setError(registerMessage, error.message || "注册暂时不可用。");
  } finally {
    registerButton.disabled = false;
    registerButton.textContent = "提交注册";
  }
}

async function checkExistingSession() {
  try {
    const response = await fetchJson("/api/auth/session", { method: "GET" });
    if (response.ok && params.get("stay") !== "1") {
      window.location.assign(nextUrl);
    }
  } catch {
    // Unauthenticated visitors should stay on the login page.
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "请求失败");
  }
  return data;
}

function sanitizeNextUrl(value) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) {
    return "/";
  }
  if (value.startsWith("/login")) {
    return "/";
  }
  return value;
}

function setError(target, message) {
  target.classList.remove("success");
  target.textContent = message;
}

function setSuccess(target, message) {
  target.classList.add("success");
  target.textContent = message;
}

function clearMessage(target) {
  target.classList.remove("success");
  target.textContent = "";
}
