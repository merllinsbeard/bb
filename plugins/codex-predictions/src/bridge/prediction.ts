import { z } from "zod";
import type { Prediction } from "../predictions.js";
import type { CodexAppServerConnection } from "./app-server-connection.js";

const MAX_SUGGESTION_LENGTH = 200;
const MIN_CONFIDENCE = 0.5;
const TIMEOUT_MS = 30_000;

const PROMPT = `Predict the next message the user would type to you in this conversation.
Write it in the user's own voice, language, spelling and length. Make it one short, concrete request or answer that follows from your last reply: answer the question you asked, confirm the step you offered, or name the obvious next step.
Never write as the assistant, never thank, never praise, and never invent facts the user has not stated.
Do not call tools. Reply with JSON only: {"suggestion": string | null, "confidence": number from 0 to 1}. Use null when nothing is likely.`;

const responseSchema = z
  .object({
    text: z.string().nullable(),
    inputTokens: z.number().nullish(),
    cachedInputTokens: z.number().nullish(),
    outputTokens: z.number().nullish(),
  })
  .passthrough();

const suggestionSchema = z.object({
  suggestion: z.string().nullable(),
  confidence: z.number(),
});

function parseSuggestion(text: string | null): string | null {
  const json = text?.match(/\{[\s\S]*\}/u)?.[0];
  if (json === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = suggestionSchema.safeParse(value);
  if (!parsed.success || parsed.data.confidence < MIN_CONFIDENCE) return null;
  const suggestion = parsed.data.suggestion?.replace(/\s+/gu, " ").trim() ?? "";
  return suggestion.length > 0 && suggestion.length <= MAX_SUGGESTION_LENGTH
    ? suggestion
    : null;
}

/** Samples the finished turn in the live Codex thread; its history is unchanged. */
export async function predictNextMessage(args: {
  connection: CodexAppServerConnection;
  codexThreadId: string;
  turnId: string;
  signal: AbortSignal;
}): Promise<Prediction> {
  const startedAt = Date.now();
  const result = await args.connection.request({
    method: "thread/sample",
    params: {
      threadId: args.codexThreadId,
      expectedTurnId: args.turnId,
      prompt: PROMPT,
      effort: "low",
      disableMcp: true,
      threadSource: "composer_predictions",
      turnTrigger: "composer_predictions",
    },
    resultSchema: responseSchema,
    timeoutMs: TIMEOUT_MS,
    cancel: { method: "thread/sample/cancel", signal: args.signal },
  });
  return {
    turnId: args.turnId,
    text: parseSuggestion(result.text),
    ms: Date.now() - startedAt,
    inputTokens: result.inputTokens ?? null,
    cachedInputTokens: result.cachedInputTokens ?? null,
    outputTokens: result.outputTokens ?? null,
  };
}
