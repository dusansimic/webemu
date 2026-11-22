import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ensureBuiltins } from "@/lib/arch";
import { ProjectsPage } from "@/routes/ProjectsPage";

ensureBuiltins();

// The IDE (dockview, CodeMirror, every panel) is only needed once a project is opened.
const IdePage = lazy(() => import("@/routes/IdePage").then((m) => ({ default: m.IdePage })));

export function App() {
  return (
    <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route
            path="/p/:projectId"
            element={
              <Suspense
                fallback={<div className="p-6 text-sm text-muted-foreground">Loading…</div>}
              >
                <IdePage />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster />
    </TooltipProvider>
  );
}
