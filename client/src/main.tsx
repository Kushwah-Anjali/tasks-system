import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import "./styles/design-system.css";
import { IconContext } from "@phosphor-icons/react";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IconContext.Provider value={{ weight: "bold", size: 20, "aria-hidden": true }}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
    </IconContext.Provider>
  </React.StrictMode>
);