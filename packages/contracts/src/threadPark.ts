import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** How long the question a thread parks on may be. Longer text is refused, never cut. */
export const THREAD_PARK_QUESTION_MAX_CHARS = 2_000;
/** How many choices a park may offer, and how long each may be. */
export const THREAD_PARK_CHOICE_MAX_COUNT = 20;
export const THREAD_PARK_CHOICE_MAX_CHARS = 200;

const ParkQuestion = TrimmedNonEmptyString.check(
  Schema.isMaxLength(THREAD_PARK_QUESTION_MAX_CHARS),
);
const ParkChoice = TrimmedNonEmptyString.check(Schema.isMaxLength(THREAD_PARK_CHOICE_MAX_CHARS));

export const ThreadParkAction = Schema.Literals(["park", "status", "unpark"]);
export type ThreadParkAction = typeof ThreadParkAction.Type;

/**
 * A thread parks itself, so the tool has no `threadId`: the calling thread is the one that waits.
 * `park` on an already parked thread replaces the question it is waiting on.
 */
export const ThreadParkInput = Schema.Struct({
  action: ThreadParkAction,
  /** `park`: what the thread needs a decision on. */
  question: Schema.optional(ParkQuestion),
  /** `park`: the answers a human may pick from. A human may always answer in their own words. */
  choices: Schema.optional(
    Schema.Array(ParkChoice).check(Schema.isMaxLength(THREAD_PARK_CHOICE_MAX_COUNT)),
  ),
}).check(
  Schema.makeFilter((input) =>
    input.action !== "park" || input.question !== undefined ? true : "park needs `question`.",
  ),
);
export type ThreadParkInput = typeof ThreadParkInput.Type;

export const ThreadPark = Schema.Struct({
  threadId: ThreadId,
  question: Schema.String,
  /** Absent when the thread offered no choices. */
  choices: Schema.optional(Schema.Array(Schema.String)),
  parkedAt: IsoDateTime,
  /** Set once a human replied in the thread. A parked question answered this way never asks again. */
  answeredAt: Schema.NullOr(IsoDateTime),
  answer: Schema.NullOr(Schema.String),
});
export type ThreadPark = typeof ThreadPark.Type;

export const ThreadParkResult = Schema.Struct({
  threadId: ThreadId,
  /** The thread's park, or null once it has none. */
  park: Schema.NullOr(ThreadPark),
});
export type ThreadParkResult = typeof ThreadParkResult.Type;
