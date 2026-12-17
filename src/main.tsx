import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { MatrixRain } from "./components/MatrixRain";
import { FindBar } from "./components/FindBar";
import { TitleBar } from "./components/TitleBar";
import "./fonts";
import "./index.css";
import { applyAppearance, loadAppearance } from "./store/appearance";

// Apply the saved theme/font before the first paint.
applyAppearance(loadAppearance());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MatrixRain />
    <TitleBar />
    <App />
    <FindBar />
  </React.StrictMode>,
);
