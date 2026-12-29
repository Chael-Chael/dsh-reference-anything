import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({ Button: ({ children, ...props }: any) => createElement('button', props, children), Switch: () => createElement('button', { role: 'switch' }), Checkbox: () => null, Input: () => null, Menu: () => null }))
import { syncStatusSchema } from '../src/contract.ts'
import { PlatformRow } from '../src/client/settings-sources.tsx'

const props = { provider: 'chatgpt' as const, busy: true, enabled: true, onEnabled() {}, onSync() {}, onClear() {}, t: ((key: string) => key) as any }
describe('platform row progress', () => {
  it('does not show progress for a source outside the current job', () => {
    expect(renderToStaticMarkup(<PlatformRow {...props} />)).not.toContain('role="progressbar"')
  })
  it('uses the source counts for determinate progress', () => {
    const html = renderToStaticMarkup(<PlatformRow {...props} progress={{ provider: 'chatgpt', phase: 'syncing', completed: 25, total: 100 }} />)
    expect(html).toContain('width:25%')
    expect(html).toContain('aria-valuenow="25"')
  })
  it('does not invent a percentage during listing', () => {
    const html = renderToStaticMarkup(<PlatformRow {...props} progress={{ provider: 'chatgpt', phase: 'listing', completed: 0, total: 0 }} />)
    expect(html).toContain('is_listing')
    expect(html).not.toContain('aria-valuenow')
  })
  it('shows no bar once a source is complete and preserves failed progress', () => {
    const done = renderToStaticMarkup(<PlatformRow {...props} progress={{ provider: 'chatgpt', phase: 'complete', completed: 0, total: 0 }} />)
    expect(done).toContain('aria-valuenow="100"')
    expect(done).not.toContain('dsh_ref_platform_progress')
    const html = renderToStaticMarkup(<PlatformRow {...props} progress={{ provider: 'chatgpt', phase: 'failed', completed: 2, total: 10, error: 'sync error' }} />)
    expect(html).toContain('width:20%')
    expect(html).toContain('sync error')
  })
  it('does not show an incomplete listing as a finished one', () => {
    const progress = { provider: 'chatgpt', phase: 'partial', completed: 2, total: 2, error: 'list incomplete' } as const
    const html = renderToStaticMarkup(<PlatformRow {...props} progress={progress} />)
    expect(html).toContain('sync.partial')
    expect(html).not.toContain('sync.complete')
    expect(html).toContain('list incomplete')
    expect(syncStatusSchema.parse({ jobId: 'j', status: 'partial', providers: ['chatgpt'], completed: 2, total: 2, providerProgress: [progress] }).providerProgress[0]?.phase).toBe('partial')
  })
})
