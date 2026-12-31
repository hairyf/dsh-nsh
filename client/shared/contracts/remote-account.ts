/** The Remote server's device directory is separate from SSH and local pairing. */
export interface RemoteAccountHost {
  deviceId: string;
  name: string;
  platform: string;
  online: boolean | null;
  membershipId: string;
  clientVersion: string | null;
  harnessVersion: string | null;
  lastSeenAt: number | null;
}

export interface RemoteAccountSnapshot {
  serverUrl: string;
  signedIn: boolean;
  hosting?: boolean;
  online?: boolean;
  hostError?: string | null;
  account: string | null;
  deviceId: string | null;
  provider: string | null;
  hosts: RemoteAccountHost[];
  providers: { id: string; displayName: string }[];
  busy: "providers" | "login" | "verify" | "oauth" | "refresh" | "remove" | "logout" | null;
  needs2fa: boolean;
  waitingForBrowser: boolean;
  error: string | null;
}

type Empty = Record<string, never>;
type Server = { serverUrl: string };

export interface RemoteAccountRpc {
  "remote/accountStatus": [Empty, RemoteAccountSnapshot];
  "remote/accountSetServer": [Server, RemoteAccountSnapshot];
  "remote/accountProviders": [Server, RemoteAccountSnapshot];
  "remote/accountLogin": [
    Server & { email: string; password: string; host?: boolean },
    RemoteAccountSnapshot,
  ];
  "remote/accountVerify": [{ code: string }, RemoteAccountSnapshot];
  "remote/accountOAuth": [Server & { providerId: string; host?: boolean }, RemoteAccountSnapshot];
  "remote/accountOpen": [Empty, { loginUrl: string }];
  "remote/accountCancel": [Empty, RemoteAccountSnapshot];
  "remote/accountRefresh": [Empty, RemoteAccountSnapshot];
  "remote/accountRemoveHost": [
    Pick<RemoteAccountHost, "deviceId" | "membershipId">,
    RemoteAccountSnapshot,
  ];
  "remote/accountLogout": [Empty, RemoteAccountSnapshot];
}
