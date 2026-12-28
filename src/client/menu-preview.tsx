import { MenuGroup, MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { LOCAL_AGENT_LABEL, pickerRows, type PickerSettings, type PickerSource, type SettingsRecord } from '../wire.ts'
import { AgentLogo, PickerSourceLogo, ProviderLogo, type PickerIconKind } from './provider-icons.tsx'
import { PROVIDER_LABEL, type T } from './settings-controls.tsx'

interface PreviewGroup {
  id: string
  builtin?: PickerSource
  label: string
  enabled: boolean
  limit: number
  maxCandidates: number
}

interface Sample { title: string; icon: ReactNode; detail?: string }

/** An inline view of the menu using only settings and fixed examples. */
export function MenuPreview({ groups, settings, displayMode, active, t }: {
  groups: readonly PreviewGroup[]
  settings: Pick<SettingsRecord, 'enabledAgents' | 'enabledProviders'>
  displayMode: PickerSettings['displayMode']
  active?: string
  t: T
}) {
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = viewport.current
    const selected = list?.querySelector('[data-preview-active]')
    if (!list || !selected) return
    const top = selected.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (top < 0 || top > list.clientHeight - 56) list.scrollTop += top - 4
  }, [active])

  const examples = (kind: PickerIconKind, titles: readonly string[]): Sample[] => titles.map(title => ({ title, icon: <PickerSourceLogo kind={kind} size={16} /> }))
  const rows = useMemo<Record<PickerSource, Sample[]>>(() => ({
    files: examples('file', ['README.md', 'src/index.ts', 'package.json', 'tests/app.spec.ts']),
    agents: settings.enabledAgents.slice(0, 8).map((agent, index) => ({ title: index % 2 ? t('preview.agentSecond') : t('preview.agentFirst'), detail: LOCAL_AGENT_LABEL[agent], icon: <AgentLogo agent={agent} size={16} /> })),
    sessions: examples('session', [t('preview.session')]),
    conversations: settings.enabledProviders.map(provider => ({ title: t('preview.conversation'), detail: PROVIDER_LABEL[provider], icon: <ProviderLogo provider={provider} size={16} /> })),
    drives: examples('drive', ['Roadmap.pdf']),
    plugins: examples('plugin', ['reference-anything']),
    commands: examples('command', ['model', 'compact']),
    skills: examples('skill', ['review-changes']),
  }), [settings.enabledAgents, settings.enabledProviders, t])
  const visible = groups.filter(group => group.enabled).flatMap(group => {
    const samples = (group.builtin ? rows[group.builtin] : examples('plugin', [t('preview.result')])).slice(0, group.maxCandidates)
    const limit = displayMode === 'collapse' ? pickerRows(group.limit, false) : samples.length
    return samples.length ? [{ ...group, samples, limit }] : []
  })
  return <section className="dsh_ref_menu_preview" aria-label={t('preview.title')}>
    <div className="dsh_ref_preview_caption">{t('preview.title')}</div>
    <MenuSurface className="dsh_ref_preview_surface">
      <div ref={viewport} className="dsh_ref_preview_viewport" tabIndex={0}>
        {visible.length ? visible.map(({ id, label, samples, limit }) => <div key={id} data-preview-group={id} data-preview-active={active === id ? '' : undefined}>
          <MenuGroup label={label}>
            {samples.slice(0, limit).map(({ title, icon, detail }, index) => <div className="dsh_ref_preview_item" key={detail ?? title} data-kubai-trigger="" data-preview-selected={active === id && index === 0 ? '' : undefined}>
              <span className="dsh_ref_preview_icon" aria-hidden="true">{icon}</span><span>{title}</span>{detail && <small>{detail}</small>}
            </div>)}
            {samples.length > limit && <div className="dsh_ref_preview_item dsh_ref_preview_muted">{t('menu.showMore', { count: samples.length - limit })}</div>}
          </MenuGroup>
        </div>) : <div className="dsh_ref_preview_item dsh_ref_preview_muted">{t('preview.empty')}</div>}
      </div>
    </MenuSurface>
  </section>
}
