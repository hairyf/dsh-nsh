import { computed, signal, Text, View } from "nsh";
import { Button, colors, Section } from "../../components/gallery-ui/index";
import { isSshPath, workspacePath } from "../../shared/ssh-workspace";
import { Files as FileExplorer } from "../features/files/files";
import { projectTurns } from "../features/workspace/session-data";
import { Review } from "../features/review";
import { Note, Page, type PageProps, translator } from "./layout";

function viewModel(p:PageProps) {
  return {store:p.store, t:translator(p.store), now:Date.now, data:computed(()=>projectTurns(p.store.transcript()))};
}

export function Files(p: PageProps) {
  const model=viewModel(p);
  return <View testID="app-files-page" style={{flex:1,minHeight:0}}>
    <FileExplorer model={model} onQuote={()=>p.navigate("chats")} />
  </View>;
}

export function Git(p: PageProps) {
  const s = p.store;
  const t = translator(s);
  const reviewing = signal(true);
  const model = viewModel(p);
  const status = s.gitStatus;
  return (
    <If
      when={reviewing() || isSshPath(workspacePath(s))}
      else={
        <Page
          id="git-info"
          compact={p.compact}
          wide
          title="Git"
          subtitle={s.transcript().cwd ?? undefined}
          actions={
            <Button
              variant="secondary"
              label={t("返回审查", "Back to review")}
              icon="back"
              onPress={() => reviewing.set(true)}
            />
          }
        >
          <If
            when={status().isRepo}
            else={<Note text={t("未检测到 Git 仓库。", "No Git repository found.")} />}
          >
            <Section title={status().branch} note={status().headShort}>
              <Note
                text={
                  status().dirtyCount
                    ? t(
                        `工作区有 ${status().dirtyCount} 项变更`,
                        `${status().dirtyCount} changes in the working tree`,
                      )
                    : t("工作区干净", "Working tree clean")
                }
              />
              <Button label={t("刷新", "Refresh")} onPress={() => s.refreshGit()} />
            </Section>
            <If when={status().worktrees.length > 0}>
              <Section title={t("工作树", "Worktrees")} note={String(status().worktrees.length)}>
                <Each of={status().worktrees}>{(tree) => <Note text={tree()} />}</Each>
              </Section>
            </If>
            <If when={status().pullRequest}>
              <Section
                title={`#${status().pullRequest?.number} ${status().pullRequest?.title}`}
                note={status().pullRequest?.state}
              >
                <Note text={status().pullRequest?.url ?? ""} />
              </Section>
            </If>
          </If>
        </Page>
      }
    >
      <View testID="app-git-page" style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 12,
            paddingVertical: 5,
          }}
        >
          <Text style={{ flex: 1, color: colors.text, fontSize: 14, fontWeight: "600" }}>Git</Text>
          <If when={!isSshPath(workspacePath(s))}>
            <Button
              variant="ghost"
              label={t("仓库信息", "Repository info")}
              onPress={() => {
                s.refreshGit();
                reviewing.set(false);
              }}
            />
          </If>
        </View>
        <Review model={model} onQuote={() => p.navigate("chats")} />
      </View>
    </If>
  );
}
