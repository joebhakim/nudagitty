import { createRoot } from "react-dom/client";
import "./setup-summary.css";
import { SetupSummary } from "./SetupSummary";

createRoot(document.getElementById("setup-summary-root") as HTMLElement).render(<SetupSummary />);
