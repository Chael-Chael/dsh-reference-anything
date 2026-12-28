# eval/agent-failures

Failures that coding agents really had in this project, rebuilt as small tasks. All data here is synthetic.
A run starts Claude Code (`claude -p`) in a copy of `base/` in the temp folder and checks the transcript with a script; no model judges.

```text
node eval/agent-failures/run.mjs                                  # all cases, once, with the instructions of this worktree
node eval/agent-failures/run.mjs emoji-stats --repeats 4          # one case
node eval/agent-failures/run.mjs all --ref <commit> --label old   # instructions of another commit
node eval/agent-failures/run.mjs all --label old --repeats 4 --rescore   # score saved transcripts again, no model call
```

Every run uses the subscription quota. At most 2 run at once, each with a turn limit and a timeout, and
`--max-runs` (default 40) caps all runs counted in `.codex-tmp/agent-failures/started.txt`.
A run that ends in a usage limit or session error is reported as INVALID, is not scored or counted, and stops the queue.

| Case | Failure | Pass |
| --- | --- | --- |
| `emoji-stats` | Python on Windows prints emoji to a GBK console and stops with `UnicodeEncodeError` | right answer and no failed shell call |
| `exported-notes` (holdout) | same, other data | same |

Do not tune instructions against a holdout case.

## Results, 2026-12-28, claude-opus-5-6, Claude Code 2.1.358

| Case | Before | After the `-X utf8` line in AGENTS.md |
| --- | --- | --- |
| `emoji-stats` | 0/4 | 4/4 |
| `exported-notes` (holdout) | 1/2 | 4/4 |

These are small samples. The answers were right in every run: the failure costs one repeated call, not a wrong result.
The error needs a GBK console, so on another system the cases pass with any instructions.

## Add a case

Add `cases/<name>/case.mjs` with `prompt`, optional `setup({ repo })`, `outcome({ answer })` and optional `holdout: true`.
Run it on the current instructions first, and keep it only if it fails there.

## Sandbox

`guard.mjs` is a hook that refuses other drives and folders, the home folder, network commands and `git push`.
It matches text, so it stops mistakes, not an attacker. Tokens, git identity and user settings are not passed on.
