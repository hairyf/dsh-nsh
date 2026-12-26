// Only the local DSH Host sees credentials and owns the browser callback.
export type SignInPhase = "initializing" | "waiting-browser" | "exchanging" | "committing" |
  "succeeded" | "cancelled" | "expired" | "failed";

export interface SignInAttempt {
  id: string;
  phase: SignInPhase;
  authorizeUrl?: string;
  expiresAt?: number;
  errorCode?: "no-response" | "network" | "protocol" | "expired" | "storage";
}

export interface AccountView {
  status: "credential-stored" | "signed-out";
  attempt: SignInAttempt | null;
}

export type ProfileResult = { status: "ready"; value: { name: string | null; contact: string | null; avatarUrl?: string | null } }
  | { status: "failed" } | null;

export type AccountMetadata = { locale: string; timezoneOffsetSeconds: number };
export interface AccountSnapshot {
  subscription: string;
  revision: number;
  credentialsRevision: number;
  state: AccountView | null;
  profile: ProfileResult;
  problem: "disconnected" | "unsupported" | null;
}

export type Wallet = { currency: "CNY" | "USD"; balance: string };
export type BalanceResult = { status: "ready"; value: Wallet[]; bonusWallets: Wallet[] } | { status: "failed" } | null;
export interface AccountRpc {
  "account/getBalance": [AccountMetadata, BalanceResult];
  "account/watch": [AccountMetadata & { subscription?: string; refresh?: boolean }, AccountSnapshot];
  "account/unwatch": [{ subscription: string }, { ok: true }];
  "account/getState": [Record<string, never>, AccountView];
  "account/startSignIn": [AccountMetadata, AccountView];
  "account/cancelSignIn": [{ attemptId: string }, AccountView];
  "account/hasRunningAccountTasks": [Record<string, never>, boolean];
  "account/signOut": [AccountMetadata, AccountView];
  "account/getProfile": [AccountMetadata, ProfileResult];
  "account/initializeDefaultModel": [Record<string, never>, { ok: true }];
}
