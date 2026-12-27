import { useEffect } from "react";
import { useService } from "@get-bb/plugin/app";
import {
  useComposerRenderer,
  useThreadExtensionState,
} from "@get-bb/plugin/experimental-ui";
import { useComposer } from "@get-bb/plugin/ui";
import { PromptBoxInternal } from "./composer/PromptBoxInternal";
import "./composer/composer.css";
import {
  PREDICTION_STATE,
  Predictions,
  WATCH_INTERVAL_MS,
  predictionStateSchema,
} from "./predictions.js";

function ThreadComposer({ threadId }: { threadId: string }) {
  const { input } = useComposerRenderer();
  const composer = useComposer();
  const predictions = useService(Predictions);
  const state = predictionStateSchema.safeParse(
    useThreadExtensionState(threadId, PREDICTION_STATE),
  );
  useEffect(() => {
    const watch = () => {
      if (document.visibilityState !== "visible") return;
      void predictions.watch({ threadId }).catch(() => {});
    };
    watch();
    const timer = window.setInterval(watch, WATCH_INTERVAL_MS);
    document.addEventListener("visibilitychange", watch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [predictions, threadId]);
  const prediction =
    state.success && !composer.isRunning ? (state.data?.text ?? null) : null;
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
