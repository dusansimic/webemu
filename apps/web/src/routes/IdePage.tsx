import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router";
import { InstructionDialog } from "@/ide/InstructionDialog";
import { Toolbar } from "@/ide/Toolbar";
import { useShortcuts } from "@/ide/useShortcuts";
import { DockLayout } from "@/layout/DockLayout";
import { MobileLayout } from "@/layout/MobileLayout";
import { useMediaQuery } from "@/lib/hooks";
import { useEditorStore } from "@/stores/editorStore";
import { useInspectorStore } from "@/stores/inspectorStore";
import { useInstructionStore } from "@/stores/instructionStore";
import { useMemoryViewStore } from "@/stores/memoryViewStore";
import { useProjectStore } from "@/stores/projectStore";
import { useSessionStore } from "@/stores/sessionStore";

type Phase = "loading" | "ready" | "missing";

export function IdePage() {
  const { projectId = "" } = useParams();
  const [phase, setPhase] = useState<Phase>("loading");
  const mobile = useMediaQuery("(max-width: 767px)");
  useShortcuts();

  useEffect(() => {
    let live = true;
    setPhase("loading");
    // The dialog shows values of the previous project: close it, drop pending requests.
    useInstructionStore.getState().close();
    useMemoryViewStore.setState({ request: null });
    const project = useProjectStore.getState();
    const session = useSessionStore.getState();
    (async () => {
      const ok = await project.open(projectId);
      if (!live) return;
      if (!ok) {
        setPhase("missing");
        return;
      }
      useEditorStore.getState().setActiveFile(useProjectStore.getState().entry);
      useInspectorStore.getState().setTarget(null);
      setPhase("ready");
      await session.start();
      void session.lintNow();
    })();
    const flush = () => void useProjectStore.getState().flush();
    window.addEventListener("beforeunload", flush);
    return () => {
      live = false;
      window.removeEventListener("beforeunload", flush);
      void project.flush();
      session.dispose();
    };
  }, [projectId]);

  if (phase === "missing") return <Navigate to="/" replace />;
  if (phase === "loading") {
    return <div className="p-6 text-sm text-muted-foreground">Loading project…</div>;
  }
  return (
    <div className="flex h-screen flex-col bg-background">
      <Toolbar />
      {mobile ? <MobileLayout /> : <DockLayout />}
      <InstructionDialog />
    </div>
  );
}
