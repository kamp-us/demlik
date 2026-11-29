import { agentHost } from "@demlik/tea/do";
import { retry as withRetry } from "@demlik/tea/resilience";
import { throttledInput } from "@demlik/tea/timing";
import type { tokenRefresh } from "@demlik/tea/resilience";

export const host = agentHost({ name: "a" });
export const hosts = { createAgentHost: agentHost, other: withRetry };
export const input = throttledInput({});
export type T = tokenRefresh.State;
