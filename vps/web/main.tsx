import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import "../../app/worlds.css";
import "../../app/progression.css";
import "../../app/viewport.css";
import "../../app/window-motion.css";
import "./documents.css";

const documents = new Map([
  ["/privacy", () => import("../../app/privacy/page")],
  ["/delete-account", () => import("../../app/delete-account/page")],
]);

function loadPage() {
  const loadDocument = documents.get(location.pathname);
  if (loadDocument) {
    document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content = "width=device-width, initial-scale=1";
    return loadDocument();
  }
  if (location.pathname === "/admin") return import("../../app/admin/page");
  return import("../../app/page");
}

async function render() {
  const page = await loadPage();
  const metadata = "metadata" in page ? page.metadata as { title?: unknown } : undefined;
  if (typeof metadata?.title === "string") document.title = metadata.title;
  const Page = page.default;
  createRoot(document.getElementById("root")!).render(<Page />);
}

void render();
