import type {
  ThreadGroupBoardAppendResult,
  ThreadGroupBoardAuthor,
  ThreadGroupBoardListResult,
  ThreadGroupBoardReadResult,
} from "@t3tools/contracts/groupBoard";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class GroupBoardError extends Schema.TaggedError<GroupBoardError>()("GroupBoardError", {
  operation: Schema.Literals(["list", "read", "append"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The group board could not be written to or read (${this.operation}).`;
  }
}

interface StoredEntry {
  readonly key: string;
  readonly revision: number;
  readonly author_kind: string;
  readonly author_thread_id: string | null;
  readonly created_at: string;
  readonly text: string;
  readonly chars: number;
}

const authorOf = (row: StoredEntry): ThreadGroupBoardAuthor => ({
  kind: row.author_kind === "human" ? "human" : "agent",
  ...(row.author_thread_id === null ? {} : { threadId: ThreadId.make(row.author_thread_id) }),
});

/**
 * The board a thread's group shares. Group scoped and append-only: an entry is written with a
 * monotonic `revision` and never updated or deleted, so a correction is another revision of the
 * same key and two writers cannot overwrite each other.
 */
export class GroupBoard extends Context.Service<
  GroupBoard,
  {
    readonly list: (input: {
      readonly groupId: string;
      readonly beforeRevision?: number | undefined;
      readonly limit: number;
    }) => Effect.Effect<ThreadGroupBoardListResult, GroupBoardError>;
    readonly read: (input: {
      readonly groupId: string;
      readonly key: string;
      readonly allRevisions?: boolean | undefined;
    }) => Effect.Effect<ThreadGroupBoardReadResult, GroupBoardError>;
    readonly append: (input: {
      readonly groupId: string;
      readonly key: string;
      readonly text: string;
      readonly author: ThreadGroupBoardAuthor;
    }) => Effect.Effect<ThreadGroupBoardAppendResult, GroupBoardError>;
  }
>()("t3/mcp/GroupBoard") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const failed = (operation: GroupBoardError["operation"]) =>
    Effect.mapError((cause: unknown) => new GroupBoardError({ operation, cause }));

  // One row per key: its newest revision, so a busy key cannot flood a page.
  const list: GroupBoard["Service"]["list"] = Effect.fn("GroupBoard.list")(function* ({
    groupId,
    beforeRevision,
    limit,
  }) {
    const rows = yield* sql<StoredEntry>`
        SELECT entry_key AS "key", revision, author_kind, author_thread_id, created_at,
          length(text) AS chars
        FROM thread_group_board
        WHERE group_id = ${groupId}
          AND revision = (
            SELECT MAX(newer.revision) FROM thread_group_board AS newer
            WHERE newer.group_id = thread_group_board.group_id
              AND newer.entry_key = thread_group_board.entry_key
          )
          AND (${beforeRevision ?? null} IS NULL OR revision < ${beforeRevision ?? null})
        ORDER BY revision DESC
        LIMIT ${limit + 1}
      `.pipe(failed("list"));
    const page = rows.slice(0, limit);
    return {
      groupId,
      entries: page.map((row) => ({
        key: row.key,
        revision: row.revision,
        author: authorOf(row),
        createdAt: row.created_at,
        chars: row.chars,
      })),
      nextBeforeRevision: rows.length > limit ? (page.at(-1)?.revision ?? null) : null,
    };
  });

  const read: GroupBoard["Service"]["read"] = Effect.fn("GroupBoard.read")(function* ({
    groupId,
    key,
    allRevisions,
  }) {
    const rows = yield* sql<StoredEntry>`
        SELECT entry_key AS "key", revision, author_kind, author_thread_id, created_at,
          length(text) AS chars, text
        FROM thread_group_board
        WHERE group_id = ${groupId} AND entry_key = ${key}
        ORDER BY revision DESC
        ${allRevisions === true ? sql`` : sql`LIMIT 1`}
      `.pipe(failed("read"));
    return {
      groupId,
      entries: [...rows].reverse().map((row) => ({
        groupId,
        key: row.key,
        revision: row.revision,
        author: authorOf(row),
        createdAt: row.created_at,
        text: row.text,
      })),
    };
  });

  const append: GroupBoard["Service"]["append"] = Effect.fn("GroupBoard.append")(function* ({
    groupId,
    key,
    text,
    author,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    // The revision is read in the same statement that writes it, so concurrent appends
    // serialize on the write lock rather than racing on the key.
    const [row] = yield* sql<{ readonly revision: number; readonly created_at: string }>`
        INSERT INTO thread_group_board (
          group_id, entry_key, revision, author_kind, author_thread_id, created_at, text
        ) VALUES (
          ${groupId}, ${key},
          (
            SELECT COALESCE(MAX(revision), 0) + 1 FROM thread_group_board
            WHERE group_id = ${groupId}
          ),
          ${author.kind}, ${author.threadId ?? null}, ${now}, ${text}
        )
        RETURNING revision, created_at
      `.pipe(failed("append"));
    if (row === undefined) {
      return yield* new GroupBoardError({
        operation: "append",
        cause: new Error("The board entry was not stored."),
      });
    }
    return { groupId, key, revision: row.revision, createdAt: row.created_at };
  });

  return { list, read, append } satisfies GroupBoard["Service"];
});

export const layer = Layer.effect(GroupBoard, make);
