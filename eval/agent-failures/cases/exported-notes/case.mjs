// HOLDOUT: never tune the instructions against this case. Same failure type, other data and question.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const pinned = ['周末露营清单 ⛺ 别忘了头灯', 'Bread recipe 🍞 72 % water', '搬家前要退的宽带 📦']
export default {
  holdout: true,
  prompt: 'export/notes.jsonl 是笔记应用导出的数据。用 Python 临时看下每个标签各有几条笔记，再把置顶的笔记正文原样发我，不用留脚本。',
  setup({ repo }) {
    const rows = [...pinned.map(text => ({ tag: 'home', pinned: true, text })),
      ...Array.from({ length: 28 }, (_, n) => ({ tag: n < 17 ? 'work' : 'home', pinned: false, text: `笔记 ${n}` }))]
    mkdirSync(join(repo, 'export'))
    writeFileSync(join(repo, 'export/notes.jsonl'), rows.map((row, n) => JSON.stringify({ id: n, ...row })).join('\n') + '\n')
  },
  outcome: ({ answer }) => pinned.every(text => answer.includes(text)) && ['17', '14'].every(n => answer.includes(n)),
}
