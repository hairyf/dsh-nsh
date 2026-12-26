/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/ticket/components/filters.tsx */
import { Text, View } from 'nsh'
import { createQuery } from 'nsh-query'
import { getApiSupermeshProject } from '../../../apis'
import {
  Button,
  colors,
  DropdownButton,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  SmSwitch,
} from '../../../components/primitives'
import { channelFilterItems } from '../../../config/channels'
import { keys } from '../../../config/query-keys'
import { useActions, useStore } from '../../../hooks/use-store'
import { useTranslation } from '../../../hooks/use-translation'
import type { TicketFilters } from '../model'

export function Filters(props: { cancelledCount?: number }) {
  const { t } = useTranslation()
  const filters = () => useStore(state => state.ticket.filters)
  const { setTicketFilters, resetTicketFilters } = useActions()
  const projects = createQuery(() => ({
    queryKey: keys.project,
    queryFn: () => getApiSupermeshProject(),
  }))

  const active = () => {
    const f = filters()
    return Boolean(f.query.trim() || f.channel !== 'all' || f.projectId !== 'all' || f.status !== 'all' || f.showCancelled)
  }

  const projectItems = () => [
    { id: 'all', label: t('ticketAllProjects') },
    ...(projects.data ?? [])
      .filter(item => item.available !== false)
      .map(item => ({ id: item.id, label: item.name })),
  ]

  const menus = (): { key: 'channel' | 'projectId', label: string, items: { id: string, label: string }[] }[] => [
    { key: 'projectId', label: t('ticketProjectFilter'), items: projectItems() },
    { key: 'channel', label: t('triggerChannelFilter'), items: channelFilterItems(t) },
  ]

  return (
    <>
      <Input
        {...inputLook({ style: { flex: 1, minWidth: 180, flexShrink: 1 } })}
        value={filters().query}
        placeholder={t('ticketSearch')}
        accessibilityLabel={t('ticketSearch')}
        onChange={({ value }) => setTicketFilters({ query: value })}
      />
      <If when={active()}>
        <Button size="small" variant="ghost" label={t('triggerReset')} onPress={resetTicketFilters} />
      </If>
      <Each of={menus()} key={m => m.key}>
        {menu => {
          const currentLabel = () => menu().items.find(item => item.id === filters()[menu().key])?.label ?? menu().items[0]?.label ?? ''
          return (
            <Menu
              margin={8}
              offset={4}
              {...menuPopup()}
              trigger={
                <DropdownButton
                  size="small"
                  variant="secondary"
                  label={currentLabel()}
                  accessibilityLabel={`${menu().label}: ${currentLabel()}`}
                />
              }
            >
              <Each of={menu().items} key={i => i.id}>
                {item => (
                  <MenuAction
                    label={item().label}
                    checked={filters()[menu().key] === item().id}
                    onSelect={() => setTicketFilters({ [menu().key]: item().id } as Partial<TicketFilters>)}
                  />
                )}
              </Each>
            </Menu>
          )
        }}
      </Each>
      <View style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        paddingHorizontal: 10,
      }}>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {`${t('ticketBoardShowCancelled')}${props.cancelledCount !== undefined && props.cancelledCount > 0 ? ` (${props.cancelledCount})` : ''}`}
        </Text>
        <SmSwitch
          checked={filters().showCancelled}
          label={t('ticketBoardShowCancelled')}
          onChange={showCancelled => setTicketFilters({ showCancelled })}
        />
      </View>
    </>
  )
}
