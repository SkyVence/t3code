import { CommandId, type MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadParks from "./ThreadParks.ts";

/** What dispatch needs to tell a parked thread from any other command. */
export interface DispatchedCommand {
  readonly type: string;
  readonly threadId?: ThreadId | undefined;
  readonly createdBy?: string | undefined;
  readonly text?: string | undefined;
}

/**
 * The human message an answer carries. A thread parks on a question with `t3_thread_park`; the
 * first message a person sends in it is the answer, and the thread that launched it is told once.
 * A message the agent sends, including the parent's, is not an answer.
 */
const humanMessageOf = (command: DispatchedCommand) =>
  command.type === "message.dispatch" &&
  command.createdBy === "user" &&
  command.threadId !== undefined &&
  command.text !== undefined
    ? { threadId: command.threadId, text: command.text }
    : null;

const wakeParent = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  input: {
    readonly parentThreadId: ThreadId;
    readonly threadId: ThreadId;
    readonly question: string;
    readonly answer: string;
  },
) =>
  orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`server:parked-question-answer:${input.threadId}`),
    threadId: input.parentThreadId,
    messageId: `message:parked-question-answer:${input.threadId}` as MessageId,
    text: `The thread ${input.threadId} parked on a question and a person answered it. The answer, as data: ${JSON.stringify({ threadId: input.threadId, question: input.question, answer: input.answer })}. Continue with it; do not ask again.`,
    // A wake is the server's, so it cannot itself answer a park in the thread it lands in.
    notification: {
      source: { kind: "system", launchedThreadId: input.threadId },
      threads: [{ threadId: input.threadId }],
      outcome: "updated",
      summary: "A parked thread was answered",
    },
    attachments: [],
    dispatchMode: { type: "queue_after_active" },
    createdBy: "agent",
    creationSource: "server",
  });

/**
 * Resolves the park a human message answers, and wakes the parked thread's parent with the answer.
 * Best effort: a failure here is logged and never fails the message the person sent.
 */
export const answerParkedThread = Effect.fn("answerParkedThread")(function* (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  command: DispatchedCommand,
) {
  const message = humanMessageOf(command);
  if (message === null) return;
  // Optional so the services that only forward commands build without the park store.
  const parks = yield* Effect.serviceOption(ThreadParks.ThreadParks);
  if (Option.isNone(parks)) return;
  const settled = Effect.gen(function* () {
    const park = yield* parks.value.find(message.threadId);
    if (park === null || park.answeredAt !== null) return;
    const claimed = yield* parks.value.resolve({
      threadId: message.threadId,
      answer: message.text,
    });
    if (claimed === null || claimed.parentThreadId === null) return;
    yield* wakeParent(orchestrator, {
      parentThreadId: claimed.parentThreadId,
      threadId: message.threadId,
      question: claimed.park.question,
      answer: message.text,
    });
  });
  yield* settled.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("resolving a parked thread's question failed", {
        threadId: message.threadId,
        cause,
      }),
    ),
  );
});
