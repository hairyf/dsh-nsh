/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/ui/session-role/header-badge.tsx */
import { View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshSessionRole } from "../../apis";
import { Tag } from "../../components/primitives";
import { keys } from "../../config/query-keys";
import { useTranslation } from "../../hooks/use-translation";
import { resolveSessionRole, sessionRoleCopy } from "./role";

export function SessionRoleHeaderBadge(props: {
  sessionId: string;
  sessionPreset?: string;
}) {
  const { t } = useTranslation();
  const roles = createQuery(() => ({
    queryKey: keys.sessionRole,
    queryFn: () => getApiSupermeshSessionRole(),
  }));

  const role = () => resolveSessionRole(props.sessionId, roles.data?.sessions, props.sessionPreset);
  const copy = () => {
    const r = role();
    return r === "worker" ? sessionRoleCopy(r) : null;
  };

  return (
    <If when={!!copy()}>
      <View style={{ alignItems: "center", flexShrink: 0 }} accessibilityLabel={t(copy()!.hintKey)}>
        <Tag tone={copy()!.tone}>{t(copy()!.labelKey)}</Tag>
      </View>
    </If>
  );
}
