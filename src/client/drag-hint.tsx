/** A handwritten nudge with an arrow into the menu; gone once the user has moved a group. */
import { HANDWRITING } from './handwriting.ts'
import type { T } from './settings-controls.tsx'

const DRAGGED = 'reference-anything:menu-dragged'
export function hasDragged(): boolean { try { return window.localStorage.getItem(DRAGGED) === '1' } catch { return false } }
export function rememberDragged(): void { try { window.localStorage.setItem(DRAGGED, '1') } catch { /* Hidden until the page is opened again. */ } }

export function DragHint({ t }: { t: T }) {
  const label = t('page.dragHint')
  const { width, path } = /\p{Script=Han}/u.test(label) ? HANDWRITING.zh : HANDWRITING.en
  return <svg className="dsh_ref_drag_hint" role="img" aria-label={label} width={width + 40} height="56" viewBox={`0 0 ${width + 40} 56`} fill="none">
    <path d={path} transform="translate(0 25) rotate(-3)" fill="currentColor" />
    <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" transform={`translate(${width} 0)`}><path d="M6 15c15-3 25 7 19 36" /><path d="M17.500 43.500c2.500 2.500 5 5 7.300 8.300c2.200-3.500 5-6 8.700-8" /></g>
  </svg>
}
