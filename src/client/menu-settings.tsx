/** The settings page as the `@` menu itself: order, remove, add and style the groups where they appear. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Sortable from 'sortablejs'
import { DEFAULT_PICKER_LIMIT, LOCAL_AGENT_LABEL, pickerRows, type LocalAgent, type PickerSettings, type PickerSource, type SettingsRecord } from '../wire.ts'
import { DragHint, hasDragged, rememberDragged } from './drag-hint.tsx'
import { AgentLogo, PickerSourceLogo, ProviderLogo, type PickerIconKind } from './provider-icons.tsx'
import { IconColors } from './settings-advanced.tsx'
import { PROVIDER_LABEL, type T } from './settings-controls.tsx'

export interface MenuGroup {
  id: string
  builtin?: PickerSource
  label: string
  on: boolean
  /** The state a plugin row is changing to, until the Host reports it. */
  pending?: boolean
  limit: number
  maxCandidates: number
  /** Name of the bundled plugin behind the group; removing the group unloads it. */
  plugin?: string
  /** What the group has to set up; the summary is its button. */
  details?: { summary: string; render(): ReactNode }
  error?: { text: string; retry?(): void }
}

const SOURCE_LOGO: Readonly<Record<PickerSource, PickerIconKind>> = { commands: 'command', skills: 'skill', files: 'file', sessions: 'session', agents: 'agent', conversations: 'globe', drives: 'drive', plugins: 'plugin' }
const FILES = ['README.md', 'src/index.ts', 'package.json', 'tests/app.spec.ts', 'docs/guide.md', 'src/app.tsx', 'tsconfig.json', 'LICENSE']

const AGENT_TITLES = ['preview.agentFirst', 'preview.agentSecond', 'preview.conversation'] as const

interface Sample { title: string; icon: ReactNode; detail?: string }

function samples(group: MenuGroup, agents: readonly LocalAgent[], providers: SettingsRecord['enabledProviders'], t: T): Sample[] {
  const kind = group.builtin ? SOURCE_LOGO[group.builtin] : 'plugin'
  const plain = (...titles: string[]) => titles.map(title => ({ title, icon: <PickerSourceLogo kind={kind} size={16} /> }))
  switch (group.builtin) {
    case 'files': return plain(...FILES)
    case 'agents': return agents.slice(0, FILES.length).map((agent, index) => ({ title: t(AGENT_TITLES[index % AGENT_TITLES.length]!), detail: LOCAL_AGENT_LABEL[agent], icon: <AgentLogo agent={agent} size={16} /> }))
    case 'sessions': return plain(t('preview.session'))
    case 'conversations': return providers.map(provider => ({ title: t('preview.conversation'), detail: PROVIDER_LABEL[provider], icon: <ProviderLogo provider={provider} size={16} /> }))
    case 'drives': return plain('Roadmap.pdf')
    case 'plugins': return plain('reference-anything')
    case 'commands': return plain('model')
    case 'skills': return plain('review-changes')
    default: return plain(t('preview.result'))
  }
}

/** Rows per group the − and + buttons stop at; one more step shows everything. Any other number can be typed. */
const ROW_STEPS = [1, 2, 3, 5, 8] as const
/** The stored default already means three rows, and more while searching. */
export const storedRows = (rows: number) => ({ limit: rows === pickerRows(DEFAULT_PICKER_LIMIT, false) ? DEFAULT_PICKER_LIMIT : rows })
/** The most rows the settings can store. */
const MAX_ROWS = 50

export interface MenuSettingsProps {
  /** Every group, in menu order, whether it is in the menu or not. */
  groups: readonly MenuGroup[]
  picker: PickerSettings
  /** Agents and platforms the samples stand for. */
  agents: readonly LocalAgent[]
  providers: SettingsRecord['enabledProviders']
  onOrder(ids: readonly string[]): void
  onToggle(id: string, on: boolean): void
  onLook(next: Partial<PickerSettings>): void
  onRows(rows: number): void
  t: T
}

