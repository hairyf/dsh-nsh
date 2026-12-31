export type AccountText = string | Record<string, string>;

export interface AccountButton {
  label: AccountText;
  command: { kind: "start"; operation: string } | { kind: "cancel" } | { kind: "open" };
  variant?: "primary" | "ghost";
  confirm?: { title: AccountText; body: AccountText; label: AccountText };
}

export interface ConnectorAccount {
  key: string;
  packageName?: string;
  copy: {
    title: AccountText;
    hint: AccountText;
    activation?: { title: AccountText; body: AccountText; connect: AccountText };
  };
  display: {
    phase: "checking" | "connecting" | "connected" | "disconnected" | "unavailable";
    status: AccountText;
    badge?: AccountText;
    buttons: AccountButton[];
    connect?: { kind: "start"; operation: string };
    detail?: AccountText;
    notes: { text: AccountText; button?: AccountButton }[];
    failure?: { text: AccountText; details?: string[] };
  };
  operation?: { id: string; authorizationUrl?: string };
  result?: { id: string; notice?: AccountText };
}

declare module "../../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "connectorAccounts/watch": [{ subscription: string }, { accounts: ConnectorAccount[] }];
    "connectorAccounts/close": [{ subscription: string }, null];
    "connectorAccounts/start": [{ key: string; operation: string }, string];
    "connectorAccounts/cancel": [{ key: string; id: string }, null];
  }
}
