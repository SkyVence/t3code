# Coordinating sibling threads

A manager thread that launches sibling threads for work has three gaps that have nothing to do
with the quality of any single child's turn. Each one is a place where the coordination between
threads is carried by prose in a transcript, and prose does not survive context compaction or a
character budget. This page records the three features that close them, and the fourth one that is
recorded and not built.

Nothing here changes `settle`, `snooze`, `archive`, groups, or the permission model. Every part is
additive: new tables, new MCP tools, and optional fields on existing results.

## 1. A board the group shares

**Problem.** Two siblings working on related problems each rediscover the same facts, because the
only channels between them are files in a shared worktree and PR branches. A manager that wants a
finding to reach its other children has to re-read each child's transcript.

**Shape.** A group-scoped, append-only board. Group scope is taken from the calling thread's
`group.id`; a thread outside a group has no board and is told so. Append-only means a correction is
another revision of the same key, never an edit, so two siblings appending at once cannot lose each
other's writing.

Each entry carries `{group, key, author, createdAt, text}`:

- `key` — a short slug the writer chooses. It is how the next reader finds the entry without
  paging the whole board.
- `author` — the writing thread's id and whether a human or an agent wrote it.
- `text` — capped at `BOARD_ENTRY_MAX_CHARS`, refused over it rather than truncated.

Read back with three tools: `board_list` (keys, latest author, time, size, revision count — no
text), `board_read` (one key, latest revision, or every revision), and `board_append`. All three act
as the calling thread, so a sibling appends without any permission it did not already need to be in
the group. A human reads and appends the same board in the web app; they cannot delete from it.

Persistence is `thread_group_board`, a table with no projection and no event log, because a board
entry is not derived state: it is the thing itself. `revision` is per group and monotonic, so a
reader can ask for what is new without comparing timestamps.

The tool surface is `t3_thread_list`'s neighbour `t3_board`, with the group taken from the calling
thread, so no `threadId` is passed and no target is checked beyond being in the group. The web app
still needs the read and append view described above; that is the one part of this feature a later
change adds, and until it lands the board is reachable from the tools and not from a screen.

**Acceptance.** Two sibling threads complete a handoff — one appends its findings under a key, the
other reads that key — with neither reading the other's transcript.

## 2. Park on a human question, and wake the parent

**Problem.** A child that needs a decision stops, indistinguishable from a child that is thinking. If
the human answers inside the child, only the child learns the answer: the parent's queued wake for
that question is cancelled when the request stops being pending, and nothing replaces it.

**Shape.** A park is a row in `thread_parks`: `{threadId, parentThreadId, question, choices?,
parkedAt}`. A thread parks itself with `t3_thread_park` (`action: "park"`), reads its own park with
`action: "status"`, and clears it with `action: "unpark"`. A park is a state of the thread, not a
question the provider is asking, so it outlives a turn and it does not require the provider to
support user-input requests.

A parked thread is not yet shown as a distinct row state. That needs `parkedQuestion` on the thread
shell, which is a field on a shared wire schema and its policy map, so it is deliberately left out
of this change: a parked thread presents as any idle one, and the child names its question in the
message it sends the user. Starting its turn after the answer is the same either way.

Resolution is the part that was missing. A reactor watches for a **human-authored** message
(`createdBy: "user"`) in a parked thread. The first such message resolves the park and dispatches
one message to the parent thread carrying `{threadId, question, answer}` as data. The row is marked
resolved before the wake is dispatched, so a second human message cannot wake the parent again.

A message the **parent** sends does not resolve the park. Routing is by author: the parent's sends
are `createdBy: "agent"`, and only a human message counts. A parent that wants to nudge a parked
child can, and the park stands.

**Acceptance.** A child asks "deploy to staging?", the human answers inside the child's thread, and
the parent's next turn contains `{threadId, question, answer}` without the parent having polled.

## 3. Results as contracts

**Problem.** `outputSchema` exists on `t3_thread_launch` and `t3_thread_send`, but nothing requires
it, so a child's result defaults to prose. The parent then reads the transcript with a character
budget and silently loses the middle of a long report.

**Shape.** Three addenda, no new mechanism:

1. A standard result schema (`{status, artifactPath, findings[], blockers[]}`) becomes what a launch
   gets when it names none, so a child that was never asked for structure still returns something a
   program can read. An explicit `outputSchema` is used unchanged.
2. The persisted output travels on the read paths the parent already calls — `task_status` and
   `t3_thread_read` — as `output`, so nobody has to reconstruct it from messages.
3. `t3_thread_wait` already accepts `untilOutput`; that is how a parent waits for a result rather
   than for a turn to end.

**Acceptance.** A parent receives `{status, artifactPath, findings[], blockers[]}` from a child
without parsing any chat text.

## 4. Not built: an ownership lease on a thread

Today nothing stops a turn starting in a thread from two directions at once: the parent's
`t3_thread_send` and the human typing in the thread both become commands, and the orchestrator's
existing per-thread queue decides the order. That is not a correctness bug today because a turn is
started by an event, not by a lease — but it does mean a parent and a human can both believe they
are driving the thread.

The shape a lease would take: `thread_leases {threadId, holder: {kind: "parent" | "human", taskId?},
acquiredAt, expiresAt}`, taken under the thread's existing lock before a turn starts, released when
the turn ends or the lease expires. A send that cannot take the lease while a human holds it is
refused with the holder named, and the reverse. The refusal goes back to the caller as data, not as
a message in the thread.

Not built because it changes who may start a turn, which is a permission question, and the first
three are enough to make a manager and its children coherent without moving that line.
