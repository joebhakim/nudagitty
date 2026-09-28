import { createRoot } from "react-dom/client";
import "../../app/styles/index.css";
import "./gallery.css";
import "./prototype/output-boxes.css";
import { Gallery } from "./Gallery";

createRoot(document.getElementById("gallery-root") as HTMLElement).render(<Gallery />);
