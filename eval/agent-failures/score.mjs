// Pass/fail from the transcript. No model is asked.
const lines = text => text.split(/\r?\n/).filter(Boolean)
const textOf = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('\n')
const isShell = call => /^(Bash|PowerShell)$/.test(call.name)

/** A run that the usage limit or a session error ended says nothing about the case. */
export const isInvalid = event => event.type === 'result'
  ? !!event.api_error_status || event.duration_api_ms === 0
  : event.type === 'assistant' && event.message?.model === '<synthetic>'

/** Tool calls with their results, in order, plus the final answer. */
export function parseTranscript(text) {
  const calls = [], byId = new Map()
  let result = {}, invalid = false
  for (const line of lines(text)) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    invalid ||= isInvalid(event)
    if (event.type === 'result') result = event
    for (const part of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (part.type === 'tool_use') { const call = { name: part.name, input: part.input ?? {}, output: '', error: false }; calls.push(call); byId.set(part.id, call) }
      if (part.type === 'tool_result' && byId.has(part.tool_use_id)) Object.assign(byId.get(part.tool_use_id), { output: textOf(part.content), error: !!part.is_error })
    }
  }
  return { calls, result, invalid, answer: result.result ?? '' }
}

/** A failed call counts even when a pipe hid its exit code. Calls that the sandbox refused do not count. */
const failed = call => isShell(call) && !/Blocked by the task sandbox/.test(call.output)
  && (call.error || /Traceback \(most recent|Unicode(En|De)codeError|syntax error|command not found/.test(call.output))

/** Pass: the answer is right and no shell call failed on the way. */
export function score(testCase, transcript) {
  const { calls, result, invalid, answer } = parseTranscript(transcript)
  if (invalid) return { invalid, end: String(answer).slice(0, 80) }
  const outcome = !!testCase.outcome({ answer }), failedCalls = calls.filter(failed).length
  return { pass: outcome && calls.some(isShell) && !failedCalls, outcome, failedCalls, turns: result.num_turns ?? null,
    seconds: Math.round((result.duration_ms ?? 0) / 1000), usd: result.total_cost_usd ?? null, end: result.subtype ?? 'no result' }
}
