import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import "../../app/worlds.css";
import "../../app/progression.css";
import "../../app/viewport.css";
import "../../app/window-motion.css";

const paths = new Map([
  ["/privacy", () => import("../../app/privacy/page")],
  ["/delete-account", () => import("../../app/delete-account/page")],
  ["/admin", () => import("../../app/admin/page")],
]);

async function render() {
  const page = await (paths.get(location.pathname) ?? (() => import("../../app/page")))();
  const metadata = "metadata" in page ? page.metadata as { title?: unknown } : undefined;
  if (typeof metadata?.title === "string") document.title = metadata.title;
  const Page = page.default;
  createRoot(document.getElementById("root")!).render(<Page />);
}

void render();
