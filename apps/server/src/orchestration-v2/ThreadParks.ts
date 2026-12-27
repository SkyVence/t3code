import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPark } from "@t3tools/contracts/threadPark";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// The choices column holds JSON text, written and read only here.
const encodeChoices = (choices: ReadonlyArray<string>) => JSON.stringify(choices);
const decodeChoices = (json: string): ReadonlyArray<string> => {
  const parsed: unknown = JSON.parse(json);
  return Array.isArray(parsed) ? parsed.filter((value) => typeof value === "string") : [];
};

export class ThreadParkError extends Schema.TaggedError<ThreadParkError>()("ThreadParkError", {
  operation: Schema.Literals(["park", "read", "resolve", "unpark"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The thread's parked question could not be stored or read (${this.operation}).`;
  }
}

interface StoredPark {
  readonly thread_id: string;
  readonly parent_thread_id: string | null;
  readonly question: string;
  readonly choices_json: string | null;
  readonly parked_at: string;
  readonly answered_at: string | null;
  readonly answer: string | null;
}

const parkOf = (row: StoredPark): ThreadPark => {
  const choices = row.choices_json === null ? undefined : decodeChoices(row.choices_json);
  return {
    threadId: ThreadId.make(row.thread_id),
    question: row.question,
    ...(choices === undefined || choices.length === 0 ? {} : { choices: [...choices] }),
    parkedAt: row.parked_at,
    answeredAt: row.answered_at,
    answer: row.answer,
  };
};

/**
 * Threads waiting on a person. A child that needs a decision parks on the question instead of
 * ending with an unanswered one; the first human message in the thread resolves the park, and the
 * thread that launched it learns the answer once.
 */
export class ThreadParks extends Context.Service<
  ThreadParks,
  {
    /** Replaces whatever the thread was parked on. Returns the park as stored. */
    readonly park: (input: {
      readonly threadId: ThreadId;
      readonly parentThreadId: ThreadId | null;
      readonly question: string;
      readonly choices?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<ThreadPark, ThreadParkError>;
    readonly find: (threadId: ThreadId) => Effect.Effect<ThreadPark | null, ThreadParkError>;
    readonly unpark: (threadId: ThreadId) => Effect.Effect<void, ThreadParkError>;
    /**
     * Records `answer` against a park that no one answered yet, and returns it. Null when the
     * thread is not parked or was already answered, which is what makes the wake happen once.
     */
    readonly resolve: (input: {
      readonly threadId: ThreadId;
      readonly answer: string;
    }) => Effect.Effect<
      { readonly park: ThreadPark; readonly parentThreadId: ThreadId | null } | null,
      ThreadParkError
    >;
  }
>()("t3/orchestration-v2/ThreadParks") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const failed = (operation: ThreadParkError["operation"]) =>
    Effect.mapError((cause: unknown) => new ThreadParkError({ operation, cause }));

  const park: ThreadParks["Service"]["park"] = Effect.fn("ThreadParks.park")(function* ({
    threadId,
    parentThreadId,
    question,
    choices,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const choicesJson =
      choices === undefined || choices.length === 0 ? null : encodeChoices(choices);
    yield* sql`
        INSERT INTO thread_parks (
          thread_id, parent_thread_id, question, choices_json, parked_at, answered_at, answer,
          woken_at
        ) VALUES (${threadId}, ${parentThreadId}, ${question}, ${choicesJson}, ${now}, NULL, NULL, NULL)
        ON CONFLICT (thread_id) DO UPDATE SET
          parent_thread_id = excluded.parent_thread_id,
          question = excluded.question,
          choices_json = excluded.choices_json,
          parked_at = excluded.parked_at,
          answered_at = NULL,
          answer = NULL,
          woken_at = NULL
      `.pipe(failed("park"));
    const stored = yield* sql<StoredPark>`
        SELECT thread_id, parent_thread_id, question, choices_json, parked_at, answered_at, answer
        FROM thread_parks WHERE thread_id = ${threadId}
      `.pipe(failed("park"));
    const [row] = stored;
    if (row === undefined) {
      return yield* new ThreadParkError({
        operation: "park",
        cause: new Error("The park was not stored."),
      });
    }
    return parkOf(row);
  });

  const find: ThreadParks["Service"]["find"] = Effect.fn("ThreadParks.find")(function* (threadId) {
    const rows = yield* sql<StoredPark>`
      SELECT thread_id, parent_thread_id, question, choices_json, parked_at, answered_at, answer
      FROM thread_parks WHERE thread_id = ${threadId}
    `.pipe(failed("read"));
    const [row] = rows;
    return row === undefined ? null : parkOf(row);
  });

  const unpark: ThreadParks["Service"]["unpark"] = Effect.fn("ThreadParks.unpark")(
    function* (threadId) {
      yield* sql`DELETE FROM thread_parks WHERE thread_id = ${threadId}`.pipe(failed("unpark"));
    },
  );

  const resolve: ThreadParks["Service"]["resolve"] = Effect.fn("ThreadParks.resolve")(function* ({
    threadId,
    answer,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    // The answer lands in the same statement that claims the park, so two messages arriving
    // together wake the parent once.
    const rows = yield* sql<StoredPark>`
        UPDATE thread_parks
        SET answered_at = ${now}, answer = ${answer}, woken_at = ${now}
        WHERE thread_id = ${threadId} AND answered_at IS NULL
        RETURNING thread_id, parent_thread_id, question, choices_json, parked_at, answered_at,
          answer
      `.pipe(failed("resolve"));
    const [row] = rows;
    return row === undefined
      ? null
      : {
          park: parkOf(row),
          parentThreadId: row.parent_thread_id === null ? null : (row.parent_thread_id as ThreadId),
        };
  });

  return { park, find, unpark, resolve } satisfies ThreadParks["Service"];
});

export const layer = Layer.effect(ThreadParks, make);
