import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** How long one board entry may be. Longer text is refused, never cut. */
export const THREAD_GROUP_BOARD_ENTRY_MAX_CHARS = 8_000;

/** How many entries one `list` call returns without a cursor. */
export const THREAD_GROUP_BOARD_PAGE_DEFAULT = 50;

const BoardGroupId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-zA-Z0-9_-]+$/),
);

/** The key a writer gives an entry. Reusing it appends a revision; it never replaces one. */
const BoardEntryKey = TrimmedNonEmptyString.check(
  Schema.isMaxLength(120),
  Schema.isPattern(/^[a-zA-Z0-9_.:/-]+$/),
);

export const ThreadGroupBoardAction = Schema.Literals(["list", "read", "append"]);
export type ThreadGroupBoardAction = typeof ThreadGroupBoardAction.Type;

/**
 * Who wrote an entry. `threadId` is absent for a human writing from the group's board view,
 * which belongs to the group rather than to one thread.
 */
export const ThreadGroupBoardAuthor = Schema.Struct({
  kind: Schema.Literals(["human", "agent"]),
  threadId: Schema.optional(ThreadId),
});
export type ThreadGroupBoardAuthor = typeof ThreadGroupBoardAuthor.Type;

export const ThreadGroupBoardEntry = Schema.Struct({
  groupId: BoardGroupId,
  key: BoardEntryKey,
  /** Per group and increasing, so a reader can ask for what is new. */
  revision: NonNegativeInt,
  author: ThreadGroupBoardAuthor,
  createdAt: IsoDateTime,
  text: Schema.String,
});
export type ThreadGroupBoardEntry = typeof ThreadGroupBoardEntry.Type;

/** One key's latest state, without its text, so a list stays small on a busy board. */
export const ThreadGroupBoardSummary = Schema.Struct({
  key: BoardEntryKey,
  revision: NonNegativeInt,
  author: ThreadGroupBoardAuthor,
  createdAt: IsoDateTime,
  chars: NonNegativeInt,
});
export type ThreadGroupBoardSummary = typeof ThreadGroupBoardSummary.Type;

export const ThreadGroupBoardInput = Schema.Struct({
  action: ThreadGroupBoardAction,
  /** `read`: the key to read. `append`: the key to write under. Ignored by `list`. */
  key: Schema.optional(BoardEntryKey),
  /** `append`: the text to add. Refused over `THREAD_GROUP_BOARD_ENTRY_MAX_CHARS`. */
  text: Schema.optional(
    Schema.String.check(Schema.isMaxLength(THREAD_GROUP_BOARD_ENTRY_MAX_CHARS)),
  ),
  /** `read`: also return a key's earlier revisions, oldest first. */
  allRevisions: Schema.optional(Schema.Boolean),
  /** `list`: return keys older than this revision. */
  beforeRevision: Schema.optional(NonNegativeInt),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
}).check(
  Schema.makeFilter((input) =>
    input.action === "append"
      ? input.text !== undefined
        ? input.key !== undefined
          ? true
          : "append needs `key`."
        : "append needs `text`."
      : input.action === "read"
        ? input.key !== undefined
          ? true
          : "read needs `key`."
        : true,
  ),
);
export type ThreadGroupBoardInput = typeof ThreadGroupBoardInput.Type;

export const ThreadGroupBoardListResult = Schema.Struct({
  groupId: BoardGroupId,
  entries: Schema.Array(ThreadGroupBoardSummary),
  /** Revision to pass as `beforeRevision` for the next, older page. Null at the end. */
  nextBeforeRevision: Schema.NullOr(NonNegativeInt),
});
export type ThreadGroupBoardListResult = typeof ThreadGroupBoardListResult.Type;

export const ThreadGroupBoardReadResult = Schema.Struct({
  groupId: BoardGroupId,
  /** Oldest first. One entry unless `allRevisions` asked for more. */
  entries: Schema.Array(ThreadGroupBoardEntry),
});
export type ThreadGroupBoardReadResult = typeof ThreadGroupBoardReadResult.Type;

export const ThreadGroupBoardAppendResult = Schema.Struct({
  groupId: BoardGroupId,
  key: BoardEntryKey,
  revision: NonNegativeInt,
  createdAt: IsoDateTime,
});
export type ThreadGroupBoardAppendResult = typeof ThreadGroupBoardAppendResult.Type;
