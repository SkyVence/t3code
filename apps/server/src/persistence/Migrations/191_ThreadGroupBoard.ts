import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A group's board is the entries themselves, not state derived from events, so it has no
// projection and no log. Append-only: a correction is a new revision of the same key, which is
// why (group_id, entry_key, revision) is the key and nothing updates or deletes a row.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE thread_group_board (
      group_id TEXT NOT NULL,
      entry_key TEXT NOT NULL,
      revision INTEGER NOT NULL,
      author_kind TEXT NOT NULL,
      author_thread_id TEXT,
      created_at TEXT NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (group_id, entry_key, revision)
    )
  `;
  // One page of the whole board reads this index backwards, newest first.
  yield* sql`
    CREATE INDEX thread_group_board_group_revision_idx
    ON thread_group_board(group_id, revision DESC)
  `;
});
