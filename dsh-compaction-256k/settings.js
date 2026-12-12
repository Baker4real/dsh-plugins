import z from "@deepseek-ai/schemastery";
import { hash } from "node:crypto";

const limitK = () => z.number().min(1).max(Math.floor(Number.MAX_SAFE_INTEGER / 1024)).step(1);

// The shared settings document needs a stable key, not a list of raw session IDs.
function sessionKey(id) {
  return hash("sha256", id);
}

export const Config = z.object({
  thresholdK: limitK().volatile(),
  sessionThresholds: z.dict(limitK().required(), z.string().pattern(/^[a-f0-9]{64}$/)).default({}).volatile(),
});

export function apply(ctx, config) {
  ctx.provide("compactionThreshold", {
    sessionKey,
    tokens(sessionId) {
      const local = sessionId ? config.sessionThresholds.get()?.[sessionKey(sessionId)] : undefined;
      const k = local ?? config.thresholdK.get();
      return k == null ? undefined : k * 1024;
    },
  });
}
