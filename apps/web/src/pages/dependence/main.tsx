import { createRoot } from "react-dom/client";
import { DependenceExplainer } from "./DependenceExplainer";
import "../effects/effects.css";

createRoot(document.getElementById("dependence-root") as HTMLElement).render(<DependenceExplainer />);
