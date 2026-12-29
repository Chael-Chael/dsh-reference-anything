import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Button, Modal, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ALL_LOCAL_AGENTS, ALL_PROVIDERS, LOCAL_AGENT_LABEL, defaultPickerSettings, type ChatProvider, type LocalAgent, type SettingsRecord } from '../wire.ts'
import type { SettingsSnapshot } from './components.tsx'
import { PROVIDER_LABEL } from './settings-controls.tsx'
import type { ChatConnector, ConnectProblem } from './connect-chats.ts'
import { guideDue, type GuideStateStore } from './guide-state.ts'
import { OPENCLI_EXTENSION_STORE_URL, OPENCLI_RELEASES_URL } from './health.ts'
import { AgentLogo, PickerSourceLogo, ProviderLogo } from './provider-icons.tsx'
import { HOST_GROUPS, hostSourceLoaded } from './source-registry.ts'

type T = TranslateNS<'reference-anything'>
type Page = 'sources' | 'connect' | 'try'
interface FirstRunView {
  /** Opened by the user, not by the host's onboarding; drawn in our own container. */
  manual: boolean
  page: Page
  chosen: readonly ChatProvider[]
  tryProblem?: 'firstRun.noProject' | 'firstRun.refused'
}
interface Readable<V> { getSnapshot(): V; subscribe(listener: () => void): () => void }

export interface FirstRunOptions {
  t: T
  state: Readable<SettingsSnapshot>
  guide: GuideStateStore
  connector: ChatConnector
  /** Resolves once the local Agent records were counted, or could not be. */
  agentsCounted(): Promise<void>
  /** Change saved settings; rejects when they were not saved. */
  change(edit: (settings: SettingsRecord) => SettingsRecord): Promise<void>
  /** The composer to type into, opened if needed; undefined without a project. */
  composer(): Promise<{ openMenu(): Promise<boolean> } | undefined>
}

export interface FirstRun {
  /** Show the guide because the user asked for it. */
  open(page?: Page, chosen?: readonly ChatProvider[]): void
  /** One step of the host's own onboarding. */
  Step(props: { complete(): void }): ReactNode
  dispose(): void
}

const SIGN_IN_URL: Readonly<Record<ChatProvider, string>> = {
  chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/', gemini: 'https://gemini.google.com/app',
  deepseek: 'https://chat.deepseek.com/', grok: 'https://grok.com/', kimi: 'https://www.kimi.com/',
  qwen: 'https://chat.qwen.ai/', qianwen: 'https://www.qianwen.com/', doubao: 'https://www.doubao.com/chat/',
}
const PROBLEM_TEXT = {
  opencli: 'firstRun.noOpenCli', extension: 'firstRun.noExtension', 'extension-version': 'firstRun.oldExtension',
  browser: 'firstRun.noBrowser', setup: 'firstRun.setupFailed',
} as const satisfies Record<ConnectProblem, string>

/** The first-run guide: choose sources, connect web chats, try it once. */
export function createFirstRun(options: FirstRunOptions): FirstRun {
  const view = createSnapshotStore<FirstRunView>({ manual: false, page: 'sources', chosen: [] })
  let host: HTMLDivElement | undefined
  let root: Root | undefined
  const close = (end: 'finished' | 'skipped') => {
    view.set({ ...view.getSnapshot(), manual: false })
    root?.render(null)
    void options.guide.end(end)
  }
  const open = (page: Page = 'sources', chosen: readonly ChatProvider[] = [], tryProblem?: FirstRunView['tryProblem']) => {
    view.set({ manual: true, page, chosen, ...(tryProblem ? { tryProblem } : {}) })
    if (!host) { host = document.createElement('div'); document.body.append(host); root = createRoot(host) }
    root!.render(<Wizard {...options} view={view} close={close} reopen={open} />)
  }
  return {
    open: (page, chosen) => { open(page, chosen) },
    Step({ complete }) {
      const status = useSyncExternalStore(options.guide.subscribe, options.guide.getSnapshot)
      const { manual } = useSyncExternalStore(view.subscribe, view.getSnapshot)
      const [mine, setMine] = useState(false)
      const due = guideDue(status)
      const finish = useRef(complete)
      finish.current = complete
      useEffect(() => {
        let live = true
        void options.guide.begin().then(result => { if (!live) return; if (result) setMine(true); else finish.current() })
        return () => { live = false }
      }, [])
      useEffect(() => { if (mine && !due) finish.current() }, [mine, due])
      // One guide at a time: the one the user opened wins.
      return mine && due && !manual ? <Wizard {...options} view={view} close={close} reopen={open} /> : null
    },
    dispose() { root?.unmount(); root = undefined; host?.remove(); host = undefined },
  }
}

