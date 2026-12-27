import { defineService, method } from "@get-bb/plugin";
import { z } from "zod";

export const PREDICTION_STATE = "prediction";
export const PREDICTION_EXTENSION_KIND = `codex-predictions/${PREDICTION_STATE}`;
export const WATCH_INTERVAL_MS = 60_000;

export const predictionStateSchema = z
  .object({
    turnId: z.string(),
    text: z.string().min(1).nullable(),
    ms: z.number(),
    inputTokens: z.number().nullable(),
    cachedInputTokens: z.number().nullable(),
    outputTokens: z.number().nullable(),
  })
  .nullable();

export type Prediction = NonNullable<z.infer<typeof predictionStateSchema>>;

/** The app says which thread the user has on screen; only those get predictions. */
export const Predictions = defineService("codex-predictions", {
  watch: method({
    description: "Report that a thread's composer is on screen",
    input: z.object({ threadId: z.string().min(1) }),
    output: z.null(),
  }),
});
