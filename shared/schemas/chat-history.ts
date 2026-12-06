import { CHAT_LIMITS } from "./chat.ts";
import { CHAT_PERIODS, CHAT_TOOL_NAMES } from "./chat-tools.ts";
import { currencyCodeSchema } from "./currencies.ts";
import { daySchema } from "./market.ts";
import { z } from "./zod.ts";

/*
 * A kept chat's `message` record: every message of that chat, read only when it
 * is opened (its place in the menu's list is the `conversation` record,
 * conversation.ts). Tool results are not kept: they are numbers of one day, some
 * of them amounts, and a chat continued later looks them up again.
 */

export const CHAT_SAVE = Object.freeze({
  /**
   * Bytes of a chat's messages as JSON. An envelope holds 64 KiB with its
   * padding; this leaves room for it.
   */
  maxBytes: 60 * 1024,
  maxMessages: 1000,
});

const messageId = z.string().min(1).max(64);

const savedPartSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("step") }),
  z.strictObject({
    type: z.literal("text"),
    text: z.string().max(CHAT_LIMITS.maxAnswerLength),
  }),
  z.strictObject({
    type: z.literal("tool"),
    name: z.enum(CHAT_TOOL_NAMES),
    /** As the model wrote it; checked against the tool's schema when read. */
    input: z.record(z.string(), z.unknown()),
    failed: z.literal(true).optional(),
  }),
]);

const chartSegmentSchema = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(20),
  share: z.number().min(0).max(1),
  slot: z
    .union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
    ])
    .nullable(),
});

/**
 * The chart under an answer (src/features/chat/charts.ts): market prices or
 * shares, never an amount. Kept so a chat opened again shows it, as of the
 * day it was drawn.
 */
const chartSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("price"),
    symbol: z.string().min(1).max(20),
    currency: currencyCodeSchema,
    period: z.enum(CHAT_PERIODS),
    points: z
      .array(
        z.strictObject({ date: daySchema, price: z.number().nonnegative() }),
      )
      .min(2)
      .max(40),
  }),
  z.strictObject({
    kind: z.literal("shares"),
    segments: z.array(chartSegmentSchema).min(1).max(6),
  }),
  z.strictObject({
    kind: z.literal("change"),
    after: z.string().min(1).max(40),
    before: z.array(chartSegmentSchema).max(6),
    later: z.array(chartSegmentSchema).max(6),
  }),
]);

const savedMessageSchema = z.discriminatedUnion("role", [
  z.strictObject({
    id: messageId,
    role: z.literal("user"),
    text: z.string().min(1).max(CHAT_LIMITS.maxQuestionLength),
  }),
  z.strictObject({
    id: messageId,
    role: z.literal("assistant"),
    parts: z.array(savedPartSchema).max(200),
    /** The person pressed Stop. */
    stopped: z.literal(true).optional(),
    /**
     * Figures of the answer that no tool returned and the question did not
     * hold, found when it ended: the tools' results are not kept to find
     * them again (src/features/chat/figure-marks.ts).
     */
    unchecked: z.array(z.string().min(1).max(40)).min(1).max(20).optional(),
    /** The chart under the answer, as drawn when it ended. */
    chart: chartSchema.optional(),
  }),
]);

export type SavedPart = z.infer<typeof savedPartSchema>;
export type SavedMessage = z.infer<typeof savedMessageSchema>;

/** What a `message` record holds: one chat's messages, oldest first. */
export const chatMessagesSchema = z.strictObject({
  v: z.literal(1),
  messages: z.array(savedMessageSchema).max(CHAT_SAVE.maxMessages),
});

export type ChatMessages = z.infer<typeof chatMessagesSchema>;
