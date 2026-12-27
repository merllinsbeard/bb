import { defineService, event, method, state } from "@get-bb/plugin";
import type { ChildContext } from "@get-bb/plugin/server";
import { z } from "zod";

export const PREDICTION_STATE = "prediction";
const PREDICTION_KINDS: ReadonlySet<string> = new Set([
  `codex-predictions/${PREDICTION_STATE}`,
  `claude-predictions/${PREDICTION_STATE}`,
]);

export function isPredictionKind(kind: string): boolean {
  return PREDICTION_KINDS.has(kind);
}

export const predictionSchema = z
  .object({ text: z.string().min(1) })
  .nullable();
export type Prediction = z.infer<typeof predictionSchema>;

const threadSchema = z.object({ threadId: z.string().min(1) });

export const ComposerPredictions = defineService("composer-predictions", {
  prediction: state({
    description: "The predicted next message of a thread",
    id: z.string().min(1),
    output: predictionSchema,
  }),
  openThreads: method({
    description: "The threads whose composer someone has on screen",
    output: z.array(z.string()),
  }),
  opened: event(threadSchema),
  closed: event(threadSchema),
} as const);

type PredictionsContext = ChildContext<readonly [typeof ComposerPredictions]>;

export function followOpenThreads(
  ctx: PredictionsContext,
  open: Set<string>,
  onOpen: (threadId: string) => void = () => {},
): () => void {
  ctx.on("composer-predictions/opened", ({ threadId }) => {
    open.add(threadId);
    onOpen(threadId);
  });
  ctx.on("composer-predictions/closed", ({ threadId }) => {
    open.delete(threadId);
  });
  void ctx.composerPredictions.openThreads().then((threadIds) => {
    for (const threadId of threadIds) open.add(threadId);
  });
  return () => open.clear();
}
