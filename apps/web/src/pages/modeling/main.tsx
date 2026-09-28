import React from "react";
import { createRoot } from "react-dom/client";
import { ProbabilisticWorkbench } from "./ProbabilisticWorkbench";
import "../../app/styles/base.css";
import "./modeling.css";

createRoot(document.getElementById("modeling-root") as HTMLElement).render(
  <React.StrictMode><ProbabilisticWorkbench /></React.StrictMode>
);