interface WizardProps extends FirstRunOptions {
  view: Readable<FirstRunView> & { set(value: FirstRunView): void }
  close(end: 'finished' | 'skipped'): void
  reopen(page: Page, chosen: readonly ChatProvider[], problem?: FirstRunView['tryProblem']): void
}

function Wizard({ t, state: stateStore, connector, agentsCounted, change, composer, view: viewStore, close, reopen }: WizardProps) {
  const view = useSyncExternalStore(viewStore.subscribe, viewStore.getSnapshot)
  const state = useSyncExternalStore(stateStore.subscribe, stateStore.getSnapshot)
  const connection = useSyncExternalStore(connector.subscribe, connector.getSnapshot)
  const [opening, setOpening] = useState(false)
  const { page, chosen } = view
  const patch = (value: Partial<FirstRunView>) => { viewStore.set({ ...viewStore.getSnapshot(), ...value }) }
  // The dialog lives beside the app root; keep keyboard and screen readers out of what it covers.
  useLayoutEffect(() => {
    const app = document.getElementById('root')
    if (!app || app.inert) return
    app.inert = true
    return () => { app.inert = false }
  }, [])
  // The dialog reports Escape and a click beside it alike. Only Escape ends the guide: that click may just
  // be the one that brings this window back from the browser.
  const escaping = useRef(false)
  useLayoutEffect(() => {
    const note = (event: Event) => { escaping.current = event instanceof KeyboardEvent && event.key === 'Escape' }
    document.addEventListener('keydown', note, true)
    document.addEventListener('click', note, true)
    return () => { document.removeEventListener('keydown', note, true); document.removeEventListener('click', note, true) }
  }, [])
  const pages: readonly Page[] = hostSourceLoaded(HOST_GROUPS.conversations!.source, state.loadedSources) ? ['sources', 'connect', 'try'] : ['sources', 'try']
  const index = Math.max(0, pages.indexOf(page))
  const next = () => { patch({ page: pages[Math.min(index + 1, pages.length - 1)]!, tryProblem: undefined }) }

  // A platform stays "connected" from an earlier session only while the parts it needs still work.
  const broken = state.health !== undefined && (!state.health.version || !state.health.opencliCompatible)
  const isConnected = (provider: ChatProvider) => connection.platforms[provider]?.phase === 'connected'
    || (!chosen.includes(provider) && !broken && state.settings.enabledProviders.includes(provider))
  const attempted = Boolean(connection.problem) || Object.keys(connection.platforms).length > 0
  const untried = connection.problem ? [] : chosen.filter(provider => !connection.platforms[provider])

  const openMenu = async () => {
    setOpening(true)
    patch({ tryProblem: undefined })
    const target = await composer().catch(() => undefined)
    setOpening(false)
    if (!target) { patch({ tryProblem: 'firstRun.noProject' }); return }
    // The composer accepts focus only after the dialog has gone.
    close('finished')
    if (!await target.openMenu().catch(() => false)) reopen('try', [], 'firstRun.refused')
  }
  const primary = page === 'try' ? { label: t('firstRun.openMenu'), run: () => { void openMenu() } }
    : page === 'connect' && untried.length > 0 && !connection.running ? { label: t('firstRun.connect'), run: () => { void connector.connect(chosen) } }
      : page === 'connect' && !attempted ? { label: t('firstRun.later'), run: next }
        : { label: t('firstRun.continue'), run: next }
  const title = t(page === 'sources' ? 'firstRun.sourcesTitle' : page === 'connect' ? 'firstRun.connectTitle' : 'firstRun.tryTitle')
  const dismiss = () => { if (escaping.current) close('skipped') }
  return <Modal open headless title={title} className="dsh_ref_first_run" onClose={dismiss}>
    <header><h2>{title}</h2><button type="button" className="dsh_ref_first_run_skip" onClick={() => { close('skipped') }}>{t('firstRun.skip')}</button></header>
    <div className="dsh_ref_first_run_body">
      {page === 'sources' && <SourcesPage state={state} agentsCounted={agentsCounted} change={change} t={t} />}
      {page === 'connect' && <ConnectPage state={state} connector={connector} chosen={chosen} isConnected={isConnected} choose={value => { patch({ chosen: value }) }} t={t} />}
      {page === 'try' && <>
        <p>{t('firstRun.tryDetail')}</p>
        {view.tryProblem && <p className="dsh_ref_first_run_error" role="alert">{t(view.tryProblem)}</p>}
      </>}
    </div>
    <footer>
      <span className="dsh_ref_first_run_dots" role="img" aria-label={t('firstRun.progress', { page: index + 1, pages: pages.length })}>
        {pages.map(item => <i key={item} className={item === page ? 'is_current' : ''} />)}</span>
      <Button variant="primary" type="button" data-modal-autofocus disabled={opening} onClick={primary.run}>{primary.label}</Button>
    </footer>
  </Modal>
}

