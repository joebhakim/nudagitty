import { createRoot } from "react-dom/client";
import { FitDesignerLab } from "./FitDesignerLab";
import { InlineDesignerLab } from "./InlineDesignerLab";
import "./fit-designer.css";
import "./inline-designer.css";

createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).get("study") === "earlier" ? <FitDesignerLab /> : <InlineDesignerLab />
);
