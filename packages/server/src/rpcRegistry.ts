import type { Result, RpaasAuthSession } from "@geniestudio/shared";
import { authorizeRpc } from "./auth/rpcAuthorization";
import { AuthError } from "./auth/rpaasAuthService";

export type RpcHandler<TInput = any, TOutput = any> = (
  input: TInput,
  auth: RpaasAuthSession,
) => Promise<Result<TOutput>> | Result<TOutput>;

export class RpcRegistry {
  private handlers = new Map<string, RpcHandler>();

  register<TInput = any, TOutput = any>(
    channel: string,
    handler: RpcHandler<TInput, TOutput>,
  ): void {
    this.handlers.set(channel, handler);
  }

  get(channel: string): RpcHandler | undefined {
    return this.handlers.get(channel);
  }

  has(channel: string): boolean {
    return this.handlers.has(channel);
  }

  getAllChannels(): string[] {
    return Array.from(this.handlers.keys());
  }

  async execute(
    channel: string,
    payload: any,
    auth: RpaasAuthSession,
  ): Promise<Result<any>> {
    const handler = this.handlers.get(channel);
    if (!handler) {
      return {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: `RPC handler for channel '${channel}' is not registered on server`,
        },
      };
    }
    try {
      authorizeRpc(channel, auth);
      return await handler(payload, auth);
    } catch (error) {
      if (error instanceof AuthError) {
        throw error;
      }
      return {
        ok: false,
        error: {
          code: "IPC_ERROR",
          message: error instanceof Error ? error.message : "Internal server error",
        },
      };
    }
  }
}

export const rpcRegistry = new RpcRegistry();