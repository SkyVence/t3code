import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A park is a thread waiting on a person, not state derived from the thread's events: it outlives
// a turn, it needs no provider that asks questions, and the answer may arrive with no run active.
// One row per thread, replaced when the thread parks on a new question.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE thread_parks (
      thread_id TEXT PRIMARY KEY,
      parent_thread_id TEXT,
      question TEXT NOT NULL,
      choices_json TEXT,
      parked_at TEXT NOT NULL,
      answered_at TEXT,
      answer TEXT,
      woken_at TEXT
    )
  `;
});
