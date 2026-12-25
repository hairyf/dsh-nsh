import type { RpcMap } from "./rpc";

declare module "./rpc" {
  interface RpcMap {
    "clipboard/viewImage": [{ mediaType: string; data: string }, boolean];
  }
}
export type ViewerBytes = RpcMap["clipboard/viewImage"][0];
