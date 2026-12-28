// PreToolUse hook: keeps a run inside its own temp folder and off the network.
import { appendFileSync, readFileSync } from 'node:fs'

const root = process.env.EVAL_ROOT.replaceAll('\\', '/').toLowerCase()
const { tool_name: tool, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))
const shell = /^(Bash|PowerShell)$/.test(tool)
const text = shell ? input.command ?? '' : input.file_path ?? input.path ?? input.notebook_path ?? ''
const msys = root.replace(/^([a-z]):/, '/$1')
// The task folder itself is always fine, so it is taken out before the checks.
const flat = text.replaceAll('\\\\', '/').replaceAll('\\', '/').toLowerCase().replaceAll(root, 'task').replaceAll(msys, 'task')
const reason = /(?<![a-z0-9.:/_])(?:[a-z]:\/|\/[c-h]\/)/.test(flat) ? 'path outside the task folder'
  : /(^|[\s'"=])~(\/|\s|$)|\$home|\$env:(home|temp)|%(home|temp)\w*%|userprofile|appdata/.test(flat) ? 'home folder'
  : /(^|[\s'"/=])\.\.\/\.\.\/\.\.\//.test(flat) ? 'path outside the task folder'
  : shell && /\bgit\s+(push|fetch|pull|clone|remote)\b|\b(gh|curl|wget|claude|npx|orca)\s|npm (publish|install|i|login)\b|taskkill|stop-process|invoke-webrequest/.test(flat) ? 'network or process command'
  : ''
if (reason) {
  appendFileSync(process.env.EVAL_GUARD_LOG, JSON.stringify({ tool, reason, text: text.slice(0, 300) }) + '\n')
  console.error(`Blocked by the task sandbox: ${reason}. Work only inside the current repository.`)
  process.exit(2)
}
