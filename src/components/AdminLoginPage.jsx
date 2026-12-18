import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, ShieldCheck, Smartphone } from "lucide-react";
import AdminPanel from "./AdminPanel.jsx";

const BASE = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
const API = `${BASE}/functions/v1/telegram-dashboard`;

async function request(body, token = "") {
  const response = await fetch(API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: KEY,
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || "Không thể kết nối máy chủ xác thực.");
  return data;
}

export default function AdminLoginPage({ onBack, renderAuthorized }) {
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const params = new URLSearchParams(window.location.search);
        const handoff = params.get("session_handoff");
        const authError = params.get("auth_error");
        if (authError) {
          setMessage(authError);
          window.history.replaceState({}, "", window.location.pathname + window.location.hash);
        }
        if (handoff) {
          const result = await request({ action: "consume_handoff", handoff });
          localStorage.setItem("hcclip_telegram_admin_session", result.session_token);
          window.history.replaceState({}, "", window.location.pathname + window.location.hash);
          if (active) setAuthorized(true);
          return;
        }
        const token = localStorage.getItem("hcclip_telegram_admin_session");
        if (token) {
          try {
            await request({ action: "status" }, token);
            if (active) setAuthorized(true);
          } catch {
            localStorage.removeItem("hcclip_telegram_admin_session");
          }
        }
      } catch (error) {
        if (active) setMessage(error.message || "Đăng nhập Telegram thất bại.");
      } finally {
        if (active) setBusy(false);
      }
    }
    initialize();
    return () => { active = false; };
  }, []);

  function startLogin() {
    if (!KEY || !BASE) {
      setMessage("HC.CLIP chưa cấu hình kết nối máy chủ.");
      return;
    }
    setBusy(true);
    window.location.assign(`${API}?action=login_start`);
  }

  async function logout() {
    const token = localStorage.getItem("hcclip_telegram_admin_session");
    try { await request({ action: "logout" }, token); } catch {}
    localStorage.removeItem("hcclip_telegram_admin_session");
    setAuthorized(false);
  }

  if (busy) return <main className="admin-login-screen"><section className="admin-login-card"><div className="admin-login-brand"><span>HC</span><b>CLIP</b></div><LoaderCircle className="bot-spin" size={24}/><p>Đang xác minh phiên Telegram...</p></section></main>;
  if (authorized) return renderAuthorized ? renderAuthorized() : <AdminPanel onClose={async () => { await logout(); onBack?.(); }} />;

  return <main className="admin-login-screen">
    <section className="admin-login-card">
      <button className="admin-login-back" onClick={onBack}><ArrowLeft size={16}/> Về trang chủ</button>
      <div className="admin-login-brand"><span>HC</span><b>CLIP</b></div>
      <div className="admin-login-icon"><ShieldCheck size={27}/></div>
      <p className="section-kicker">TELEGRAM ADMIN AUTH</p>
      <h1>Đăng nhập quản trị</h1>
      <p className="admin-login-subtitle">Xác thực trực tiếp bằng Telegram. Bạn sẽ được chuyển đến Telegram để xác nhận, sau đó quay lại Dashboard.</p>
      <button className="admin-login-submit" disabled={!KEY || !BASE} onClick={startLogin}><Smartphone size={18}/> Đăng nhập bằng Telegram</button>
      {message && <p className="admin-login-message" role="status">{message}</p>}
      <p className="admin-login-note">Chỉ tài khoản Telegram quản trị đã được cấp quyền trên máy chủ mới được truy cập. Phiên đăng nhập có thời hạn và có thể thu hồi.</p>
    </section>
    <footer className="admin-login-footer">HC.CLIP · ADMIN CONSOLE</footer>
  </main>;
}
