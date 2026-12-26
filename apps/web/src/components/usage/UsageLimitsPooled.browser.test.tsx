import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { collectExternalUsageLinks } from "@t3tools/shared/usageLimitsCopy";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
const checkedAt = "2026-10-25T16:00:00.000Z";
const now = Date.parse("2026-01-01T00:00:00.000Z");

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

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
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

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});
