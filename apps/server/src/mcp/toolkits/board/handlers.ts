import { THREAD_GROUP_BOARD_PAGE_DEFAULT } from "@t3tools/contracts/groupBoard";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as GroupBoard from "../../GroupBoard.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import { BoardToolkit } from "./tools.ts";

// The tool is hidden while the setting is off. A call that still arrives is refused here too.
const threadGroupsOn = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) =>
    scope.threadGroups === true
      ? Effect.void
      : Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message:
              "Thread groups is off on this machine. The user can turn it on in its Settings → Labs.",
          }),
        ),
  ),
);

/** The board a thread shares is its group's; a thread in no group has none. */
const readGroup = Effect.fn("mcp.readGroup")(function* () {
  yield* threadGroupsOn;
  const { projection } = yield* readThread();
  const group = projection.thread.group;
  if (group === undefined || group === null) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "This thread is in no group, so it shares no board. Put it in one with t3_thread_group first.",
    });
  }
  return { groupId: group.id, threadId: projection.thread.id };
});

const needsKey = new OrchestratorMcpFailure({
  code: "invalid_request",
  message: "This action needs `key`.",
});

export const layer = McpToolAccess.toLayer(BoardToolkit, {
  t3_board: McpToolAccess.either(
    (input) => input.action !== "append",
    McpToolAccess.readsAsCaller((input) =>
      Effect.gen(function* () {
        const board = yield* GroupBoard.GroupBoard;
        const { groupId } = yield* readGroup();
        if (input.action === "list") {
          return yield* board
            .list({
              groupId,
              limit: input.limit ?? THREAD_GROUP_BOARD_PAGE_DEFAULT,
              ...(input.beforeRevision === undefined
                ? {}
                : { beforeRevision: input.beforeRevision }),
            })
            .pipe(Effect.mapError(unavailable));
        }
        if (input.key === undefined) return yield* needsKey;
        return yield* board
          .read({
            groupId,
            key: input.key,
            ...(input.allRevisions === undefined ? {} : { allRevisions: input.allRevisions }),
          })
          .pipe(Effect.mapError(unavailable));
      }),
    ),
    McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const board = yield* GroupBoard.GroupBoard;
        const { groupId, threadId } = yield* readGroup();
        if (input.key === undefined || input.text === undefined) return yield* needsKey;
        return yield* board
          .append({
            groupId,
            key: input.key,
            text: input.text,
            author: { kind: "agent", threadId },
          })
          .pipe(Effect.mapError(unavailable));
      }),
    ),
  ),
});
