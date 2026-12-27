import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as Orchestrator from "./Orchestrator.ts";
import { answerParkedThread, type DispatchedCommand } from "./ParkedThreadAnswer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ThreadParks from "./ThreadParks.ts";

const child = ThreadId.make("thread:child");
const parent = ThreadId.make("thread:manager");

const layer = ThreadParks.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer), Layer.fresh)),
);

const humanSays = (text: string): DispatchedCommand => ({
  type: "message.dispatch",
  threadId: child,
  createdBy: "user",
  text,
});

it.layer(layer)("ThreadParks", (it) => {
  it.effect("a thread parks on a question and reads back what it waits on", () =>
    Effect.gen(function* () {
      const parks = yield* ThreadParks.ThreadParks;
      yield* parks.park({
        threadId: child,
        parentThreadId: parent,
        question: "Deploy to staging?",
        choices: ["Deploy", "Wait"],
      });
      const park = yield* parks.find(child);
      expect(park?.question).toEqual("Deploy to staging?");
      expect(park?.choices).toEqual(["Deploy", "Wait"]);
      expect(park?.answer).toBeNull();
    }),
  );

  it.effect("only the first answer resolves the park", () =>
    Effect.gen(function* () {
      const parks = yield* ThreadParks.ThreadParks;
      const first = yield* parks.resolve({ threadId: child, answer: "Yes, staging" });
      expect(first?.park.answer).toEqual("Yes, staging");
      expect(first?.parentThreadId).toEqual(parent);
      const second = yield* parks.resolve({ threadId: child, answer: "And production" });
      expect(second).toBeNull();
    }),
  );

  it.effect("parking again replaces what the thread waits on", () =>
    Effect.gen(function* () {
      const parks = yield* ThreadParks.ThreadParks;
      yield* parks.park({
        threadId: child,
        parentThreadId: parent,
        question: "Ship the migration too?",
        choices: [],
      });
      const park = yield* parks.find(child);
      expect(park?.question).toEqual("Ship the migration too?");
      expect(park?.choices).toBeUndefined();
      expect(park?.answeredAt).toBeNull();
      yield* parks.unpark(child);
      expect(yield* parks.find(child)).toBeNull();
    }),
  );
});

it.layer(layer)("answerParkedThread", (it) => {
  const wakes = Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<OrchestrationV2Command>>([]);
    const orchestrator = {
      dispatch: (command: OrchestrationV2Command) =>
        Ref.update(dispatched, (all) => [...all, command]).pipe(Effect.as({ sequence: 1 })),
    } as unknown as Orchestrator.OrchestratorV2["Service"];
    return { orchestrator, dispatched };
  });

  it.effect("a human's answer wakes the parent once, with the answer as data", () =>
    Effect.gen(function* () {
      const { orchestrator, dispatched } = yield* wakes;
      const parks = yield* ThreadParks.ThreadParks;
      yield* parks.park({
        threadId: child,
        parentThreadId: parent,
        question: "Deploy to staging?",
      });

      yield* answerParkedThread(orchestrator, humanSays("Yes, staging"));
      yield* answerParkedThread(orchestrator, humanSays("And production too"));

      const sent = yield* Ref.get(dispatched);
      expect(sent).toHaveLength(1);
      const [wake] = sent;
      expect(wake?.type).toEqual("message.dispatch");
      expect(wake?.type === "message.dispatch" && wake.threadId).toEqual(parent);
      expect(String(wake?.type === "message.dispatch" && wake.text)).toContain(
        JSON.stringify({
          threadId: child,
          question: "Deploy to staging?",
          answer: "Yes, staging",
        }),
      );
    }),
  );

  it.effect("a message the parent sends does not answer the park", () =>
    Effect.gen(function* () {
      const { orchestrator, dispatched } = yield* wakes;
      const parks = yield* ThreadParks.ThreadParks;
      yield* parks.park({
        threadId: child,
        parentThreadId: parent,
        question: "Deploy to staging?",
      });

      yield* answerParkedThread(orchestrator, {
        type: "message.dispatch",
        threadId: child,
        createdBy: "agent",
        text: "Go ahead and deploy",
      });

      expect(yield* Ref.get(dispatched)).toHaveLength(0);
      expect((yield* parks.find(child))?.answeredAt).toBeNull();
    }),
  );
});
