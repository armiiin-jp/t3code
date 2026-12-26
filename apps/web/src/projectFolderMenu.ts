import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { fileBasename } from "@t3tools/shared/path";
import { mSource, msg } from "gt-react";

import { toastManager } from "./components/ui/toast";
import type { MessageResolver } from "./i18n/messages";
import { getLocalFileManagerName } from "./lib/utils";
import { remoteOpenResolutionAtom } from "./remoteOpen";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { serverEnvironment } from "./state/server";
import { readEnvironmentScope } from "./state/session";
import { shellEnvironment } from "./state/shell";
import type { Project } from "./types";

export type OpenFolderId = "open-folder" | `open-folder:${number}`;

function localFileManager(environmentId: EnvironmentId) {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (!config?.availableEditors.includes("file-manager")) return null;
  const resolution = appAtomRegistry.get(remoteOpenResolutionAtom(environmentId));
  return resolution.isResolved &&
    resolution.state.mode === "local-exec" &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ? config
    : null;
}

export function projectFolderMenu(
  projects: readonly Project[],
  worktreePath?: string | null,
  resolve: MessageResolver = mSource,
) {
  const targets = new Map<string, EnvironmentId>();
  for (const project of projects) {
    const config = localFileManager(project.environmentId);
    if (!config || isScratchProject(project, config.scratchWorkspaceRoot)) continue;
    const paths = worktreePath
      ? [worktreePath]
      : [project.workspaceRoot, ...(project.trackedFolders ?? []).map((folder) => folder.path)];
    for (const path of paths) {
      if (path.trim()) targets.set(path, project.environmentId);
    }
  }
  const folders = [...targets];
  const names = folders.map(([path]) => fileBasename(path) || path);
  const uniqueNames = new Set(names).size === names.length;
  const items: ContextMenuItem<OpenFolderId>[] = [];
  const app = getLocalFileManagerName(navigator.platform);
  if (folders.length) {
    items.push({
      id: folders.length > 1 ? "open-folder" : "open-folder:0",
      icon: "folder",
      label: resolve(msg`Open in ${{ app }}`),
      ...(folders.length > 1
        ? {
            children: folders.map(([path], index) => ({
              id: `open-folder:${index}` as const,
              label: uniqueNames ? names[index]! : path,
            })),
          }
        : {}),
    });
  }
  function run(action: string | null) {
    if (!action?.startsWith("open-folder:")) return;
    const target = folders[Number(action.slice("open-folder:".length))];
    if (!target) return;
    const [cwd, environmentId] = target;
    if (!localFileManager(environmentId)) return;
    void runAtomCommand(
      appAtomRegistry,
      shellEnvironment.openInEditor,
      {
        environmentId,
        input: { cwd, editor: "file-manager" },
      },
      { reportFailure: false },
    ).then((result) => {
      if (result._tag === "Failure")
        toastManager.add({
          type: "error",
          title: resolve(msg`Could not open in ${{ editor: app }}`),
          description: cwd,
        });
    });
  }
  return { items, run };
}
