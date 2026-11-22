import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { initSettings } from "./stores/settingsStore";

initSettings();
if (import.meta.env.DEV || import.meta.env.MODE === "test")
  void import("./debug").then((m) => m.exposeDebugHandle());

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
