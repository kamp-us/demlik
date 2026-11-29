import { createAgentHost } from "@demlik/tea/do";
import { retryToSuccess as withRetry } from "@demlik/tea/resilience";
import { createThrottledInput } from "@demlik/tea/timing";
import type { TokenState } from "@demlik/tea/resilience";

export const host = createAgentHost({ name: "a" });
export const hosts = { createAgentHost, other: withRetry };
export const input = createThrottledInput({});
export type T = TokenState;
