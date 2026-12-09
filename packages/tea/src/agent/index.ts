/**
 * @packageDocumentation
 * @demlik/tea/agent — a durable, crash-recoverable AI agent that drives the loop
 * `llm → tools → fold → llm` until the model stops asking for tools.
 *
 * `defineAgent({ model, tools, instructions })` is the one builder. Its Model
 * is plain data, every transition is pure, and a cold wake re-issues the one
 * operation that was in flight. `agent.run(input)` drives a run to its end;
 * `agent.machine(input)` hands back the wired machine for a host that drives
 * it itself, such as `createAgentHost` in `@demlik/tea/do`.
 *
 *   const agent = defineAgent({
 *     model: async (messages) => client.chat(messages),
 *     tools: [search],
 *     instructions: "Answer from the search results.",
 *     maxTurns: 20,
 *   });
 *   const finished = await agent.run("What changed in 0.41?");
 */

export type {
  LlmCall,
  LlmErr,
  LlmFailMsg,
  LlmOk,
  LlmRunCmd,
  LlmSucceedMsg,
  Schema,
} from "../internal/llm-call";
export * from "./agent-tool";
export * from "./compaction";
export * from "./content";
export * from "./define-agent";
export * from "./machine";
export type { PlainModel } from "./model";
export type {
  EndedRun,
  RunFailure,
} from "./run";
export * from "./tool";
export * from "./transcript";
export * from "./types";