function SourcesPage({ state, agentsCounted, change, t }: Pick<FirstRunOptions, 'agentsCounted' | 'change' | 't'> & { state: SettingsSnapshot }) {
  const [counted, setCounted] = useState(state.agentStats !== undefined)
  const [saveFailed, setSaveFailed] = useState(false)
  // An Agent that is switched off is not scanned again; keep its row so it can be switched back on.
  const found = useRef(new Map<LocalAgent, number>())
  for (const row of state.agentStats ?? []) if (row.conversations > 0) found.current.set(row.agent, row.conversations)
  useEffect(() => {
    let live = true
    void agentsCounted().catch(() => undefined).then(() => { if (live) setCounted(true) })
    return () => { live = false }
  }, [agentsCounted])
  const picker = state.settings.picker ?? defaultPickerSettings()
  const agents = hostSourceLoaded(HOST_GROUPS.agents!.source, state.loadedSources) ? ALL_LOCAL_AGENTS.filter(agent => found.current.has(agent)) : []
  const save = (edit: (settings: SettingsRecord) => SettingsRecord) => {
    setSaveFailed(false)
    void change(edit).catch(() => { setSaveFailed(true) })
  }
  const setAgent = (agent: LocalAgent, on: boolean) => {
    save(settings => {
      const current = settings.picker ?? defaultPickerSettings()
      return {
        ...settings,
        enabledAgents: on ? [...new Set([...settings.enabledAgents, agent])] : settings.enabledAgents.filter(item => item !== agent),
        ...(on && !current.agents.enabled ? { picker: { ...current, agents: { ...current.agents, enabled: true } } } : {}),
      }
    })
  }
  const setFiles = (on: boolean) => {
    save(settings => {
      const current = settings.picker ?? defaultPickerSettings()
      return { ...settings, picker: { ...current, files: { ...current.files, enabled: on } } }
    })
  }
  if (agents.length === 0 && !counted) return <p role="status">{t('firstRun.loadingAgents')}</p>
  return <>
    <ul className="dsh_ref_first_run_rows">
      {agents.map(agent => <li key={agent}><AgentLogo agent={agent} size={18} /><b>{LOCAL_AGENT_LABEL[agent]}</b><span>{found.current.get(agent)!.toLocaleString()}</span>
        <Switch checked={picker.agents.enabled && state.settings.enabledAgents.includes(agent)} label={LOCAL_AGENT_LABEL[agent]} onChange={on => { setAgent(agent, on) }} /></li>)}
      {agents.length === 0 && <li><PickerSourceLogo kind="file" size={18} /><b>{t('firstRun.projectFiles')}</b>
        <Switch checked={picker.files.enabled} label={t('firstRun.projectFiles')} onChange={setFiles} /></li>}
    </ul>
    {saveFailed && <p className="dsh_ref_first_run_error" role="alert">{t('firstRun.saveFailed')}</p>}
  </>
}

