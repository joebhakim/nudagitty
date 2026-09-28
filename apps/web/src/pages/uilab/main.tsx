import { createRoot } from "react-dom/client";
import "../../app/styles/index.css";
import "./uilab.css";
import { UiLab } from "./UiLab";

createRoot(document.getElementById("uilab-root") as HTMLElement).render(<UiLab />);
