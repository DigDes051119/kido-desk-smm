import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./theme/m3.css";
import App from "./App";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null };

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: "100vh",
            background: "#e9f0fb",
            color: "#323232",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            textAlign: "center",
            gap: 14,
            fontFamily: "system-ui, sans-serif",
          }}
        >
          <strong style={{ fontSize: 18 }}>Ошибка интерфейса</strong>
          <div style={{ fontSize: 13, color: "#5b6577", maxWidth: 360, wordBreak: "break-word" }}>
            {this.state.error}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              background: "#007de4",
              color: "#fff",
              border: "none",
              borderRadius: 999,
              padding: "10px 22px",
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            Перезагрузить
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const isNativeCapacitor = Boolean(window.Capacitor?.isNativePlatform?.());
if (!isNativeCapacitor && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
