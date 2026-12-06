import type { RpaasAuthSession } from "@geniestudio/shared";
import { rpcRegistry } from "./rpcRegistry";

export interface IpcEvent {
  auth: RpaasAuthSession;
}

export const ipcMain = {
  handle(channel: string, handler: (event: IpcEvent, input: any) => any): void {
    rpcRegistry.register(channel, (input: any, auth: RpaasAuthSession) =>
      handler({ auth }, input),
    );
  },
};

