import { cleanup, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { colors, inputLook, Segmented } from "../../../components/gallery-ui";
import type { RemoteHost } from "../../../shared/domain-types";
import { invalidPassword, preferredAuth, type AuthMethod } from "./rpc";

// A delayed preference must not override a newer host or a manual choice.
export function createSshAuth(initial?: RemoteHost) {
  const method = signal<AuthMethod | undefined>("key");
  const password = signal("");
  let revision = 0;
  function change(value?: AuthMethod) {
    revision++;
    password.set("");
    method.set(value);
  }
  function restore(host: RemoteHost, known?: AuthMethod) {
    change(known);
    if (known) return;
    const mark = revision;
    void preferredAuth(host).then((value) => {
      if (mark === revision) method.set(value);
    });
  }
  if (initial) restore(initial);
  cleanup(() => {
    revision++;
    password.set("");
  });
  const secret = () => (method() === "password" ? password() : undefined);
  const ready = () =>
    method() === "key" || (method() === "password" && !!password() && !invalidPassword(password()));
  return { method, password, change, restore, ready, secret };
}

export function SshAuthFields(p: {
  t: (zh: string, en: string) => string;
  auth: ReturnType<typeof createSshAuth>;
  busy?: boolean;
  autoFocus?: boolean;
  passwordOnly?: boolean;
  clearError?: () => void;
  submit?: () => void;
}) {
  const { t, auth } = p;
  return (
    <>
      <If when={!p.passwordOnly}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ fontSize: 13, color: colors.text }}>
            {t("登录方式", "Authentication")}
          </Text>
          <View style={{ flex: 1 }}>
            <Segmented
              fill
              options={[
                { value: "key", label: t("SSH 密钥", "SSH key") },
                { value: "password", label: t("密码", "Password") },
              ]}
              value={auth.method() ?? "key"}
              onChange={(value: AuthMethod) => {
                if (p.busy) return;
                auth.change(value);
                p.clearError?.();
              }}
            />
          </View>
        </View>
      </If>
      <If when={!!p.submit && auth.method() === "password"}>
        <Input
          {...inputLook()}
          testID="ssh-password"
          autoFocus={p.autoFocus}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          value={auth.password()}
          readonly={p.busy}
          accessibilityLabel={t("SSH 密码", "SSH password")}
          placeholder={t("服务器密码", "Server password")}
          onChange={({ value }) => {
            auth.password.set(value);
            p.clearError?.();
          }}
          onSubmit={p.submit}
        />
        <If when={invalidPassword(auth.password())}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.warn }}>
            {t(
              "密码不能包含换行符或空字符，长度不能超过 1023 字节。",
              "Use up to 1023 bytes without line breaks or null characters.",
            )}
          </Text>
        </If>
      </If>
    </>
  );
}