export function MenuSettings({ groups, picker, agents, providers, onOrder, onToggle, onLook, onRows, t }: MenuSettingsProps) {
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const refocus = useRef<{ id: string; part: 'move' | 'toggle' }>()
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({})
  const [dragged, setDragged] = useState(hasDragged)
  const shown = groups.filter(group => group.on)
  const rest = groups.filter(group => !group.on)
  const layout = shown.map(group => group.id).join('\n')

  /** Groups outside the menu keep their place in the saved order. */
  const reorder = (ids: readonly string[]) => {
    const next = [...ids]
    const all = groups.map(group => group.on ? next.shift()! : group.id)
    if (all.every((id, index) => id === groups[index]!.id)) return
    rememberDragged()
    setDragged(true)
    onOrder(all)
  }
  const saveOrder = useRef(reorder)
  saveOrder.current = reorder
  useEffect(() => {
    if (!list.current) return
    const sortable = Sortable.create(list.current, {
      animation: 220,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      handle: '.dsh_ref_at_head,.dsh_ref_at_rows',
      ghostClass: 'is_dragging',
      onEnd: event => { saveOrder.current(Array.from(event.to.children).map(item => item.getAttribute('data-picker-id')!)) },
    })
    return () => { sortable.destroy() }
  }, [])
  // The control just used moved or was replaced by its counterpart; the focus follows it.
  useEffect(() => {
    const wanted = refocus.current
    if (!wanted) return
    refocus.current = undefined
    const owner = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-picker-id],[data-picker-add]') ?? []).find(item => (item.dataset.pickerId ?? item.dataset.pickerAdd) === wanted.id)
    ;(owner?.querySelector<HTMLElement>(`[data-part="${wanted.part}"]`) ?? owner)?.focus()
  }, [layout])

  const move = (id: string, step: -1 | 1) => {
    const ids = shown.map(group => group.id)
    const from = ids.indexOf(id)
    if (from + step < 0 || from + step >= ids.length) return
    ids.splice(from + step, 0, ...ids.splice(from, 1))
    refocus.current = { id, part: 'move' }
    reorder(ids)
  }
  const toggle = (group: MenuGroup, on: boolean) => {
    if (group.pending !== undefined) return
    refocus.current = { id: group.id, part: 'toggle' }
    onToggle(group.id, on)
  }

  const all = picker.displayMode === 'native-scroll'
  return <div className="dsh_ref_at" ref={root}>
    <div className="dsh_ref_at_intro"><p>{t('page.menuIntro')}</p>{!dragged && shown.length > 1 && <DragHint t={t} />}</div>
    <section className="dsh_ref_at_menu" aria-label={t('preview.title')}>
      <div ref={list}>{shown.map(group => {
        const items = samples(group, agents, providers, t).slice(0, group.maxCandidates)
        const rows = all ? items.length : pickerRows(group.limit, false, picker.exactRows)
        const expanded = group.details !== undefined && Boolean(open[group.id])
        return <div className="dsh_ref_at_group" data-picker-id={group.id} key={group.id} aria-busy={group.pending !== undefined || undefined}>
          <div className="dsh_ref_at_head">
            <button type="button" className="dsh_ref_at_move" data-part="move" title={t('page.drag')} aria-label={t('page.reorder', { item: group.label })} onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              move(group.id, event.key === 'ArrowUp' ? -1 : 1)
            }}><span aria-hidden="true">⠿</span></button>
            <b>{group.label}</b>
            {group.plugin && <em className="dsh_ref_source_badge" title={t('settings.pluginBadgeTitle', { row: group.plugin })}>{t('settings.pluginBadge')}</em>}
            {!group.builtin && <em className="dsh_ref_source_badge is_external" title={t('settings.pluginBadgeThirdParty')}>{t('settings.externalBadge')}</em>}
            {group.pending && <small role="status">{t('settings.sourceEnabling')}</small>}
            <span />
            {group.details && <button type="button" className="dsh_ref_at_open" aria-label={`${group.details.summary} · ${t('page.details', { item: group.label })}`} aria-expanded={expanded} aria-controls={`dsh-ref-details-${group.id}`} onClick={() => { setOpen(current => ({ ...current, [group.id]: !current[group.id] })) }}>{group.details.summary}<span className="dsh_ref_collapsible_chevron" aria-hidden="true" /></button>}
            <button type="button" className="dsh_ref_at_remove" data-part="toggle" aria-label={t('page.menuRemove', { item: group.label })} title={group.plugin ? t('settings.pluginBadgeTitle', { row: group.plugin }) : t('page.menuRemove', { item: group.label })} aria-disabled={group.pending !== undefined || undefined} onClick={() => { toggle(group, false) }}><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg></button>
          </div>
          {group.error && <p className="dsh_ref_line_error" role="alert"><span>{group.error.text}</span>{group.error.retry && <button type="button" onClick={group.error.retry}>{t('page.retry')}</button>}</p>}
          {expanded && <div className="dsh_ref_at_details" id={`dsh-ref-details-${group.id}`}>{group.details!.render()}</div>}
          <div className="dsh_ref_at_rows">
            {items.slice(0, rows).map(({ title, icon, detail }) => <div className="dsh_ref_at_row" key={detail ?? title} data-kubai-trigger=""><i aria-hidden="true">{icon}</i><span>{title}</span>{detail && <small>{detail}</small>}</div>)}
            {items.length > rows && <div className="dsh_ref_at_row is_more"><span>{t('menu.showMore', { count: items.length - rows })}</span></div>}
          </div>
        </div>
      })}</div>
      {shown.length === 0 && <p className="dsh_ref_at_empty">{t('preview.empty')}</p>}
      {rest.length > 0 && <div className="dsh_ref_at_add"><small>{t('page.menuRest')}</small>{rest.map(group => <button key={group.id} type="button" data-kubai-trigger="" data-picker-add={group.id} aria-label={t('page.menuAdd', { item: group.label })} aria-busy={group.pending !== undefined || undefined} aria-disabled={group.pending !== undefined || undefined} onClick={() => { toggle(group, true) }}>
        <PickerSourceLogo kind={group.builtin ? SOURCE_LOGO[group.builtin] : 'plugin'} size={14} />{group.label}{group.pending === undefined ? <span aria-hidden="true">+</span> : <small role="status">{t('settings.sourceDisabling')}</small>}
      </button>)}</div>}
      <div className="dsh_ref_at_foot">
        <IconLooks value={picker.iconStyle} onChange={iconStyle => { onLook({ iconStyle }) }} t={t} />
        {picker.iconStyle === 'vivid' && <IconColors picker={picker} onChange={onLook} t={t} />}
        <RowCount groups={shown.length ? shown : groups} all={all} exact={picker.exactRows} onAll={() => { onLook({ displayMode: 'native-scroll' }) }} onRows={onRows} t={t} />
      </div>
    </section>
    <div className="dsh_ref_at_composer" aria-hidden="true"><b>@</b><small>{t('page.sample')}</small></div>
  </div>
}

