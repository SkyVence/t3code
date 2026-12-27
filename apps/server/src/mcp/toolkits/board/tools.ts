import {
  ThreadGroupBoardAppendResult,
  ThreadGroupBoardInput,
  ThreadGroupBoardListResult,
  ThreadGroupBoardReadResult,
} from "@t3tools/contracts/groupBoard";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as GroupBoard from "../../GroupBoard.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const BoardTool = Tool.make("t3_board", {
  description:
    "Read or append to the board this thread's group shares. Any thread in the group reads and writes it, with nothing else needed. append: `key` and `text`; append-only, so reusing a key adds a revision a reader follows. read: one key, its latest revision unless `allRevisions`. list: keys, latest author, time, size. Hand findings to sibling threads here rather than in a message.",
  parameters: ThreadGroupBoardInput,
  success: Schema.Union([
    ThreadGroupBoardListResult,
    ThreadGroupBoardReadResult,
    ThreadGroupBoardAppendResult,
  ]),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    GroupBoard.GroupBoard,
  ],
})
  .annotate(Tool.Title, "Use the group board")
  // A board belongs to a group, so a machine with Labs → Thread groups off offers nothing about
  // one, and neither does a client outside a thread.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutThreadGroup);

export const BoardToolkit = Toolkit.make(BoardTool);
