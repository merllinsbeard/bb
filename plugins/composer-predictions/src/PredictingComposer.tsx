import { useSyncExternalStore } from "react";
import { useObserve, useService } from "@get-bb/plugin/app";
import { useComposerRenderer } from "@get-bb/plugin/experimental-ui";
import { useComposer } from "@get-bb/plugin/ui";
import { PromptBoxInternal } from "./composer/PromptBoxInternal";
import { ComposerPredictions } from "./contract";

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
  );
}

function ThreadComposer({ threadId }: { threadId: string }) {
  const { input } = useComposerRenderer();
  const { isRunning } = useComposer();
  const predictions = useService(ComposerPredictions);
  const visible = usePageVisible();
  const snapshot = useObserve(
    visible ? predictions.prediction(threadId) : undefined,
  );
  const prediction =
    !isRunning && snapshot?.status === "ready"
      ? (snapshot.data?.text ?? null)
      : null;
  return <PromptBoxInternal {...input} prediction={prediction} />;
}

export function PredictingComposer() {
  const { input } = useComposerRenderer();
  const { scope } = useComposer();
  return scope.kind === "thread" ? (
    <ThreadComposer key={scope.threadId} threadId={scope.threadId} />
  ) : (
    <PromptBoxInternal {...input} prediction={null} />
  );
}
