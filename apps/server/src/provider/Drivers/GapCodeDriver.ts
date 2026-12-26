/** GapCodeDriver reuses the Codex app-server protocol exposed by GapCode's CLI. */
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { ProviderSetupError } from "@t3tools/contracts/providerSetup";
import { CodexSettings, GapCodeSettings } from "@t3tools/contracts/settings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { makeCodexTextGeneration } from "../../textGeneration/CodexTextGeneration.ts";
import * as ServerConfig from "../../config.ts";
import { ProviderDriverError } from "../Errors.ts";
import { applyCodexModelCatalog } from "../codexModelCatalog.ts";
import { createCodexAdapter } from "../../orchestration-v2/Adapters/CodexAdapter.ts";
import type { CodexAdapterDriverEnv } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as ResetCreditCoordinator from "../resetCreditCoordinator.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import * as ModelCatalog from "@t3tools/provider-core/server/ModelCatalog";
import {
  checkCodexProviderStatus,
  makePendingCodexProvider,
  probeCodexSkillsForCwd,
  withCodexAppServerClient,
} from "../CodexProvider.ts";
import {
  enrichProviderSnapshotWithVersionAdvisory,
  makeCachedProviderMaintenanceResolution,
  makeManualOnlyProviderMaintenanceCapabilities,
  makeProviderMaintenanceCapabilities,
  normalizeCommandPath,
  resolveProviderMaintenanceCapabilitiesEffect,
  type ProviderMaintenanceResolutionContext,
} from "@t3tools/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { gapCodeUsageReader } from "./codexUsage.ts";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";

const decodeGapCodeSettings = Schema.decodeSync(GapCodeSettings);
const DRIVER_KIND = ProviderDriverKind.make("gapcode");

function isGapCodeNativeCommandPath(commandPath: string): boolean {
  const normalized = normalizeCommandPath(commandPath);
  return ["/.gapcode/bin/gapcode", "/.gapcode/bin/gapcode.cmd", "/.gapcode/bin/gapcode.exe"].some(
    (suffix) => normalized.endsWith(suffix),
  );
}

const GAPCODE_LATEST_VERSION_URL = "https://gapgpt.app/api/v1/cli/latest-version";

const GapCodeLatestVersionResponse = Schema.Struct({
  version: Schema.optional(Schema.String),
  tag_name: Schema.optional(Schema.String),
});

function parseGapCodeVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^(?:rust-)?v/, "");
  return /^\d+\.\d+\.\d+/.test(cleaned) ? cleaned : null;
}

function makeGapCodeLatestVersionLookup(client: HttpClient.HttpClient) {
  const request = HttpClientRequest.get(GAPCODE_LATEST_VERSION_URL).pipe(
    HttpClientRequest.setHeader("accept", "application/json"),
  );
  return client.execute(request).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(GapCodeLatestVersionResponse)),
    Effect.timeoutOption(Duration.millis(4_000)),
    Effect.map((payload) =>
      Option.isSome(payload)
        ? parseGapCodeVersion(payload.value.version ?? payload.value.tag_name)
        : null,
    ),
    Effect.orElseSucceed(() => null),
  );
}

function makeGapCodeMaintenanceResolver(client: HttpClient.HttpClient) {
  const lookupLatestVersion = makeGapCodeLatestVersionLookup(client);
  return {
    resolve: (context: ProviderMaintenanceResolutionContext | null) => {
      const manual = makeManualOnlyProviderMaintenanceCapabilities({
        provider: DRIVER_KIND,
        packageName: null,
        lookupLatestVersion,
      });
      if (
        !context ||
        ![context.resolvedCommandPath, context.realCommandPath].some(isGapCodeNativeCommandPath)
      ) {
        return Effect.succeed(manual);
      }
      return Effect.succeed({
        ...makeProviderMaintenanceCapabilities({
          provider: DRIVER_KIND,
          packageName: null,
          updateExecutable: context.resolvedCommandPath,
          updateArgs: ["update"],
          updateLockKey: "gapcode-native",
          platform: context.platform,
          env: context.env,
          latestVersion: null,
          lookupLatestVersion,
        }),
        latestVersionCacheKey: GAPCODE_LATEST_VERSION_URL,
      });
    },
  };
}

const PROVIDER_OPTIONS = {
  displayName: "GapCode",
  loginCommand: "gapcode login",
  authLabel: "GapGPT",
  includeUsageLimits: true,
  includeApiKeyUsageLimits: true,
  includeUsageAccountFingerprint: true,
  preferCodexDefaultModel: false,
  feedbackDescription: "Send this thread and GapCode logs to GapCode",
} as const;

