import type { OrgContext, RpaasAuthSession } from "@geniestudio/shared";

export type EventScope = OrgContext | null | undefined;
export type EventSink = (channel: string, payload: unknown, scope: EventScope) => void;

let broadcastSink: EventSink | null = null;

export const setGlobalEventSink = (sink: EventSink): void => {
  broadcastSink = sink;
};

export const broadcastEvent = (
  channel: string,
  payload: unknown,
  scope?: EventScope,
): void => {
  if (broadcastSink) {
    try {
      broadcastSink(channel, payload, scope);
    } catch (err) {
      console.error("[Broadcaster] Failed to broadcast event:", err);
    }
  }
};

export const authEventScope = (auth: RpaasAuthSession): OrgContext => ({
  tenantId: auth.tenantId,
  projectId: auth.projectId,
});
