import { isProviderCheckPending } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ExecutionEnvironmentPlatformOs } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  ClaudeSettings,
  CodexSettings,
  GapCodeSettings,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);
const decodeGapCodeSettings = Schema.decodeUnknownOption(GapCodeSettings);
const SAFE_SHELL_BINARY_PATTERN = /^[A-Za-z0-9_./:\\-]+$/;

function quoteProviderBinary(
  binaryPath: string,
  fallback: string,
  platform: ExecutionEnvironmentPlatformOs,
): string {
  if (
    SAFE_SHELL_BINARY_PATTERN.test(binaryPath) &&
    (platform === "windows" || !binaryPath.includes("\\"))
  ) {
    return binaryPath;
  }
  if (platform === "windows") return `& '${binaryPath.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
  if (platform === "darwin" || platform === "linux") {
    if (binaryPath.startsWith("~/") || binaryPath.startsWith("~\\")) {
      return `~/'${binaryPath.slice(2).replaceAll("'", `'"'"'`)}'`;
    }
    return `'${binaryPath.replaceAll("'", `'"'"'`)}'`;
  }
  return fallback;
}

export function getOnboardingProviderState(provider: ServerProvider | undefined) {
  if (provider === undefined) return "checking";
  if (!provider.enabled || provider.status === "disabled") return "disabled";
  if (isProviderCheckPending(provider)) return "checking";
  if (!provider.installed) return "install";
  if (provider.auth.status === "unauthenticated") return "signIn";
  if (provider.status === "ready") return "ready";
  return "attention";
}

/** The terminal sign-in command for Claude Code and Codex; other agents have none. */
export function resolveOnboardingProviderLoginCommand(
  provider: ServerProvider,
  settings: ServerSettings,
  platform: ExecutionEnvironmentPlatformOs,
): string | null {
  const instance = settings.providerInstances[provider.instanceId];

  if (provider.driver === "claudeAgent") {
    const config = decodeClaudeSettings(instance?.config ?? {});
    const binaryPath = Option.isSome(config) ? config.value.binaryPath : "claude";
    return `${quoteProviderBinary(binaryPath, "claude", platform)} auth login`;
  }

  if (provider.driver === "codex") {
    const config = decodeCodexSettings(instance?.config ?? {});
    const binaryPath = Option.isSome(config) ? config.value.binaryPath : "codex";
    return `${quoteProviderBinary(binaryPath, "codex", platform)} login`;
  }

  if (provider.driver === "gapcode") {
    const config = decodeGapCodeSettings(instance?.config ?? {});
    const binaryPath = Option.isSome(config) ? config.value.binaryPath : "gapcode";
    const command = `${quoteProviderBinary(binaryPath, "gapcode", platform)} login`;
    const homePath = Option.isSome(config)
      ? config.value.homePath ||
        (provider.instanceId === "gapcode" ? "" : `~/.gapcode-t3/${provider.instanceId}`)
      : "";
    if (!homePath) return command;
    if (platform === "windows") {
      const value = homePath.replaceAll("'", "''");
      const home =
        homePath.startsWith("~/") || homePath.startsWith("~\\")
          ? `Join-Path $HOME '${value.slice(2)}'`
          : `'${value}'`;
      return `$env:GAPCODE_HOME = ${home}; ${command}`;
    }
    const quoted = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;
    const home = homePath.startsWith("~/")
      ? `"$HOME"/${quoted(homePath.slice(2))}`
      : quoted(homePath);
    return `GAPCODE_HOME=${home} ${command}`;
  }

  return null;
}
