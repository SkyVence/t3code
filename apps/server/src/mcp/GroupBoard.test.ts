import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GroupBoard from "./GroupBoard.ts";

const reader = ThreadId.make("thread:seller");
const writer = ThreadId.make("thread:buyer");
const groupId = "pricing-review";

const layer = GroupBoard.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer), Layer.fresh)),
);

it.layer(layer)("GroupBoard", (it) => {
  it.effect("a sibling reads what another appended, without reading its transcript", () =>
    Effect.gen(function* () {
      const board = yield* GroupBoard.GroupBoard;
      yield* board.append({
        groupId,
        key: "unit-economics",
        text: "Contribution margin is 41% at the current price.",
        author: { kind: "agent", threadId: reader },
      });
      const { entries } = yield* board.read({ groupId, key: "unit-economics" });
      expect(entries.map(({ text }) => text)).toEqual([
        "Contribution margin is 41% at the current price.",
      ]);
      expect(entries[0]?.author).toEqual({ kind: "agent", threadId: reader });
    }),
  );

  it.effect("a correction is another revision of the key, never a replacement", () =>
    Effect.gen(function* () {
      const board = yield* GroupBoard.GroupBoard;
      const first = yield* board.append({
        groupId,
        key: "headcount",
        text: "Two hires this quarter.",
        author: { kind: "agent", threadId: reader },
      });
      const second = yield* board.append({
        groupId,
        key: "headcount",
        text: "Three hires this quarter.",
        author: { kind: "human" },
      });
      expect(second.revision).toEqual(first.revision + 1);
      const latest = yield* board.read({ groupId, key: "headcount" });
      expect(latest.entries.map(({ text }) => text)).toEqual(["Three hires this quarter."]);
      expect(latest.entries[0]?.author).toEqual({ kind: "human" });
      const all = yield* board.read({ groupId, key: "headcount", allRevisions: true });
      expect(all.entries.map(({ text }) => text)).toEqual([
        "Two hires this quarter.",
        "Three hires this quarter.",
      ]);
    }),
  );

  it.effect("a list gives each key once, newest first, and pages backwards", () =>
    Effect.gen(function* () {
      const board = yield* GroupBoard.GroupBoard;
      for (const key of ["a", "b", "c"]) {
        yield* board.append({
          groupId,
          key,
          text: key,
          author: { kind: "agent", threadId: writer },
        });
      }
      yield* board.append({
        groupId,
        key: "a",
        text: "a again",
        author: { kind: "agent", threadId: reader },
      });
      const first = yield* board.list({ groupId, limit: 2 });
      expect(first.entries.map(({ key }) => key)).toEqual(["a", "c"]);
      expect(first.entries[0]?.author).toEqual({ kind: "agent", threadId: reader });
      const cursor = first.nextBeforeRevision;
      expect(cursor).toEqual(first.entries[1]?.revision);
      const second = yield* board.list({
        groupId,
        limit: 2,
        ...(cursor === null ? {} : { beforeRevision: cursor }),
      });
      // The board is the group's, so an earlier test's key is still on it.
      expect(second.entries.map(({ key }) => key)).toEqual(["b", "headcount"]);
    }),
  );
});
