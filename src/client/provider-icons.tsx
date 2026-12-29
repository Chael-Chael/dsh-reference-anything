import { AGENT_ICON_MONO_URI } from './agent-icons.ts'
import * as ClaudeCode from '@lobehub/icons/es/ClaudeCode/components/Mono.js'
import * as Codex from '@lobehub/icons/es/Codex/components/Mono.js'
import * as Cursor from '@lobehub/icons/es/Cursor/components/Mono.js'
import * as GeminiCLI from '@lobehub/icons/es/GeminiCLI/components/Mono.js'
import * as Grok from '@lobehub/icons/es/Grok/components/Mono.js'
import * as HermesAgent from '@lobehub/icons/es/HermesAgent/components/Mono.js'
import * as Kimi from '@lobehub/icons/es/Kimi/components/Mono.js'
import * as OpenClaw from '@lobehub/icons/es/OpenClaw/components/Mono.js'
import * as OpenCode from '@lobehub/icons/es/OpenCode/components/Mono.js'
import * as Pi from '@lobehub/icons/es/Pi/components/Mono.js'
import * as Qoder from '@lobehub/icons/es/Qoder/components/Mono.js'
import * as XiaomiMiMo from '@lobehub/icons/es/XiaomiMiMo/components/Mono.js'
import * as ZAI from '@lobehub/icons/es/ZAI/components/Mono.js'
import { createIcon, KUBAI_ICONS, type KubaiIconName } from './vendor/kubai-icons/index.js'
import { createElement, type ComponentType, type ReactElement } from 'react'
import type { InputTriggerCandidate } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ChatProvider, LocalAgent } from '../wire.ts'

