/** Controls every part of the settings page shares. */
import { Button, Input, Menu, Switch, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { ALL_PROVIDERS, type ChatProvider } from '../wire.ts'
import { type REFERENCE_ANYTHING_NS } from './locale.ts'

export type T = TranslateNS<typeof REFERENCE_ANYTHING_NS>
export const PROVIDERS = ALL_PROVIDERS
export const PROVIDER_LABEL: Record<ChatProvider, string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', deepseek: 'DeepSeek', grok: 'Grok', kimi: 'Kimi', qwen: 'Qwen', qianwen: '千问', doubao: '豆包',
}

export function SettingsDisclosure({ title, description, open, onToggle, children, className = '' }: { title: ReactNode; description?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; className?: string }) {
  const detailsId = useId()
  return <section className={`setCard dsh_ref_collapsible ${open ? 'setCardOpen' : ''} ${className}`} data-open={open ? 'true' : undefined}>
    <Button className="setHeader dsh_ref_collapsible_head" type="button" aria-expanded={open} aria-controls={detailsId} onClick={onToggle}>
      <span className="setHeadText dsh_ref_collapsible_text"><span className="setName dsh_ref_collapsible_title">{title}</span>{description && <span className="setDesc dsh_ref_collapsible_description">{description}</span>}</span><span className="setChevron dsh_ref_collapsible_chevron" aria-hidden="true"/>
    </Button>
    <div className="setBody dsh_ref_collapsible_body" id={detailsId} hidden={!open}>{children}</div>
  </section>
}

export function DshSwitch({ checked, onChange, label, disabled = false, className = '' }: { checked: boolean; onChange(next: boolean): void; label: string; disabled?: boolean; className?: string }) {
  return <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} className={className} />
}

export function DshMenuSelect({ value, options, onChange, ariaLabel, disabled = false }: { value: string; options: readonly { value: string; label: string }[]; onChange(value: string): void; ariaLabel?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.value === value) ?? options[0]
  return <Menu
    className="dsh_ref_official_menu"
    portal
    listClassName="dsh_ref_select_menu"
    open={open}
    anchor={<Button type="button" className="dsh_ref_menu_trigger" aria-label={ariaLabel} aria-expanded={open} disabled={disabled} onClick={() => { setOpen(current => !current) }}><span>{selected?.label ?? ''}</span><span className="dsh_ref_menu_chevron" aria-hidden="true" /></Button>}
    items={options.map(option => ({ id: option.value, label: option.label }))}
    selectedId={value}
    onSelect={next => { onChange(next); setOpen(false) }}
    onClose={() => { setOpen(false) }}
  />
}

/** A button that opens a list of actions. */
export function ActionMenu({ label, ariaLabel, items, onSelect, disabled = false, className = '' }: { label: ReactNode; ariaLabel?: string; items: readonly MenuEntry[]; onSelect(id: string): void; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  return <Menu
    className="dsh_ref_official_menu"
    portal
    align="end"
    listClassName="dsh_ref_select_menu"
    open={open}
    anchor={<Button type="button" className={className} aria-label={ariaLabel} aria-haspopup="menu" aria-expanded={open} disabled={disabled || items.length === 0} onClick={() => { setOpen(current => !current) }}>{label}</Button>}
    items={items}
    onSelect={id => { setOpen(false); onSelect(id) }}
    onClose={() => { setOpen(false) }}
  />
}

/** One line of settings: what it is on the left, its control on the right. */
export function SettingRow({ label, icon, note, children }: { label: ReactNode; icon?: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return <div className="dsh_ref_line">{icon && <span className="dsh_ref_line_icon" aria-hidden="true">{icon}</span>}<div className="dsh_ref_line_text"><span>{label}</span>{note}</div><div className="dsh_ref_line_control">{children}</div></div>
}

/** A text field that saves when the user leaves it or presses Enter. */
export function TextField({ label, value, placeholder, onCommit, ...input }: { label: string; value: string; placeholder?: string; /** Return false to put the stored value back. */ onCommit(value: string): boolean | void } & Pick<InputHTMLAttributes<HTMLInputElement>, 'type' | 'min' | 'max' | 'maxLength' | 'inputMode'>) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  const commit = () => { if (draft !== value && onCommit(draft) === false) setDraft(value) }
  return <Input {...input} aria-label={label} value={draft} placeholder={placeholder} spellCheck={false} onChange={event => { setDraft(event.target.value) }} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
}
