import path from "node:path";
import type { API, Project, Snapshot, TypeProgramInput } from "./tsgo.js";

export function virtualConfigPath(tsConfigPath: string, ordinal: number): string {
  return path.join(
    path.dirname(tsConfigPath),
    `.code-graph-${process.pid}-${ordinal}.tsconfig.json`,
  );
}

type OpenedProject = { readonly project: Project; readonly snapshot: Snapshot };

export function openProject(
  api: API,
  input: TypeProgramInput,
  configPath: string,
  virtualFiles: Map<string, string>,
): OpenedProject {
  const own = input.includeConfigFiles ? api.parseConfigFile(input.tsConfigPath).fileNames : [];
  const files = [...new Set([...own, ...input.rootFiles])].sort();
  const body = JSON.stringify({ extends: input.tsConfigPath, files, include: [] });
  virtualFiles.set(configPath, body);
  const snapshot = api.updateSnapshot({ openProjects: [configPath] });
  const project = snapshot.getProject(configPath);
  if (project === undefined) {
    snapshot.dispose();
    throw new Error(`code-graph: tsgo opened no project for ${configPath}`);
  }
  return { project, snapshot };
}

type ServerProcess = { readonly kill: (signal: "SIGKILL") => boolean };

// The tsgo server writes to the stderr it inherits from this process. `API.close` closes its stdin
// and sends SIGTERM, and a server that sees the signal first can print `context canceled` on its
// way out. SIGKILL first: a killed process prints nothing. The pinned build keeps the child on
// private fields, so a pin that moves them throws here instead of bringing the stray line back.
export function killServer(api: API): void {
  const { client } = api as unknown as {
    readonly client?: { readonly channel?: { readonly child?: Partial<ServerProcess> } };
  };
  const child = client?.channel?.child;
  if (typeof child?.kill !== "function") {
    throw new Error("code-graph: the pinned tsgo API no longer exposes its server process");
  }
  child.kill("SIGKILL");
}
