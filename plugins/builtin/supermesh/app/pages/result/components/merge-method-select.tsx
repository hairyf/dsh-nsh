/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/result/components/merge-method-select.tsx */
import { DropdownButton, Menu, MenuAction, menuPopup } from '../../../components/primitives'
import { useTranslation } from '../../../hooks/use-translation'
import type { MergeMethod } from './repo-delivery-card'

const METHOD_LABELS = {
  squash: 'resultPageMergeMethodSquash',
  merge: 'resultPageMergeMethodMerge',
  pr: 'resultPageMergeMethodPr',
} as const

export function MergeMethodSelect<T extends MergeMethod>(props: {
  scope: string
  methods: readonly T[]
  value: T
  disabled: boolean
  onChange: (method: T) => void
}) {
  const { t } = useTranslation()
  const currentLabel = () => t(METHOD_LABELS[props.value])
  const locked = () => props.disabled || props.methods.length < 2
  return (
    <Menu
      margin={8}
      offset={4}
      {...menuPopup()}
      trigger={
        <DropdownButton
          size="small"
          variant="secondary"
          disabled={locked()}
          label={currentLabel()}
          accessibilityLabel={`${props.scope} · ${t('resultPageMergeMethod')}: ${currentLabel()}`}
        />
      }
    >
      <Each of={[...props.methods]} key={m => m}>
        {method => (
          <MenuAction
            label={t(METHOD_LABELS[method()])}
            checked={props.value === method()}
            disabled={locked()}
            onSelect={() => {
              if (!locked()) props.onChange(method())
            }}
          />
        )}
      </Each>
    </Menu>
  )
}
