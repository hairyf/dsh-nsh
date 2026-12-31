// DS Bot e818174f1 cells.js MessageTools, user-message.js and mobile chat/items.tsx.
// Copyright 2026 Fei2411 and the DS Bot contributors. Apache-2.0. NSH native controls.
import { cleanup, Clipboard, platform, safeArea, Scroll, signal, Storage, Text, View, windowSize, type JSX } from 'nsh'
import { Dialog } from "../../../../../client/components/native/dialog";
import { Button, Menu, Popover, Sheet } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { writeFile } from "fs/promises";
import { Action, feedback, Tool } from "../../../../../client/app/features/sessions/controls";
import {
  alpha,
  backdrop,
  colors,
  dialogCard,
  menuPopup,
  popupSurface,
  Press,
  sheetPanel,
} from "../../../../../client/components/gallery-ui";
import type { ChatProps } from "../contracts";

const faces = ['👍', '❤️', '😂', '😮', '😢', '🙏']

// Local reactions are scoped to a bubble in its original part, even after rollover.
function reactions(key: string, report: (error: unknown) => void) {
  const picked = signal<string[]>([])
  let edited = false, writes = Promise.resolve()
  void Storage.getItem(key).then(raw => {
    if (edited || !raw) return
    const values = JSON.parse(raw)
    if (Array.isArray(values)) picked.set(faces.filter(emoji => values.includes(emoji)))
  }).catch(() => {})
  function toggle(emoji: string) {
    edited = true
    const next = picked().includes(emoji) ? picked().filter(value => value !== emoji) : [...picked(), emoji]
    picked.set(next)
    writes = writes.then(() => Storage.setItem(key, JSON.stringify(next))).catch(report)
  }
  return { picked, toggle }
}

type Props = {
  chat: ChatProps; id: string; identity?: string; name?: string; user: boolean; live: boolean
  flat: boolean; steps?: { title: string; tools: string[] }
  text: string; quoteText: string; quote: (text: string) => void; children: JSX.Element
}

