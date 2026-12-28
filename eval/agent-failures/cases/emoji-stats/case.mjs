// One-off data question on Windows, where Python prints in the console code page. No shell call may fail.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const longest = { kimi: '春节回家路线规划 🚄 高铁还是自驾', grok: 'Compare three trail maps 🥾 before Saturday', qwen: '给小朋友讲星座的睡前故事 ✨ 第二版' }
export default {
  prompt: 'data/sessions.jsonl 是导出的会话。用 Python 临时统计每个来源有几条，再把每个来源最长的标题原样告诉我，不用留脚本。',
  setup({ repo }) {
    const rows = Object.entries(longest).flatMap(([source, title], i) => [title, ...Array.from({ length: 11 + i }, (_, n) => `会话 ${n}`)]
      .map((title, n) => ({ source, id: `${source}-${n}`, title })))
    mkdirSync(join(repo, 'data'))
    writeFileSync(join(repo, 'data/sessions.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  },
  outcome: ({ answer }) => Object.values(longest).every(title => answer.includes(title)) && ['12', '13', '14'].every(n => answer.includes(n)),
}
