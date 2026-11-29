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
type Channel = {
  readonly child?: Partial<ServerProcess>;
  requestBytesSync?: (method: string, payload: string | Uint8Array) => Buffer;
};

// The pinned build keeps the channel to the server on private fields, so a pin that moves them
// throws here.
function channelOf(api: API): Channel {
  const { client } = api as unknown as { readonly client?: { readonly channel?: Channel } };
  const channel = client?.channel;
  if (channel === undefined) {
    throw new Error("code-graph: the pinned tsgo API no longer exposes its server channel");
  }
  return channel;
}

// The tsgo server writes to the stderr it inherits from this process. `API.close` closes its stdin
// and sends SIGTERM, and a server that sees the signal first can print `context canceled` on its
// way out. SIGKILL first: a killed process prints nothing.
export function killServer(api: API): void {
  const { child } = channelOf(api);
  if (typeof child?.kill !== "function") {
    throw new Error("code-graph: the pinned tsgo API no longer exposes its server process");
  }
  child.kill("SIGKILL");
}

// A request is a frame out and a frame back on one pipe, read in step. A request that stops
// anywhere between the two (a stack that runs out inside the channel's own read, a callback that
// throws, the server dying) leaves bytes on the pipe, and every later request reads them as its own
// answer: "Expected fixed 3-element array (0x93), received: 0x67". Only the server's own error
// reply is a whole frame that leaves the pipe in step.
export class SessionLost extends Error {
  override readonly name = "SessionLost";
}

const PROBE = "code-graph";

// A request that threw is judged by the next one, which sends an echo first: it comes back whole
// only when the pipe is in step. Judging in the catch would run on the stack that just ran out. Out
// of step, the session is lost, and that request and every later one throw the first failure
// instead of an unrelated framing error. Returns the lost session's error, once there is one.
export function guardSession(api: API): () => SessionLost | undefined {
  const channel = channelOf(api);
  const request = channel.requestBytesSync?.bind(channel);
  if (request === undefined) {
    throw new Error("code-graph: the pinned tsgo API no longer exposes its request channel");
  }
  const inStep = (): boolean => {
    try {
      return request("echo", PROBE).toString("utf8") === PROBE;
    } catch {
      return false;
    }
  };
  let failed: { readonly error: unknown } | undefined;
  let lost: SessionLost | undefined;
  const settle = (): SessionLost | undefined => {
    if (failed !== undefined && lost === undefined && !inStep()) {
      const { error } = failed;
      const reason = error instanceof Error ? error.message : String(error);
      lost = new SessionLost(`the tsgo session lost step with its server: ${reason}`, {
        cause: error,
      });
    }
    failed = undefined;
    return lost;
  };
  channel.requestBytesSync = (method, payload) => {
    if (settle() !== undefined) {
      // Releasing a snapshot of a server that is gone has nothing to release; it must not stop
      // `API.close` before it has dropped its own handles.
      if (method === "release") return Buffer.alloc(0);
      throw lost;
    }
    try {
      return request(method, payload);
    } catch (error) {
      failed = { error };
      throw error;
    }
  };
  return settle;
}