/** Paths are shared by Settings and the DOM projection used by @ candidates/chips. */
export const PROVIDER_ICON_PATH: Readonly<Record<ChatProvider, string>> = {
  qwen: 'M12.604 1.34c.393.69.784 1.382 1.174 2.075a.18.18 0 00.157.091h5.552c.174 0 .322.11.446.327l1.454 2.57c.19.337.24.478.024.837-.26.43-.513.864-.76 1.3l-.367.658c-.106.196-.223.28-.04.512l2.652 4.637c.172.301.111.494-.043.77-.437.785-.882 1.564-1.335 2.34-.159.272-.352.375-.68.37-.777-.016-1.552-.01-2.327.016a.099.099 0 00-.081.05 575.097 575.097 0 01-2.705 4.74c-.169.293-.38.363-.725.364-.997.003-2.002.004-3.017.002a.537.537 0 01-.465-.271l-1.335-2.323a.09.09 0 00-.083-.049H4.982c-.285.03-.553-.001-.805-.092l-1.603-2.77a.543.543 0 01-.002-.54l1.207-2.12a.198.198 0 000-.197 550.951 550.951 0 01-1.875-3.272l-.79-1.395c-.16-.31-.173-.496.095-.965.465-.813.927-1.625 1.387-2.436.132-.234.304-.334.584-.335a338.3 338.3 0 012.589-.001.124.124 0 00.107-.063l2.806-4.895a.488.488 0 01.422-.246c.524-.001 1.053 0 1.583-.006L11.704 1c.341-.003.724.032.9.34zm-3.432.403a.06.06 0 00-.052.03L6.254 6.788a.157.157 0 01-.135.078H3.253c-.056 0-.07.025-.041.074l5.81 10.156c.025.042.013.062-.034.063l-2.795.015a.218.218 0 00-.2.116l-1.32 2.31c-.044.078-.021.118.068.118l5.716.008c.046 0 .08.02.104.061l1.403 2.454c.046.081.092.082.139 0l5.006-8.76.783-1.382a.055.055 0 01.096 0l1.424 2.53a.122.122 0 00.107.062l2.763-.02a.04.04 0 00.035-.02.041.041 0 000-.04l-2.9-5.086a.108.108 0 010-.113l.293-.507 1.12-1.977c.024-.041.012-.062-.035-.062H9.2c-.059 0-.073-.026-.043-.077l1.434-2.505a.107.107 0 000-.114L9.225 1.774a.06.06 0 00-.053-.031zm6.29 8.02c.046 0 .058.02.034.06l-.832 1.465-2.613 4.585a.056.056 0 01-.05.029.058.058 0 01-.05-.029L8.498 9.841c-.02-.034-.01-.052.028-.054l.216-.012 6.722-.012z',
  qianwen: 'M12.604 1.34c.393.69.784 1.382 1.174 2.075a.18.18 0 00.157.091h5.552c.174 0 .322.11.446.327l1.454 2.57c.19.337.24.478.024.837-.26.43-.513.864-.76 1.3l-.367.658c-.106.196-.223.28-.04.512l2.652 4.637c.172.301.111.494-.043.77-.437.785-.882 1.564-1.335 2.34-.159.272-.352.375-.68.37-.777-.016-1.552-.01-2.327.016a.099.099 0 00-.081.05 575.097 575.097 0 01-2.705 4.74c-.169.293-.38.363-.725.364-.997.003-2.002.004-3.017.002a.537.537 0 01-.465-.271l-1.335-2.323a.09.09 0 00-.083-.049H4.982c-.285.03-.553-.001-.805-.092l-1.603-2.77a.543.543 0 01-.002-.54l1.207-2.12a.198.198 0 000-.197 550.951 550.951 0 01-1.875-3.272l-.79-1.395c-.16-.31-.173-.496.095-.965.465-.813.927-1.625 1.387-2.436.132-.234.304-.334.584-.335a338.3 338.3 0 012.589-.001.124.124 0 00.107-.063l2.806-4.895a.488.488 0 01.422-.246c.524-.001 1.053 0 1.583-.006L11.704 1c.341-.003.724.032.9.34zm-3.432.403a.06.06 0 00-.052.03L6.254 6.788a.157.157 0 01-.135.078H3.253c-.056 0-.07.025-.041.074l5.81 10.156c.025.042.013.062-.034.063l-2.795.015a.218.218 0 00-.2.116l-1.32 2.31c-.044.078-.021.118.068.118l5.716.008c.046 0 .08.02.104.061l1.403 2.454c.046.081.092.082.139 0l5.006-8.76.783-1.382a.055.055 0 01.096 0l1.424 2.53a.122.122 0 00.107.062l2.763-.02a.04.04 0 00.035-.02.041.041 0 000-.04l-2.9-5.086a.108.108 0 010-.113l.293-.507 1.12-1.977c.024-.041.012-.062-.035-.062H9.2c-.059 0-.073-.026-.043-.077l1.434-2.505a.107.107 0 000-.114L9.225 1.774a.06.06 0 00-.053-.031zm6.29 8.02c.046 0 .058.02.034.06l-.832 1.465-2.613 4.585a.056.056 0 01-.05.029.058.058 0 01-.05-.029L8.498 9.841c-.02-.034-.01-.052.028-.054l.216-.012 6.722-.012z',
  doubao: 'M5.31 15.756c.172-3.75 1.883-5.999 2.549-6.739-3.26 2.058-5.425 5.658-6.358 8.308v1.12C1.501 21.513 4.226 24 7.59 24a6.59 6.59 0 002.2-.375c.353-.12.7-.248 1.039-.378.913-.899 1.65-1.91 2.243-2.992-4.877 2.431-7.974.072-7.763-4.5l.002.001z M22.57 10.283c-1.212-.901-4.109-2.404-7.397-2.8.295 3.792.093 8.766-2.1 12.773a12.782 12.782 0 01-2.244 2.992c3.764-1.448 6.746-3.457 8.596-5.219 2.82-2.683 3.353-5.178 3.361-6.66a2.737 2.737 0 00-.216-1.084v-.002zM14.303 1.867C12.955.7 11.248 0 9.39 0 7.532 0 5.883.677 4.545 1.807 2.791 3.29 1.627 5.557 1.5 8.125v9.201c.932-2.65 3.097-6.25 6.357-8.307.5-.318 1.025-.595 1.569-.829 1.883-.801 3.878-.932 5.746-.706-.222-2.83-.718-5.002-.87-5.617h.001z M17.305 4.961a199.47 199.47 0 01-1.08-1.094c-.202-.213-.398-.419-.586-.622l-1.333-1.378c.151.615.648 2.786.869 5.617 3.288.395 6.185 1.898 7.396 2.8-1.306-1.275-3.475-3.487-5.266-5.323z',
  chatgpt: 'M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z',
  claude: 'M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z',
  gemini: 'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z',
  deepseek: 'M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z',
  // @lobehub/icons Grok Mono.
  grok: 'M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815',
  // @lobehub/icons Kimi Mono, kept as paths so the same mark works in React and projected DOM chips.
  kimi: 'M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0zM11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z',
}