/** Both icon styles, each drawn in its own look. */
function IconLooks({ value, onChange, t }: { value: PickerSettings['iconStyle']; onChange(value: PickerSettings['iconStyle']): void; t: T }) {
  const looks = [['minimal', t('page.iconPlain')], ['vivid', 'Kubai Icons']] as const
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const next = value === 'vivid' ? 0 : 1
    event.currentTarget.querySelectorAll('button')[next]?.focus()
    onChange(looks[next]![0])
  }
  return <div className="dsh_ref_at_looks" role="radiogroup" aria-label={t('settings.iconStyle')} onKeyDown={onKeyDown}><small aria-hidden="true">{t('page.icons')}</small>{looks.map(([look, label]) => <button key={look} type="button" role="radio" data-look={look} data-kubai-trigger="" aria-checked={look === value} aria-label={label} title={label} tabIndex={look === value ? 0 : -1} onClick={() => { if (look !== value) onChange(look) }}>
    <PickerSourceLogo kind="file" size={16} look={look} /><PickerSourceLogo kind="session" size={16} look={look} />
  </button>)}</div>
}

/** How many rows each group shows: type a number, or leave the box empty for all of them. */
function RowCount({ groups, all, exact, onAll, onRows, t }: { groups: readonly MenuGroup[]; all: boolean; exact: boolean | undefined; onAll(): void; onRows(rows: number): void; t: T }) {
  const [draft, setDraft] = useState<string>()
  const counts = new Set(groups.map(group => pickerRows(group.limit, false, exact)))
  const rows = all ? Infinity : counts.size === 1 ? [...counts][0]! : undefined
  const from = rows ?? pickerRows(DEFAULT_PICKER_LIMIT, false)
  const fewer = [...ROW_STEPS].reverse().find(step => step < from)
  const more = ROW_STEPS.find(step => step > from)
  const step = (next: number | undefined) => { setDraft(undefined); if (next === undefined) onAll(); else onRows(next) }
  const commit = () => {
    if (draft === undefined) return
    setDraft(undefined)
    if (draft === '') { if (!all) onAll(); return }
    const next = Math.min(MAX_ROWS, Math.max(1, Number(draft)))
    if (next !== rows) onRows(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); commit() }
    else if (event.key === 'Escape' && draft !== undefined) { event.stopPropagation(); setDraft(undefined) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); if (!all) step(more) }
    else if (event.key === 'ArrowDown') { event.preventDefault(); if (fewer !== undefined) step(fewer) }
  }
  const [before, after] = t('page.rows', { count: '|' }).split('|').map(part => part.trim())
  return <div className="dsh_ref_at_count">
    {before && <span aria-hidden="true">{before}</span>}
    <div className="dsh_ref_at_steps">
      <button type="button" aria-label={t('page.rowsFewer')} disabled={fewer === undefined} onClick={() => { step(fewer) }}><span aria-hidden="true">−</span></button>
      <input type="text" inputMode="numeric" autoComplete="off" maxLength={2} aria-label={t('page.rowsLabel')} title={t('page.rowsHint', { max: MAX_ROWS })}
        value={draft ?? (rows === undefined || rows === Infinity ? '' : String(rows))} placeholder={rows === undefined && draft === undefined ? t('page.rowsMixed') : t('page.rowsAll')}
        onFocus={event => { event.currentTarget.select() }} onChange={event => { setDraft(event.currentTarget.value.normalize('NFKC').replace(/\D/g, '')) }} onBlur={commit} onKeyDown={onKeyDown} />
      <button type="button" aria-label={t('page.rowsMore')} disabled={all} onClick={() => { step(more) }}><span aria-hidden="true">+</span></button>
    </div>
    {after && <span aria-hidden="true">{after}</span>}
  </div>
}