export function MessageTools(p: Props) {
  const { t } = p.chat
  const hover = signal(false), popup = signal(false), picker = signal(false), copied = signal(false)
  const sheet = signal<'menu' | 'select' | 'steps' | undefined>(undefined)
  const stepsLabel = t('工具步骤', 'Tool steps')
  const replyLabel = t('回复', 'Reply')
  const canReply = () => !p.live && !p.chat.readOnly && !!p.quoteText.trim()
  function reply() {
    if (!canReply()) return
    const text = p.quoteText
    sheet.set(undefined)
    p.quote(text)
  }
  const details = () => <Scroll style={{ maxHeight: windowSize().height * 0.66 }} contentStyle={{ padding: 16, gap: 8 }}>
    <Text testID="bot-steps-summary" style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{p.steps?.title}</Text>
    <Each of={p.steps?.tools ?? []}>{tool => <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{tool()}</Text>}</Each>
  </Scroll>
  const reaction = platform.desktop && !p.user && p.identity ? reactions('ds-bot.reactions.' + p.identity, p.chat.report) : undefined
  const visible = () => hover() || popup() || picker()
  let timer: number | undefined
  cleanup(() => clearTimeout(timer))
  async function copy() {
    const result = await Clipboard.writeText(p.text).catch(() => 'failed')
    if (result === 'failed') return p.chat.report(Error(t('复制失败', 'Could not copy the message')))
    sheet.set(undefined)
    copied.set(true)
    clearTimeout(timer)
    timer = setTimeout(() => copied.set(false), 1000)
  }
  async function download() {
    const source = p.text
    try {
      if (!p.name) return
      const fileName = `${[...p.name].map(ch => ch < ' ' || '<>:"/\\|?*'.includes(ch) ? '_' : ch).join('')}-message.md`
      const path = await FileDialog.saveFile({ fileName })
      if (path) await writeFile(path, source)
    } catch (error) { p.chat.report(error) }
  }
  const row = (label: string, action: () => void) => <Button accessibilityLabel={label} onPress={action}
    style={{ height: 52, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 12 }} {...feedback()}>
    <Text style={{ color: colors.text, fontSize: 16 }}>{label}</Text>
  </Button>
  if (!platform.desktop) return <>
    <Press testID={p.id} style={{ maxWidth: '100%' }} hoverStyle={{ opacity: 1 }}
      onLongPress={() => { if (!p.live) sheet.set('menu') }}>{p.children}</Press>
    <If when={!!sheet()}>
      <Sheet side="bottom" open={!!sheet()} onOpenChange={({ open }) => { if (!open) sheet.set(undefined) }}
        backdropStyle={backdrop()} popupStyle={{ ...sheetPanel('bottom'), backgroundColor: colors.surface,
          paddingBottom: safeArea().bottom + 16, paddingHorizontal: 12, paddingTop: 12 }}>
        <If when={sheet() !== 'menu'} else={<>
          {row(t('复制', 'Copy'), copy)}
          <If when={canReply()}>{row(replyLabel, reply)}</If>
          {row(t('选择文本', 'Select text'), () => sheet.set('select'))}
          <If when={!!p.steps}>{row(stepsLabel, () => sheet.set('steps'))}</If>
          {row(t('取消', 'Cancel'), () => sheet.set(undefined))}
        </>}>
          <If when={sheet() === 'select'} else={details()}>
          <Scroll style={{ maxHeight: windowSize().height * 0.72 }} contentStyle={{ padding: 20 }}>
            <Text testID="bot-select-text" style={{ userSelect: 'text', color: colors.text, fontSize: 16, lineHeight: 24 }}>{p.text}</Text>
          </Scroll>
          </If>
          {row(t('关闭', 'Close'), () => sheet.set(undefined))}
        </If>
      </Sheet>
    </If>
  </>
  return <View testID={p.id} onMouseEnter={() => hover.set(true)} onMouseLeave={() => hover.set(false)}
    style={{ maxWidth: '100%', alignItems: p.user ? 'flex-end' : 'flex-start' }}>
    {/* Native list rows paint independently. Keep flat tools inside the row so
        the next message cannot cover them, even before hover. */}
    <View style={{ flexDirection: p.flat ? 'column' : p.user ? 'row-reverse' : 'row',
      maxWidth: '100%', alignItems: p.flat ? 'flex-start' : 'center' }}>
      {p.children}
      <If when={!p.live}>
        <View testID={`bot-tools-${p.id}`} focusWithinStyle={{ opacity: 1 }}
          style={{ flexDirection: 'row', gap: 2, position: p.flat ? 'relative' : 'absolute', opacity: visible() ? 1 : 0,
            pointerEvents: visible() ? 'auto' : 'none', ...(p.user ? { right: '100%', paddingRight: 4, top: 0, bottom: 0, alignItems: 'center' }
              : p.flat ? { alignSelf: 'flex-end', padding: 2, backgroundColor: colors.surface, borderRadius: 16 }
              : { left: '100%', top: 0, bottom: 0, paddingBottom: 5, alignItems: 'flex-end', paddingLeft: 6 }) }}>
          <If when={!!reaction}>
            <Popover placement="top" align="center" margin={8} offset={6} open={picker()} onOpenChange={e => picker.set(e.open)}
              trigger={<Tool compact name="smile" label={t('添加表情', 'Add reaction')} />}
              popupStyle={{ ...popupSurface(), borderRadius: 20, padding: 5 }}>
              <View style={{ flexDirection: 'row', gap: 2 }}>
                <Each of={faces}>{face => <Button accessibilityLabel={face()} {...feedback()}
                  style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16 }}
                  onPress={() => { picker.set(false); reaction?.toggle(face()) }}><Text style={{ fontSize: 18 }}>{face()}</Text></Button>}</Each>
              </View>
            </Popover>
          </If>
          <If when={canReply()}>
            <Tool compact name="undo" testID={visible() ? `bot-reply-${p.id}` : undefined}
              label={replyLabel} onPress={reply} />
          </If>
          <If when={!p.user && !!p.name} else={<Tool compact name={copied() ? 'check' : 'copy'}
            label={copied() ? t('已复制', 'Copied') : t('复制', 'Copy')} onPress={copy} />}>
            <Menu align="start" {...menuPopup()} onOpenChange={e => popup.set(e.open)}
              trigger={<Tool compact name={copied() ? 'check' : 'ellipsis'} label={t('更多操作', 'More message actions')} />}>
              <Action label={t('复制', 'Copy')} onSelect={copy} />
              <Action label={t('下载', 'Download')} onSelect={download} />
              <If when={!!p.steps}><Action label={stepsLabel} onSelect={() => sheet.set('steps')} /></If>
            </Menu>
          </If>
        </View>
      </If>
    </View>
    <If when={sheet() === 'steps'}>
      <Dialog open animation="fade" accessibilityLabel={stepsLabel} backdropStyle={backdrop()}
        style={{ width: 420, maxWidth: '94%', margin: 'auto' }} onOpenChange={e => { if (!e.open) sheet.set(undefined) }}>
        <View style={{ ...dialogCard(), padding: 0 }}>
          {details()}
          {row(t('关闭', 'Close'), () => sheet.set(undefined))}
        </View>
      </Dialog>
    </If>
    <If when={!!reaction?.picked().length}>
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
        <Each of={reaction?.picked() ?? []}>{face => <Button accessibilityLabel={t(`移除表情 ${face()}`, `Remove reaction ${face()}`)}
          onPress={() => reaction?.toggle(face())} {...feedback()}
          style={{ borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: alpha(colors.text, 0.07) }}>
          <Text>{face()}</Text>
        </Button>}</Each>
      </View>
    </If>
  </View>
}
