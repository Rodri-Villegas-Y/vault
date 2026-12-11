import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./fonts";
import "./index.css";
import { applyAppearance, loadAppearance } from "./store/appearance";

// Apply the saved theme/font before the first paint.
applyAppearance(loadAppearance());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