// Private-use glyph markers are rendered by the plugin projection CSS.
type InputTriggerCandidateIcon = string

export const PROVIDER_ICON_MARKER = {
  chatgpt: '\uE100', claude: '\uE101', gemini: '\uE102', deepseek: '\uE103', grok: '\uE104', kimi: '\uE105', qwen: '\uE160', qianwen: '\uE161', doubao: '\uE162',
} as unknown as Readonly<Record<ChatProvider, InputTriggerCandidateIcon>>

export type PickerIconKind =
  | 'command' | 'skill' | 'session' | 'refresh' | 'agent' | 'drive' | 'goal' | 'plan' | 'feedback' | 'compact' | 'permission' | 'export' | 'paperclip' | 'model'
  | 'plugin' | 'import' | 'summary' | 'undo-2'
  | 'folder' | 'file' | 'image' | 'text' | 'code' | 'data'
  | 'archive' | 'spreadsheet' | 'audio' | 'video' | 'presentation' | 'font' | 'globe'

/** Private-use markers let the host's string-only icon API carry an SVG identity. */
export const PICKER_ICON_MARKER = {
  session: '\uE106', skill: '\uE107', command: '\uE108', folder: '\uE109', file: '\uE10A',
  image: '\uE10B', text: '\uE10C', code: '\uE10D', data: '\uE10E', archive: '\uE10F',
  spreadsheet: '\uE110', audio: '\uE111', video: '\uE112', presentation: '\uE113', font: '\uE114',
  refresh: '\uE115', agent: '\uE116', drive: '\uE117',
  goal: '\uE125', plan: '\uE126', feedback: '\uE127', compact: '\uE128', permission: '\uE129', export: '\uE12A', paperclip: '\uE12C', model: '\uE12D',
  plugin: '\uE12B',
  import: '\uE12E', summary: '\uE12F', 'undo-2': '\uE130', globe: '\uE163',
} as unknown as Readonly<Record<PickerIconKind, InputTriggerCandidateIcon>>
export const SESSION_ICON_MARKER = PICKER_ICON_MARKER.session
export const SKILL_ICON_MARKER = PICKER_ICON_MARKER.skill
export const COMMAND_ICON_MARKER = PICKER_ICON_MARKER.command
export const AGENT_ICON_MARKER = PICKER_ICON_MARKER.agent
export const DRIVE_ICON_MARKER = PICKER_ICON_MARKER.drive

export const LOCAL_AGENT_ICON_MARKER = {
  'claude-code': '\uE118', codex: '\uE119', cursor: '\uE11A', qoder: '\uE11B',
  openclaw: '\uE11C', kimi: '\uE11D', grokbuild: '\uE11E', hermes: '\uE11F',
  'gemini-cli': '\uE120', pi: '\uE121', opencode: '\uE122', mimocode: '\uE123', zcode: '\uE124',
  // Not E125: that is PICKER_ICON_MARKER.goal, and the icon projection matches by codepoint.
  chatgpt: '\uE144', omp: '\uE140', 'copilot-vscode': '\uE141', 'copilot-cli': '\uE142', doubao: '\uE143',
  codebuddy: '\uE145', codearts: '\uE146', opencowork: '\uE147', cherrystudio: '\uE148', jcode: '\uE149',
  reasonix: '\uE131', antigravity: '\uE132', kilocode: '\uE133', workbuddy: '\uE134',
  qwen: '\uE135', continue: '\uE136', cline: '\uE137', goose: '\uE138', dsh4: '\uE139',
  zed: '\uE13A', crush: '\uE13B', teleagent: '\uE13C', trae: '\uE13D', vibe: '\uE13E', dsh: '\uE13F',
} as unknown as Readonly<Partial<Record<LocalAgent, InputTriggerCandidateIcon>>>

type PickerIconNode = Readonly<{
  tag: 'path' | 'rect' | 'circle'
  attrs: Readonly<Record<string, string>>
}>

/**
 * Inline SVG path data used by non-provider entries in the @ picker.
 * Command entries mirror DeepSeek Harness's official UI primitives
 * (MIT-licensed): packages/client/ui-primitives/src/icons/index.tsx.
 */
