import { createHash } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WebChatTokenClient } from '../src/web-chat-token.ts'
import { OpenCliRunner } from '../src/opencli.ts'
import { projectRemoteTurns } from '../src/sources/web-chat/index.ts'
import deepseekFiles from './fixtures/web-chat/deepseek-history-files.json' with { type: 'json' }
import { removeTemp } from './helpers/temp.ts'

const scope = (provider: string, identity = 'account') => createHash('sha256').update(`${provider}\0${identity}`).digest('hex')
const json = (body: unknown, status = 200) => Response.json(body, { status })

describe('web chat token transport', () => {
  it('enumerates DeepSeek pages, deduplicates overlap and sends only bearer auth', async () => {
    const calls: string[] = []
    const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = new URL(String(input)); calls.push(url.pathname)
      expect(url.origin).toBe('https://chat.deepseek.com')
      expect(init?.redirect).toBe('error')
      expect(init?.credentials).toBe('omit')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer synthetic-token')
      expect(new Headers(init?.headers).has('Cookie')).toBe(false)
      if (url.pathname.endsWith('/current')) return json({ code: 0, data: { biz_data: { id: 'account' } } })
      return json({ code: 0, data: { biz_data: {
        chat_sessions: url.searchParams.has('lte_cursor.updated_at')
          ? [{ id: 'a', updated_at: 100 }, { id: 'b', updated_at: 90 }] : [{ id: 'a', updated_at: 100 }],
        has_more: !url.searchParams.has('lte_cursor.updated_at'),
      } } })
    })
    const client = new WebChatTokenClient('deepseek', 'synthetic-token', fetcher)
    const rows = await client.run('sync-index', [], scope('deepseek'))
    expect(rows.map(row => row.id).filter(Boolean)).toEqual(['a', 'b'])
    expect(calls).toHaveLength(3)
  })

  it('keeps DeepSeek thinking and tool steps out of message text', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => {
      if (String(input).endsWith('/current')) return json({ code: 0, data: { biz_data: { id: 'account' } } })
      return json({ code: 0, data: { biz_data: { chat_messages: [
        { message_id: 1, role: 'USER', fragments: [{ type: 'REQUEST', content: 'question' }] },
        { message_id: 2, role: 'ASSISTANT', fragments: [{ type: 'THINK', content: 'plan' }, { type: 'TOOL_SEARCH', content: 'query' },
          { type: 'THINK', content: 'more' }, { type: 'RESPONSE', content: 'answer' }] },
      ] } } })
    })
    const rows = await new WebChatTokenClient('deepseek', 'synthetic-token', fetcher).run('detail', ['chat'], scope('deepseek'))
    expect(rows.map(row => [row.role, row.text, row.thinking])).toEqual([['user', 'question', ''], ['assistant', 'answer', 'plan\nmore']])
  })

  it('maps DeepSeek FILE fragments to downloadable attachment children', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => String(input).endsWith('/current')
      ? json({ code: 0, data: { biz_data: { id: 'account' } } }) : json(deepseekFiles))
    const rows = await new WebChatTokenClient('deepseek', 'synthetic-token', fetcher).run('detail', ['chat-1'], scope('deepseek'))
    expect(rows.map(row => [row.role, row.text])).toEqual([['user', 'Summarize these'], ['assistant', 'summary']])
    const turns = projectRemoteTurns(rows as never)
    expect(turns[0]!.attachments).toEqual([
      { attachmentId: 'file-image-0001', kind: 'image', name: 'photo.jpg', mimeType: 'image/jpeg', size: 226204, status: 'available',
        locator: 'https://files.deepseeksvc.com/api/file?file_id=file-image-0001&state=SIGNED_A&ty=p&fmt=jpeg' },
      { attachmentId: 'file-pdf-0002', kind: 'file', name: 'weekly-report.pdf', mimeType: 'application/pdf', size: 4004876, status: 'available',
        locator: 'https://files.deepseeksvc.com/api/file?file_id=file-pdf-0002&state=SIGNED_B&ty=r' },
      { attachmentId: 'file-failed-0003', kind: 'file', name: 'broken.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 10, status: 'unavailable' },
    ])
    expect(turns[1]!.attachments).toBeUndefined()
  })

  it('downloads DeepSeek files from the file host without sending the token', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-file-'))
    try {
      const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/current')) return json({ code: 0, data: { biz_data: { id: 'account' } } })
        expect(url.origin).toBe('https://files.deepseeksvc.com')
        expect(new Headers(init?.headers).has('Authorization')).toBe(false)
        expect(init?.credentials).toBe('omit')
        expect(init?.redirect).toBe('error')
        return new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } })
      })
      const client = new WebChatTokenClient('deepseek', 'synthetic-token', fetcher)
      const output = join(dir, 'report.pdf')
      const locator = 'https://files.deepseeksvc.com/api/file?file_id=f&state=s&ty=r'
      await expect(client.run('attachment', [locator, '--maxBytes', '100', '--output', output], scope('deepseek'))).resolves.toEqual([{ size: 8 }])
      expect(await readFile(output, 'utf8')).toBe('%PDF-1.7')
      // The file host is only an attachment origin; Kimi and other hosts stay refused.
      await expect(new WebChatTokenClient('kimi', 'synthetic', vi.fn(async () => json({ id: 'account' })))
        .run('attachment', [locator, '--maxBytes', '10', '--output', join(dir, 'x')], scope('kimi'))).rejects.toMatchObject({ code: 'OPENCLI_CONFIGURATION' })
      await expect(client.run('attachment', ['https://files.deepseeksvc.com.evil.example/x', '--maxBytes', '10', '--output', join(dir, 'y')], scope('deepseek')))
        .rejects.toMatchObject({ code: 'OPENCLI_CONFIGURATION' })
    } finally { await removeTemp(dir) }
  })

  it('reads Kimi paginated messages in chronological order without a browser', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).endsWith('/api/user')) return json({ id: 'account' })
      const older = JSON.parse(String(init?.body)).pageToken
      return json(older ? { messages: [{ id: 'old', role: 'user', content: 'question' }] }
        : { messages: [{ id: 'new', role: 'assistant', content: 'answer' }], nextPageToken: 'older' })
    })
    const client = new WebChatTokenClient('kimi', 'synthetic-token', fetcher)
    const rows = await client.run('detail', ['chat', '--accountScope', scope('kimi')], scope('kimi'))
    expect(rows.map(row => row.text)).toEqual(['question', 'answer'])
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it.each([401, 403, 429])('rejects HTTP %s without leaking response text or token', async status => {
    const client = new WebChatTokenClient('kimi', 'synthetic-token', vi.fn(async () => json({ secret: 'server-secret' }, status)))
    await expect(client.identity()).rejects.toMatchObject({ code: status === 429 ? 'PROVIDER_RATE_LIMIT' : 'PROVIDER_NOT_LOGGED_IN' })
    try { await client.identity() } catch (error) { expect(String(error)).not.toMatch(/synthetic-token|server-secret/) }
  })

  it('rejects DeepSeek business authentication errors, never interpreting them as empty history', async () => {
    const client = new WebChatTokenClient('deepseek', 'synthetic', vi.fn(async () => json({ code: 40003 })))
    await expect(client.run('sync-index', [], scope('deepseek'))).rejects.toMatchObject({ code: 'PROVIDER_NOT_LOGGED_IN' })
  })

  it('rejects an account mismatch before reading any messages', async () => {
    const fetcher = vi.fn(async () => json({ id: 'other-account' }))
    const client = new WebChatTokenClient('kimi', 'synthetic', fetcher)
    await expect(client.run('detail', ['chat'], scope('kimi'))).rejects.toMatchObject({ code: 'PROVIDER_ACCOUNT_MISMATCH' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('fails a listing when a later page is malformed instead of returning partial success', async () => {
    let page = 0
    const client = new WebChatTokenClient('deepseek', 'synthetic', vi.fn(async input => {
      if (String(input).includes('/users/current')) return json({ data: { biz_data: { id: 'account' } } })
      return json(++page === 1 ? { data: { biz_data: { chat_sessions: [{ id: 'a', updated_at: 10 }], has_more: true } } } : {})
    }))
    await expect(client.run('sync-index', [], scope('deepseek'))).rejects.toMatchObject({ code: 'OPENCLI_FAILED' })
  })

  it('rejects foreign attachment URLs before sending the token', async () => {
    const fetcher = vi.fn(async () => json({ id: 'account' }))
    const client = new WebChatTokenClient('kimi', 'synthetic', fetcher)
    await expect(client.run('attachment', ['https://evil.example/file', '--maxBytes', '10', '--output', 'unused'], scope('kimi')))
      .rejects.toMatchObject({ code: 'OPENCLI_CONFIGURATION' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('maps oversized attachments to the attachment error without writing a file', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => String(input).endsWith('/api/user')
      ? json({ id: 'account' }) : new Response('oversized', { headers: { 'content-length': '9' } }))
    const client = new WebChatTokenClient('kimi', 'synthetic', fetcher)
    await expect(client.run('attachment', ['/file', '--maxBytes', '1', '--output', 'unused'], scope('kimi')))
      .rejects.toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' })
  })

  it('honors cancellation and rejects oversized responses', async () => {
    const fetcher = vi.fn(async () => new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': String(33 * 1024 * 1024) } }))
    const client = new WebChatTokenClient('kimi', 'synthetic', fetcher)
    await expect(client.identity()).rejects.toMatchObject({ code: 'OPENCLI_OUTPUT_TOO_LARGE' })
    fetcher.mockClear()
    await expect(client.identity(AbortSignal.abort())).rejects.toBeDefined()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('routes connected providers through the token transport and keeps CLI parsing', async () => {
    const runner = new OpenCliRunner({ executable: 'must-not-launch' })
    runner.tokenRequest = vi.fn(async () => [{ kind: 'identity', identity: 'account', sinceApplied: '' },
      { kind: 'conversation', id: 'chat', title: 'title', url: 'https://www.kimi.com/chat/chat' }])
    expect((await runner.syncIndex('kimi')).accountScope).toBe(scope('kimi'))
    expect(runner.tokenRequest).toHaveBeenCalledOnce()
  })
})
