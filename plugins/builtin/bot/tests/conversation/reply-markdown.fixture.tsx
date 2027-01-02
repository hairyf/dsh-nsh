import { computed, mount, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import type { ChatProps } from "../../app/contracts";
import { chatRows } from "../../app/conversation/conversation-rows";
import { ReplyRow, SideReply } from "../../app/conversation/reply-row";

// Feed the real transcript and bubble components, including a live -> final update under the same key.
mount(() => {
  const t = (zh: string) => zh
  const issue = 'GitHub Connector 提交失败，Issue 尚未发布。\n\n[点击打开已填写好的 GitHub Issue](https://github.com/Fei-Craft/DS-Bot/issues/new?template=bug.yml&title=%5BBug%5D+' + '%E4%B8%AD'.repeat(220) + ')'
  const path = '查到了，你桌面上的 [nul](<C:/Users/hairy/Desktop/nul>) 是一个 **0 字节的空文件**。'
  const cut = issue.slice(0, issue.indexOf('%E4', 1020) + 2) // wire text ends midway through an escape
  const cases = ['room', 'direct', 'side', 'live', 'complete', 'partial', 'huge', 'first', 'side-cut', 'attached'] as const
  const mode = signal<typeof cases[number]>('room')
  const text = () => mode() === 'direct' || mode() === 'side' ? path
    : mode() === 'attached' ? '[A long message: 23000 characters. Its start is below; all of it is in the attached file.]\n' + issue.slice(0, 1000) + '…'
    : mode() === 'side-cut' ? '侧聊：' + cut
    : mode() === 'live' || mode() === 'partial' ? cut
    : mode() === 'huge' ? issue + '\n\n' + '正文'.repeat(10000)
    : mode() === 'first' ? issue.split('\n\n')[1] : issue
  const room = () => mode() === 'room' || mode() === 'first' || mode() === 'attached'
  const projection = computed(() =>
    chatRows(
      {
        items: [
          {
            kind: room() ? "post" : "bot",
            id: "md",
            botId: "author",
            text: text(),
            live: mode() === "live",
            whole:
              mode() === "attached"
                ? { file: { attachmentId: "ref", name: "Group report.txt" }, length: 23000 }
                : undefined,
          },
        ],
      },
      t,
    ),
  );
  const row = () => projection().rows[0]
  return <View style={{ flex: 1 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      <Each of={cases}>{value => <Button testID={value()} style={{ padding: 8 }} onPress={() => mode.set(value())}>
        <Text>{value()}</Text>
      </Button>}</Each>
    </View>
    <Each of={[mode().startsWith('side') ? 'side' : room() ? 'room' : 'bot']} key={value => value}>{target => {
      const chat = { t, scope: 'markdown', compact: windowSize().width < 640,
        target: { kind: target(), id: 'chat', name: 'Chat' }, team: { bots: [] },
      } as unknown as ChatProps
      return <Scroll style={{ flex: 1 }}><View testID="body">
        {target() === 'side' ? <SideReply row={row} chat={chat} busy={false} cancel={() => {}} quote={() => {}} />
          : <ReplyRow chat={chat} row={row} projection={projection} quote={() => {}} />}
      </View></Scroll>
    }}</Each>
  </View>
})
