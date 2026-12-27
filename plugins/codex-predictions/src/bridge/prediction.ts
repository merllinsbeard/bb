import { z } from "zod";
import type { Prediction } from "bb-plugin-composer-predictions/contract";
import type { CodexAppServerConnection } from "./app-server-connection.js";

const NO_PREDICTION = "NO_PREDICTION";
const MAX_LENGTH = 500;
const TIMEOUT_MS = 45_000;

export const PREDICTION_PROMPT = [
  "Do not call any tools and do not continue the task.",
  "Write the message the user is most likely to send you next, worded the way they write to",
  "you: a short, direct request of at most 20 words. Prefer a concrete next step that follows",
  "from your last reply. Reply with only that message, no quotes or preamble.",
  `Reply ${NO_PREDICTION} only if the user has said they are done.`,
].join(" ");

const sampleResponseSchema = z
  .object({ text: z.string().nullable() })
  .passthrough();

export async function predictNextMessage(args: {
  connection: CodexAppServerConnection;
  codexThreadId: string;
  turnId: string;
  signal: AbortSignal;
}): Promise<Prediction> {
  const result = await args.connection.request({
    method: "thread/sample",
    params: {
      threadId: args.codexThreadId,
      expectedTurnId: args.turnId,
      prompt: PREDICTION_PROMPT,
      effort: "low",
      threadSource: "composer_predictions",
      turnTrigger: "composer_predictions",
      responsesapiClientMetadata: { generation_trigger: "composer_prediction" },
    },
    resultSchema: sampleResponseSchema,
    timeoutMs: TIMEOUT_MS,
    cancel: { method: "thread/sample/cancel", signal: args.signal },
  });
  const text = result.text?.trim() ?? "";
  const isGuess =
    text !== "" &&
    text.length <= MAX_LENGTH &&
    !text.includes(NO_PREDICTION) &&
    !/^[[{]/u.test(text);
  return isGuess ? { text } : null;
}
