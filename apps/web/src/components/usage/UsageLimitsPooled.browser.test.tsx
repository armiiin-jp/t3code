import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { collectExternalUsageLinks } from "@t3tools/shared/usageLimitsCopy";
import { describe, expect, it } from "vite-plus/test";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(
  instanceId: string,
  displayName: string,
  usedPercent?: number,
  resetsAt?: string,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits:
      usedPercent === undefined
        ? {
            checkedAt,
            windows: [],
            unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
            externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com" },
          }
        : {
            checkedAt,
            windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
          },
  };
}

describe("ChatGPT usage links", () => {
  it("names the managed connections they cover", () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);

    expect(collectExternalUsageLinks(presentations)).toMatchObject([
      {
        accounts: ["ChatGPT Work on Desk", "ChatGPT Personal on Desk"],
        message: "Track usage in ChatGPT.",
        url: "https://chatgpt.com",
      },
    ]);
  });
});

describe("pooled usage refills", () => {
  it("updates the remaining refill as reset windows pass", () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("Work", "Work", 20, "2026-10-25T17:00:00.000Z"),
              managedChatGpt("Personal", "Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(presentations);
    const upcomingRefills = (now: string) => {
      const timestamp = Date.parse(now);
      return collectLimitPools(accounts, timestamp)[0]!
        .windows.find(({ id }) => id === "weekly")!
        .resets.filter(({ at }) => at > timestamp)
        .map(({ restoresPercent }) => restoresPercent);
    };

    expect(upcomingRefills("2026-10-25T17:30:00Z")).toEqual([30]);
    expect(upcomingRefills("2026-10-25T18:00:00Z")).toEqual([]);
  });
});