function ConnectPage({ state, connector, chosen, isConnected, choose, t }: {
  state: SettingsSnapshot; connector: ChatConnector; chosen: readonly ChatProvider[]
  isConnected(provider: ChatProvider): boolean; choose(value: readonly ChatProvider[]): void; t: T
}) {
  const connection = useSyncExternalStore(connector.subscribe, connector.getSnapshot)
  const { problem, running, platforms } = connection
  // The user comes back from the extension store: look again by ourselves.
  useEffect(() => {
    if (problem?.kind !== 'extension') return
    const look = () => { if (document.visibilityState === 'visible') void connector.recheck(chosen) }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look) }
  }, [connector, problem?.kind, chosen])
  const installs = chosen.length > 0 && !running && !problem && state.health !== undefined && !(state.health.version && state.health.extensionConnected)
  const retry = (providers: readonly ChatProvider[]) => { void connector.connect(providers) }
  return <>
    <div className="dsh_ref_first_run_platforms">{ALL_PROVIDERS.map(provider => {
      const connected = isConnected(provider)
      const selected = connected || chosen.includes(provider)
      return <button key={provider} type="button" aria-pressed={selected} disabled={connected || running} className={connected ? 'is_connected' : ''}
        onClick={() => { choose(chosen.includes(provider) ? chosen.filter(item => item !== provider) : [...chosen, provider]) }}>
        <ProviderLogo provider={provider} size={18} /><span>{PROVIDER_LABEL[provider]}</span>
        {connected && <i role="img" aria-label={t('firstRun.connected')}>✓</i>}</button>
    })}</div>
    {installs && <p>{t('firstRun.installs')}</p>}
    <div role="status" className="dsh_ref_first_run_status">
      {running && connection.stage && <p>{t(`settings.setupStep.${connection.stage}`)}</p>}
      {problem && <Trouble text={t(PROBLEM_TEXT[problem.kind])} error={problem.error} t={t}>
        {problem.kind === 'extension' && <LinkButton href={OPENCLI_EXTENSION_STORE_URL}>{t('settings.openExtensionStore')}</LinkButton>}
        {problem.kind === 'extension-version' && <LinkButton href={OPENCLI_RELEASES_URL}>{t('settings.openExtensionReleases')}</LinkButton>}
        <Button variant="outline" type="button" disabled={chosen.length === 0} onClick={() => { retry(chosen) }}>{t(problem.kind === 'opencli' || problem.kind === 'setup' ? 'firstRun.retry' : 'firstRun.recheck')}</Button>
      </Trouble>}
      {ALL_PROVIDERS.map(provider => {
        const row = platforms[provider]
        if (!row || row.phase === 'connected' || (row.phase === 'waiting' && connection.stage)) return null
        const name = PROVIDER_LABEL[provider]
        if (row.phase === 'waiting' || row.phase === 'reading') return <p key={provider}><b>{name}</b> {t(row.phase === 'waiting' ? 'firstRun.waiting' : 'firstRun.reading')}</p>
        return <Trouble key={provider} name={name} text={t(row.phase === 'signed-out' ? 'firstRun.signedOut' : 'firstRun.failed')} error={row.error} t={t}>
          {row.phase === 'signed-out' && <LinkButton href={SIGN_IN_URL[provider]} label={`${t('firstRun.signIn')} ${name}`}>{t('firstRun.signIn')}</LinkButton>}
          <Button variant="outline" type="button" aria-label={`${t('firstRun.retry')} ${name}`} onClick={() => { retry([provider]) }}>{t('firstRun.retry')}</Button>
        </Trouble>
      })}
    </div>
  </>
}

/** What went wrong, what to do, and the buttons to do it; the technical message stays folded. */
function Trouble({ name, text, error, children, t }: { name?: string; text: string; error?: string; children: ReactNode; t: T }) {
  return <div className="dsh_ref_first_run_trouble">
    <p>{name && <b>{name}</b>}{name && ' '}{text}</p>
    <div>{children}</div>
    {error && <details><summary>{t('firstRun.detail')}</summary><code>{error}</code></details>}
  </div>
}

/** A plain link, so no popup blocker can swallow it. */
function LinkButton({ href, label, children }: { href: string; label?: string; children: ReactNode }) {
  return <a className="dsh_ref_first_run_link" href={href} target="_blank" rel="noreferrer" aria-label={label}>{children}</a>
}
