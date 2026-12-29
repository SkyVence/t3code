import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});

describe("partitionThreadList working shelf", () => {
  const group = { id: "assistant", name: "Assistant" };

  function shelved(
    id: string,
    fields: Partial<EnvironmentThreadShell> = {},
  ): EnvironmentThreadShell {
    const thread: Partial<EnvironmentThreadShell> = {
      id: ThreadId.make(id),
      environmentId: EnvironmentId.make("env-a"),
      projectId: ProjectId.make("project-a"),
      title: id,
      updatedAt: "2026-04-10T00:00:00.000Z",
      archivedAt: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make(id),
      },
      snoozedUntil: null,
      group: null,
      launchedFrom: null,
      ...fields,
    };
    return thread as EnvironmentThreadShell;
  }

  const partition = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
    partitionThreadList({
      threads,
      now: "2026-04-10T12:00:00.000Z",
      workingShelfEnabled: true,
      isWorking: () => true,
      overrideThread: () => null,
    });

  it("keeps a group in place while its members work", () => {
    const { workingThreads, activeThreads } = partition([shelved("grouped", { group })]);
    expect(workingThreads).toEqual([]);
    expect(activeThreads.map((thread) => thread.id)).toEqual(["grouped"]);
  });

  it("still lets a thread an assistant started work in Working, inside a group", () => {
    // A manager's child must not vanish into the group the assistant keeps.
    const { workingThreads } = partition([
      shelved("child", {
        group,
        launchedFrom: { threadId: ThreadId.make("assistant") },
      }),
    ]);
    expect(workingThreads.map((thread) => thread.id)).toEqual(["child"]);
  });
});