function withGapCodeAuthenticationSetup(draft: ServerProviderDraft): ServerProviderDraft {
  return {
    ...draft,
    setup: {
      canAuthenticate: true,
      canInstall: draft.setup?.canInstall ?? false,
      ...(draft.setup?.documentationUrl ? { documentationUrl: draft.setup.documentationUrl } : {}),
    },
  };
}

function toCodexSettings(config: GapCodeSettings): CodexSettings {
  return {
    enabled: config.enabled,
    binaryPath: config.binaryPath,
    homePath: "",
    shadowHomePath: "",
    launchArgs: config.launchArgs,
    customModels: config.customModels,
  };
}

export type GapCodeDriverEnv =
  | CodexAdapterDriverEnv
  | SecureRandom.SecureRandom
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | ProviderLatestVersions.ProviderLatestVersions
  | ModelCatalog.ModelCatalog
  | Path.Path
  | ResetCreditCoordinator.ResetCreditCoordinator
  | Scope.Scope
  | ServerConfig.ServerConfig;

export const GapCodeDriver: ProviderDriver<GapCodeSettings, GapCodeDriverEnv, Path.Path> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "GapCode",
    supportsMultipleInstances: true,
  },
  configSchema: GapCodeSettings,
  defaultConfig: (): GapCodeSettings => decodeGapCodeSettings({}),
  usage: gapCodeUsageReader,
  create: Effect.fn("GapCodeDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fileSystem = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const httpClient = yield* HttpClient.HttpClient;
    const resetCreditCoordinator = yield* ResetCreditCoordinator.ResetCreditCoordinator;
    const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
    const modelCatalog = yield* ModelCatalog.ModelCatalog;
    const providerScope = yield* Scope.Scope;
    const currentCatalog = modelCatalog.current(DRIVER_KIND);
    const processEnv = yield* mergeProviderInstanceEnvironment(environment);
    const providerEnv = { ...processEnv };
    delete providerEnv.CODEX_HOME;
    delete providerEnv.T3CODE_CODEX_LAUNCH_ARGS;
    const home = yield* HostProcess.HomeDirectory;
    const configuredBinary = expandHomePath(config.binaryPath, home);
    const resolvedBinary =
      (yield* resolveCommandPath(configuredBinary, { env: providerEnv })) ?? configuredBinary;
    let launchBinary = resolvedBinary;
    if (isGapCodeNativeCommandPath(resolvedBinary) || /\.cmd$/i.test(resolvedBinary)) {
      const launcher = yield* fileSystem.readFileString(resolvedBinary).pipe(Effect.option);
      const bundledExecutable = Option.isSome(launcher)
        ? /packages[\\/]standalone[\\/]releases[\\/][^\s"']+[\\/]bin[\\/](?:codex\.exe|codex)/i.exec(
            launcher.value,
          )?.[0]
        : undefined;
      if (bundledExecutable) {
        const candidate = pathService.resolve(
          pathService.dirname(resolvedBinary),
          "..",
          bundledExecutable,
        );
        const stat = yield* fileSystem.stat(candidate).pipe(Effect.option);
        if (Option.isSome(stat) && stat.value.type === "File") launchBinary = candidate;
      }
    }
    const configuredHome = config.homePath.trim()
      ? expandHomePath(config.homePath, home)
      : instanceId === "gapcode"
        ? providerEnv.GAPCODE_HOME?.trim() || pathService.join(home, ".gapcode")
        : pathService.join(home, ".gapcode-t3", String(instanceId));
    const homePath = pathService.resolve(configuredHome);
    if (homePath) {
      if (
        launchBinary === resolvedBinary &&
        (isGapCodeNativeCommandPath(resolvedBinary) || /\.cmd$/i.test(resolvedBinary))
      ) {
        return yield* new ProviderDriverError({
          driver: DRIVER_KIND,
          instanceId,
          detail:
            "Could not find GapCode's executable behind its launcher, so this account cannot be isolated safely.",
        });
      }
      yield* fileSystem.makeDirectory(homePath, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER_KIND,
              instanceId,
              detail: `Failed to create GapCode home '${homePath}'.`,
              cause,
            }),
        ),
      );
      for (const name of Object.keys(providerEnv)) {
        if (name.toUpperCase() === "GAPCODE_HOME") delete providerEnv[name];
      }
      providerEnv.GAPCODE_HOME = homePath;
    }
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = {
      ...toCodexSettings({ ...config, enabled }),
      binaryPath: launchBinary,
    } satisfies CodexSettings;
    const gapCodeMaintenanceResolver = makeGapCodeMaintenanceResolver(httpClient);
    const resolveMaintenance = yield* makeCachedProviderMaintenanceResolution(
      resolveProviderMaintenanceCapabilitiesEffect(gapCodeMaintenanceResolver, {
        binaryPath: configuredBinary,
        env: providerEnv,
      }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, pathService),
      ),
    );
    const checkProvider = modelCatalog.refreshInBackground.pipe(
      Effect.andThen(
        Effect.zipWith(
          checkCodexProviderStatus(
            effectiveConfig,
            undefined,
            providerEnv,
            undefined,
            PROVIDER_OPTIONS,
          ).pipe(Effect.provideService(Scope.Scope, providerScope)),
          currentCatalog,
          (draft, catalog) =>
            stampIdentity(
              withGapCodeAuthenticationSetup(
                applyCodexModelCatalog(
                  homePath && draft.auth.status === "unauthenticated"
                    ? {
                        ...draft,
                        message: `Sign in with the configured GapCode executable and GAPCODE_HOME set to '${homePath}'.`,
                      }
                    : draft,
                  catalog,
                ),
              ),
            ),
          { concurrent: true },
        ),
      ),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, pathService),
    );
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CodexSettings>>({
      resolveMaintenance,
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        Effect.zipWith(
          makePendingCodexProvider(settings.provider, PROVIDER_OPTIONS),
          currentCatalog,
          (draft, catalog) =>
            stampIdentity(withGapCodeAuthenticationSetup(applyCodexModelCatalog(draft, catalog))),
        ),
      checkProvider,
      enrichSnapshot: ({ settings, snapshot, publishSnapshot }) =>
        resolveMaintenance().pipe(
          Effect.flatMap((maintenanceCapabilities) =>
            enrichProviderSnapshotWithVersionAdvisory(snapshot, maintenanceCapabilities, {
              enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
            }),
          ),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
          Effect.flatMap((enrichedSnapshot) => publishSnapshot(enrichedSnapshot)),
        ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: `Failed to build GapCode snapshot: ${cause.message ?? String(cause)}`,
            cause,
          }),
      ),
    );
    const auth = yield* ProviderAuthFlow.make({
      instanceId,
      credentialBinding: { owner: "provider", key: `gapcode:${homePath}` },
      methods: Effect.succeed([
        { id: "gapgpt", name: "Sign in with GapGPT", description: null, type: "agent" as const },
      ]),
      authenticate: (_method, context) =>
        Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* withCodexAppServerClient({
              binaryPath: effectiveConfig.binaryPath,
              launchArgs: effectiveConfig.launchArgs,
              cwd: process.cwd(),
              environment: providerEnv,
            });
            const completed = yield* Deferred.make<{
              readonly loginId?: string | null;
              readonly success: boolean;
            }>();
            yield* client.handleServerNotification("account/login/completed", (payload) =>
              Deferred.succeed(completed, payload).pipe(Effect.asVoid),
            );
            const login = yield* client.request("account/login/start", { type: "chatgpt" });
            if (login.type !== "chatgpt") {
              return yield* new ProviderSetupError({
                instanceId,
                operation: "start",
                detail: "GapCode returned an unsupported sign-in response.",
              });
            }
            yield* context.setInteraction({
              type: "browser",
              id: login.loginId,
              url: login.authUrl,
              requiresConsent: false,
            });
            const notification = yield* Deferred.await(completed);
            if (notification.loginId !== login.loginId || !notification.success) {
              return yield* new ProviderSetupError({
                instanceId,
                operation: "start",
                detail: "GapCode sign-in did not complete.",
              });
            }
            yield* context.verifying;
            yield* snapshot.refresh.pipe(Effect.ignoreCause({ log: true }));
          }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.mapError(
              (cause) =>
                new ProviderSetupError({
                  instanceId,
                  operation: "start",
                  detail: "GapCode sign-in failed. Try again.",
                  cause,
                }),
            ),
          ),
        ),
      logout: Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* withCodexAppServerClient({
            binaryPath: effectiveConfig.binaryPath,
            launchArgs: effectiveConfig.launchArgs,
            cwd: process.cwd(),
            environment: providerEnv,
          });
          yield* client.request("account/logout", undefined);
          yield* snapshot.refresh.pipe(Effect.ignoreCause({ log: true }));
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError(
            (cause) =>
              new ProviderSetupError({
                instanceId,
                operation: "logout",
                detail: "GapCode sign-out failed.",
                cause,
              }),
          ),
        ),
      ),
    });
    // GapGPT proxy notifications report pooled limits, so refresh the user's plan quota after turns.
    const refreshUsageLimitsQueue = yield* Queue.sliding<void>(1);
    yield* Stream.fromQueue(refreshUsageLimitsQueue).pipe(
      Stream.debounce(Duration.seconds(3)),
      Stream.runForEach(() => snapshot.refresh.pipe(Effect.ignoreCause({ log: true }))),
      Effect.forkScoped,
    );
    const orchestrationAdapter = yield* createCodexAdapter(
      {
        instanceId,
        displayName,
        accentColor,
        environment: [
          ...environment.filter(
            (v) =>
              v.name !== "CODEX_HOME" &&
              v.name !== "T3CODE_CODEX_LAUNCH_ARGS" &&
              (!homePath || v.name.toUpperCase() !== "GAPCODE_HOME"),
          ),
          ...(homePath ? [{ name: "GAPCODE_HOME", value: homePath, sensitive: false }] : []),
        ],
        enabled,
        config: { ...effectiveConfig, homePath, shadowHomePath: "" },
      },
      {
        driver: DRIVER_KIND,
        onUsageLimits: () => Queue.offer(refreshUsageLimitsQueue, undefined).pipe(Effect.asVoid),
        models: currentCatalog.pipe(
          Effect.map(
            (catalog) =>
              catalog?.models.map((model) => ModelCatalog.catalogServerModel(catalog, model)) ?? [],
          ),
        ),
      },
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: "Failed to build GapCode orchestration adapter.",
            cause,
          }),
      ),
    );
    const textGeneration = yield* makeCodexTextGeneration(
      effectiveConfig,
      providerEnv,
      snapshot.getSnapshot,
    );
    const accountKey = `gapcode:${normalizeCommandPath(homePath || providerEnv.GAPCODE_HOME || effectiveConfig.binaryPath || "gapcode")}`;
    const consumeResetCredit: NonNullable<ProviderInstance["consumeResetCredit"]> = () =>
      resetCreditCoordinator
        .redeem(accountKey, (idempotencyKey) =>
          Effect.gen(function* () {
            const { client } = yield* withCodexAppServerClient({
              binaryPath: effectiveConfig.binaryPath,
              launchArgs: effectiveConfig.launchArgs,
              cwd: process.cwd(),
              environment: providerEnv,
            });
            const response = yield* client.request("account/rateLimitResetCredit/consume", {
              idempotencyKey,
            });
            return response.outcome;
          }).pipe(Effect.scoped, Effect.timeout("20 seconds")),
        )
        .pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: DRIVER_KIND,
                instanceId,
                detail: "GapCode could not redeem the reset credit.",
                cause,
              }),
          ),
          Effect.tap((outcome) =>
            Effect.gen(function* () {
              const before = (yield* snapshot.getSnapshot).usageLimits?.checkedAt;
              const refreshed = yield* snapshot.refresh;
              const after = refreshed.usageLimits?.checkedAt;
              if (
                outcome === "reset" &&
                (after === undefined ||
                  after === before ||
                  refreshed.usageLimits?.unavailable?.reason === "probeFailed")
              ) {
                return yield* new ProviderDriverError({
                  driver: DRIVER_KIND,
                  instanceId,
                  detail:
                    "The reset was applied, but GapCode could not confirm the new limits. Refresh to check.",
                });
              }
            }),
          ),
        );

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      snapshotForCwd: (cwd) =>
        !effectiveConfig.enabled
          ? snapshot.getSnapshot
          : Effect.all([
              snapshot.getSnapshot,
              probeCodexSkillsForCwd({
                binaryPath: effectiveConfig.binaryPath,
                launchArgs: effectiveConfig.launchArgs,
                cwd,
                environment: providerEnv,
              }).pipe(
                Effect.scoped,
                Effect.timeout("20 seconds"),
                Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              ),
            ]).pipe(
              Effect.map(([provider, skills]) => ({ ...provider, skills })),
              Effect.mapError(
                (cause) =>
                  new ProviderDriverError({
                    driver: DRIVER_KIND,
                    instanceId,
                    detail: `Failed to probe GapCode skills for '${cwd}'`,
                    cause,
                  }),
              ),
            ),
      consumeResetCredit,
      orchestrationAdapter,
      textGeneration,
      auth,
    } satisfies ProviderInstance;
  }),
};