export const PICKER_ICON_NODES = {
  // Lucide Import, Summary, Undo2 (ISC); see NOTICE.md.
  import: [
    { tag: 'path', attrs: { d: 'M12 3v12' } },
    { tag: 'path', attrs: { d: 'm8 11 4 4 4-4' } },
    { tag: 'path', attrs: { d: 'M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4' } },
  ],
  summary: [
    { tag: 'path', attrs: { d: 'M15 4H7' } },
    { tag: 'path', attrs: { d: 'm18 16 3 3-3 3' } },
    { tag: 'path', attrs: { d: 'M3 4v13a2 2 0 0 0 2 2h16' } },
    { tag: 'path', attrs: { d: 'M7 14h7' } },
    { tag: 'path', attrs: { d: 'M7 9h12' } },
  ],
  'undo-2': [
    { tag: 'path', attrs: { d: 'M9 14 4 9l5-5' } },
    { tag: 'path', attrs: { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' } },
  ],
  // Command
  command: [{ tag: 'path', attrs: { d: 'M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3' } }],
  // ScrollText
  skill: [
    { tag: 'path', attrs: { d: 'M15 12h-5' } }, { tag: 'path', attrs: { d: 'M15 8h-5' } },
    { tag: 'path', attrs: { d: 'M19 17V5a2 2 0 0 0-2-2H4' } },
    { tag: 'path', attrs: { d: 'M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3' } },
  ],
  // MessageCircle
  session: [{ tag: 'path', attrs: { d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z' } }],
  // Bot — another assistant's transcript, kept visually distinct from the
  // MessageCircle that marks DSH's own sessions.
  agent: [
    { tag: 'path', attrs: { d: 'M12 8V4H8' } },
    { tag: 'rect', attrs: { width: '16', height: '12', x: '4', y: '8', rx: '2' } },
    { tag: 'path', attrs: { d: 'M2 14h2' } }, { tag: 'path', attrs: { d: 'M20 14h2' } },
    { tag: 'path', attrs: { d: 'M15 13v2' } }, { tag: 'path', attrs: { d: 'M9 13v2' } },
  ],
  // Cloud — a file that lives on someone's drive rather than on this machine,
  // so neither the workspace File nor the local Bot mark would be honest.
  drive: [{ tag: 'path', attrs: { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' } }],
  // RefreshCcw
  refresh: [
    { tag: 'path', attrs: { d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' } },
    { tag: 'path', attrs: { d: 'M3 3v5h5' } },
    { tag: 'path', attrs: { d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' } },
    { tag: 'path', attrs: { d: 'M16 16h5v5' } },
  ],
  paperclip: [{ tag: 'path', attrs: { d: 'M12.75 4.5V9.5C12.75 10.7598 12.2496 11.968 11.3588 12.8588C10.468 13.7496 9.25978 14.25 8 14.25C6.74022 14.25 5.53204 13.7496 4.64124 12.8588C3.75045 11.968 3.25 10.7598 3.25 9.5V5C3.25 4.13805 3.59241 3.3114 4.2019 2.7019C4.8114 2.09241 5.63805 1.75 6.5 1.75C7.36195 1.75 8.1886 2.09241 8.7981 2.7019C9.40759 3.3114 9.75 4.13805 9.75 5V9.5C9.75 9.96413 9.56563 10.4092 9.23744 10.7374C8.90925 11.0656 8.46413 11.25 8 11.25C7.53587 11.25 7.09075 11.0656 6.76256 10.7374C6.43437 10.4092 6.25 9.96413 6.25 9.5V5.5' } }],
  goal: [
    { tag: 'path', attrs: { d: 'M14.5001 8C14.5 9.28552 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.29982 14.4968 7.99295 14.6255 6.73212 14.3747C5.4713 14.124 4.31314 13.505 3.4041 12.596C2.49514 11.687 1.87614 10.5288 1.62537 9.26798C1.37459 8.00716 1.50331 6.70028 1.99525 5.51261C2.48719 4.32494 3.32025 3.30981 4.3891 2.59557C5.45795 1.88134 6.71458 1.50008 8.0001 1.5' } },
    { tag: 'path', attrs: { d: 'M11.5 8C11.5001 8.69227 11.2948 9.36901 10.9102 9.94463C10.5257 10.5202 9.97901 10.9689 9.33944 11.2338C8.69986 11.4987 7.99609 11.5681 7.31712 11.433C6.63816 11.2979 6.01449 10.9645 5.52501 10.475C5.03548 9.98552 4.70209 9.36185 4.56702 8.68289C4.43195 8.00392 4.50127 7.30015 4.76619 6.66057C5.03112 6.021 5.47976 5.47436 6.05538 5.08978C6.631 4.70519 7.30774 4.49995 8.00001 4.5' } },
    { tag: 'path', attrs: { d: 'M8.00024 7.99976L11.2 4.80005' } },
    { tag: 'path', attrs: { d: 'M12.4719 5.62245C12.4246 5.66972 12.3569 5.69025 12.2913 5.67715L10.7814 5.37555C10.7022 5.35972 10.6402 5.29781 10.6244 5.2186L10.3228 3.70866C10.3097 3.6431 10.3302 3.57533 10.3775 3.52806L12.1826 1.723C12.2863 1.61929 12.4627 1.65879 12.5122 1.79684L12.9271 2.95225C12.9472 3.00847 12.9915 3.05272 13.0477 3.07291L14.2031 3.48774C14.3412 3.5373 14.3807 3.71368 14.277 3.81739L12.4719 5.62245Z' } },
  ],
  feedback: [
    { tag: 'path', attrs: { d: 'M4.74024 9.11029L1.82882 7.79865L12.9665 2.60943L12.3914 13.1388L6.12677 9.83657' } },
    { tag: 'path', attrs: { d: 'M8.44336 11.0825L6.2832 13.2843V9.86772L12.972 2.78748' } },
  ],
  plan: [
    { tag: 'path', attrs: { d: 'M4.9375 5.90295H11.0625' } }, { tag: 'path', attrs: { d: 'M4.9375 9.02991H8.27841' } },
    { tag: 'path', attrs: { d: 'M12.5 1.32617C13.3039 1.32617 14 1.95171 14 2.77637V7.61328L13 8.68164V2.77637C13 2.55186 12.8007 2.32617 12.5 2.32617H3.5C3.1993 2.32617 3 2.55186 3 2.77637V13.2246C3.00044 13.4489 3.19963 13.6738 3.5 13.6738H8.32812L7.39258 14.6738H3.5C2.69637 14.6738 2.00042 14.0489 2 13.2246V2.77637C2 1.95171 2.69613 1.32617 3.5 1.32617H12.5Z', fill: 'currentColor', stroke: 'none' } },
    { tag: 'path', attrs: { d: 'M8.97212 14.3693C9.17511 14.5723 9.37811 14.7753 9.5811 14.9783C9.67012 14.8953 9.75914 14.8123 9.84815 14.7293C11.4505 13.2352 13.0528 11.7411 14.6551 10.247C14.7441 10.164 14.8331 10.081 14.9221 9.99803C14.5989 9.6748 14.2756 9.35157 13.9524 9.02834C13.8694 9.11736 13.7864 9.20637 13.7034 9.29539C12.2093 10.8977 10.7152 12.5 9.22113 14.1023C9.13813 14.1913 9.05513 14.2803 8.97212 14.3693Z', fill: 'currentColor', stroke: 'none' } }
  ],
  permission: [
    { tag: 'path', attrs: { d: 'M6.59624 2.14853C7.50155 1.80917 8.49914 1.80919 9.40444 2.14859L13.9245 3.84317V7.11961C13.9245 11.6089 10.5565 13.5975 8.00035 14.5779C5.44423 13.5975 2.07544 11.6089 2.07544 7.11961V3.84317L6.59624 2.14853Z' } },
    { tag: 'path', attrs: { d: 'M8 4.39209V9.89209' } }, { tag: 'path', attrs: { d: 'M8 10.8081V11.8081' } },
  ],
  compact: [{ tag: 'circle', attrs: { cx: '8', cy: '8', r: '6.5', opacity: '0.35' } }, { tag: 'path', attrs: { d: 'M8 1.5A6.5 6.5 0 0 1 14.5 8' } }],
  export: [
    { tag: 'path', attrs: { d: 'M8 1.95317V10.0469' } },
    { tag: 'path', attrs: { d: 'M4.25 6.29688L8 10.0469L11.75 6.29688' } },
    { tag: 'path', attrs: { d: 'M1.5 10.0469V13.158C1.5 13.3937 1.60536 13.6198 1.79289 13.7865C1.98043 13.9532 2.23478 14.0469 2.5 14.0469H13.5C13.7652 14.0469 14.0196 13.9532 14.2071 13.7865 14.3946 13.6198 14.5 13.3937 14.5 13.158V10.0469' } },
  ],
  model: [
    { tag: 'path', attrs: { d: 'M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z' } },
    { tag: 'path', attrs: { d: 'M2 3.80371V11.7848' } }, { tag: 'path', attrs: { d: 'M14 3.80371V11.7848' } },
    { tag: 'path', attrs: { d: 'M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396' } },
    { tag: 'path', attrs: { d: 'M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847' } },
  ],
  // FolderClosed
  folder: [
    { tag: 'path', attrs: { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' } },
    { tag: 'path', attrs: { d: 'M2 10h20' } },
  ],
  // File
  file: [
    { tag: 'path', attrs: { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } },
  ],
  // Image
  image: [
    { tag: 'rect', attrs: { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' } },
    { tag: 'circle', attrs: { cx: '9', cy: '9', r: '2' } },
    { tag: 'path', attrs: { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' } },
  ],
  // FileText
  text: [
    { tag: 'path', attrs: { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } }, { tag: 'path', attrs: { d: 'M10 9H8' } },
    { tag: 'path', attrs: { d: 'M16 13H8' } }, { tag: 'path', attrs: { d: 'M16 17H8' } },
  ],
  // FileCode2
  code: [
    { tag: 'path', attrs: { d: 'M4 12.15V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-3.35' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } }, { tag: 'path', attrs: { d: 'm5 16-3 3 3 3' } },
    { tag: 'path', attrs: { d: 'm9 22 3-3-3-3' } },
  ],
  // FileJson2
  data: [
    { tag: 'path', attrs: { d: 'M14 22h4a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v6' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } },
    { tag: 'path', attrs: { d: 'M5 14a1 1 0 0 0-1 1v2a1 1 0 0 1-1 1 1 1 0 0 1 1 1v2a1 1 0 0 0 1 1' } },
    { tag: 'path', attrs: { d: 'M9 22a1 1 0 0 0 1-1v-2a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-2a1 1 0 0 0-1-1' } },
  ],
  // FileArchive
  archive: [
    { tag: 'path', attrs: { d: 'M13.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v11.5' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } }, { tag: 'path', attrs: { d: 'M8 12v-1' } },
    { tag: 'path', attrs: { d: 'M8 18v-2' } }, { tag: 'path', attrs: { d: 'M8 7V6' } },
    { tag: 'circle', attrs: { cx: '8', cy: '20', r: '2' } },
  ],
  // FileSpreadsheet
  spreadsheet: [
    { tag: 'path', attrs: { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } }, { tag: 'path', attrs: { d: 'M8 13h2' } },
    { tag: 'path', attrs: { d: 'M14 13h2' } }, { tag: 'path', attrs: { d: 'M8 17h2' } },
    { tag: 'path', attrs: { d: 'M14 17h2' } },
  ],
  // FileAudio
  audio: [
    { tag: 'path', attrs: { d: 'M4 6.835V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-.343' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } },
    { tag: 'path', attrs: { d: 'M2 19a2 2 0 0 1 4 0v1a2 2 0 0 1-4 0v-4a6 6 0 0 1 12 0v4a2 2 0 0 1-4 0v-1a2 2 0 0 1 4 0' } },
  ],
  // FileVideo
  video: [
    { tag: 'path', attrs: { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } },
    { tag: 'path', attrs: { d: 'M15.033 13.44a.647.647 0 0 1 0 1.12l-4.065 2.352a.645.645 0 0 1-.968-.56v-4.704a.645.645 0 0 1 .967-.56z' } },
  ],
  // Presentation
  presentation: [
    { tag: 'path', attrs: { d: 'M2 3h20' } }, { tag: 'path', attrs: { d: 'M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3' } },
    { tag: 'path', attrs: { d: 'm7 21 5-5 5 5' } },
  ],
  // FileType2
  font: [
    { tag: 'path', attrs: { d: 'M12 22h6a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v6' } },
    { tag: 'path', attrs: { d: 'M14 2v5a1 1 0 0 0 1 1h5' } },
    { tag: 'path', attrs: { d: 'M3 16v-1.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 .5.5V16' } },
    { tag: 'path', attrs: { d: 'M6 22h2' } }, { tag: 'path', attrs: { d: 'M7 14v8' } },
  ],
  // Globe (Lucide)
  globe: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
    { tag: 'path', attrs: { d: 'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20' } },
    { tag: 'path', attrs: { d: 'M2 12h20' } },
  ],
  // ToyBrick (Lucide)
  plugin: [
    { tag: 'rect', attrs: { width: '18', height: '12', x: '3', y: '8', rx: '1' } },
    { tag: 'path', attrs: { d: 'M10 8V5c0-.6-.4-1-1-1H6a1 1 0 0 0-1 1v3' } },
    { tag: 'path', attrs: { d: 'M19 8V5c0-.6-.4-1-1-1h-3a1 1 0 0 0-1 1v3' } },
  ],
} as const satisfies Readonly<Record<PickerIconKind, readonly PickerIconNode[]>>

/** Regular weight used by the existing picker icons. */
export const PICKER_ICON_STROKE_WIDTH = 2
/** The newly imported Harness command artwork keeps its official 1px weight. */
export const PICKER_OFFICIAL_COMMAND_STROKE_WIDTH = 1
export const PICKER_OFFICIAL_COMMAND_KINDS: ReadonlySet<PickerIconKind> = new Set(['paperclip', 'goal', 'plan', 'feedback', 'compact', 'permission', 'model', 'export'])

/** The Harness command artwork is authored on a 16px canvas. */
export const PICKER_ICON_VIEWBOX: Readonly<Partial<Record<PickerIconKind, string>>> = {
  paperclip: '0 0 16 16', goal: '0 0 16 16', plan: '0 0 16 16', feedback: '0 0 16 16',
  compact: '0 0 16 16', permission: '0 0 16 16', model: '0 0 16 16', export: '0 0 16 16',
}

export function ProviderLogo({ provider, size = 22 }: { provider: ChatProvider; size?: number }) {
  return <svg fill="currentColor" fillRule="evenodd" width={size} height={size} viewBox="0 0 24 24" aria-hidden><path d={PROVIDER_ICON_PATH[provider]} /></svg>
}

/** Non-provider kinds drawn with Kubai Icons (animated on hover of the nearest [data-kubai-trigger]). Others stay Lucide. */
export const KUBAI_PICKER_ICON: Readonly<Partial<Record<PickerIconKind | 'lock' | 'whale', KubaiIconName>>> = {
  folder: 'folder', file: 'file', image: 'file-image', text: 'file-text', code: 'file-code', data: 'database',
  archive: 'file-archive', spreadsheet: 'file-spreadsheet', audio: 'file-audio', video: 'file-video', presentation: 'presentation',
  command: 'command', paperclip: 'paperclip', export: 'export', import: 'import', 'undo-2': 'undo',
  session: 'message-circle', skill: 'scroll', agent: 'bot', drive: 'cloud', refresh: 'sync', plugin: 'puzzle', globe: 'globe',
  goal: 'target', plan: 'list-checks', feedback: 'message-square', permission: 'shield', model: 'cpu', lock: 'lock', whale: 'whale', compact: 'loader',
}

/** Kubai icons derive every shade from one accent; use the DSH business blue. */
export const KUBAI_COLOR_PRESETS = ['#4176e6', '#8b5cf6', '#e84393', '#f2711c', '#22c55e', '#2b2d33'] as const
let kubaiIconColor = '#4176e6'
/** Current Kubai main colour; live icons follow the CSS variable, this feeds baked frames. */
export function setKubaiIconColor(color: string): void { kubaiIconColor = color }
export function getKubaiIconColor(): string { return kubaiIconColor }
/** "multi": each icon name gets a stable colour from the preset palette (black excluded). */
const KUBAI_MULTI_PALETTE = KUBAI_COLOR_PRESETS.slice(0, 5)
export function kubaiColorForName(name: string): string {
  if (kubaiIconColor !== 'multi') return kubaiIconColor
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return KUBAI_MULTI_PALETTE[hash % KUBAI_MULTI_PALETTE.length]!
}
/** Recolour already-mounted icons; single colours are also enforced by CSS. */
export function recolorKubaiIcons(root: ParentNode = document): void {
  for (const svg of Array.from(root.querySelectorAll<SVGElement>('svg.kubai-icon'))) {
    const name = Array.from(svg.classList).find(c => c.startsWith('kubai-icon-'))?.slice('kubai-icon-'.length)
    if (name !== undefined) svg.style.color = kubaiColorForName(name)
  }
}

export function createKubaiIcon(kind: PickerIconKind | 'lock' | 'whale', size = 16): SVGSVGElement | undefined {
  const name = KUBAI_PICKER_ICON[kind]
  return name === undefined ? undefined : createIcon(KUBAI_ICONS[name], { size, color: kubaiColorForName(name), trigger: 'parent' })
}

function KubaiLogo({ kind, size }: { kind: PickerIconKind | 'lock' | 'whale'; size: number }) {
  return <span className="dsh_ref_kubai_icon" aria-hidden ref={node => { if (node !== null && node.firstChild === null) { const icon = createKubaiIcon(kind, size); if (icon) node.append(icon) } }} />
}

/** Mounts both styles and lets the root attribute pick one; `look` mounts that style only. */
export function PickerSourceLogo({ kind, size = 18, look }: { kind: PickerIconKind | 'lock' | 'whale'; size?: number; look?: 'minimal' | 'vivid' }) {
  if (look === 'vivid') return <KubaiLogo kind={kind} size={size} />
  const kubai = look === 'minimal' || KUBAI_PICKER_ICON[kind] === undefined ? null : <KubaiLogo kind={kind} size={size} />
  if (kind === 'whale') return <>{kubai}<span className="dsh_ref_lucide_alt" style={{ display: 'inline-flex' }}><ProviderLogo provider="deepseek" size={size} /></span></>
  if (kind === 'lock') return <>{kubai}<svg className="dsh_ref_lucide_alt" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/><path d="M8 10v1.5"/></svg></>
  const nodes = PICKER_ICON_NODES[kind] ?? PICKER_ICON_NODES.agent
  return <>{kubai}<svg className={kubai === null ? undefined : 'dsh_ref_lucide_alt'} width={size} height={size} viewBox={PICKER_ICON_VIEWBOX[kind] ?? '0 0 24 24'} fill="none" stroke="currentColor" strokeWidth={PICKER_ICON_STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{nodes.map((node, index) => { const Tag = node.tag; return <Tag key={index} {...node.attrs} /> })}</svg></>
}

const AGENT_LOGO = {
  'claude-code': ClaudeCode.default, codex: Codex.default, cursor: Cursor.default, qoder: Qoder.default,
  openclaw: OpenClaw.default, kimi: Kimi.default, grokbuild: Grok.default, hermes: HermesAgent.default,
  'gemini-cli': GeminiCLI.default, pi: Pi.default, opencode: OpenCode.default,
  mimocode: XiaomiMiMo.default, zcode: ZAI.default,
} as const

type MemoLogo = ComponentType<{ 'aria-hidden'?: boolean }> & { type: (props: { 'aria-hidden'?: boolean }) => ReactElement }

export function agentLogoElement(agent: LocalAgent): ReactElement | undefined {
  if (agent === 'chatgpt') return ProviderLogo({ provider: 'chatgpt' })
  const Logo = AGENT_LOGO[agent as keyof typeof AGENT_LOGO] as unknown as ComponentType<{ 'aria-hidden'?: boolean }> | undefined
  return Logo ? (Logo as MemoLogo).type({ 'aria-hidden': true }) : undefined
}


export function AgentLogo({ agent, size = 22 }: { agent: LocalAgent; size?: number }) {
  return <img className="dsh_ref_agent_logo" src={AGENT_ICON_MONO_URI[agent]} width={size} height={size} alt="" aria-hidden />
}

/** RC2 accepts icon components; keep the existing projection markers in a node. */
const candidateIcons = new Map<string, NonNullable<InputTriggerCandidate['icon']>>()
export function candidateIcon(marker: string): NonNullable<InputTriggerCandidate['icon']> {
  const cached = candidateIcons.get(marker)
  if (cached) return cached
  const icon = marker as unknown as NonNullable<InputTriggerCandidate['icon']>
  candidateIcons.set(marker, icon)
  return icon
}
