<script lang="ts">
import type { Question } from '@boogle/protocol'
import { fade } from 'svelte/transition'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { duration, pop } from './motion'

let { question, square }: { question: Question; square: boolean } = $props()

// A page can get you to click where a button is about to appear, so they wait a moment.
let ready = $state(false)
$effect(() => {
  void question.id
  ready = false
  const timer = setTimeout(() => (ready = true), 350)
  return () => clearTimeout(timer)
})
const answer = (button: number) => window.boogle.answerQuestion({ id: question.id, button })

/** The keyboard stays inside, and starts on the button that changes nothing. */
function modal(box: HTMLElement) {
  const buttons = () => [...box.querySelectorAll<HTMLElement>('button')]
  box.querySelector<HTMLElement>('.no')?.focus()
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') answer(0)
    if (e.key !== 'Tab') return
    e.preventDefault()
    const all = buttons()
    const at = all.indexOf(document.activeElement as HTMLElement)
    all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus()
  }
  box.addEventListener('keydown', keys)
  return { destroy: () => box.removeEventListener('keydown', keys) }
}
</script>

<div class="veil" class:square transition:fade={{ duration: duration(120) }}>
  {#key question.id}
    <div class="box" role="alertdialog" aria-modal="true" aria-labelledby="question" aria-describedby="detail" use:modal use:frost in:pop>
      <header><span class="badge" class:danger={question.buttons.some((b) => b.look === 'danger')}><Icon name={question.icon} size={18} /></span><strong id="question">{question.title}</strong></header>
      <p id="detail">{question.detail}</p>
      <div class="buttons" class:list={question.buttons.length > 3}>
        {#each question.buttons as { label, look }, i (i)}
          <button class={look} class:no={i === 0} disabled={i > 0 && !ready} onclick={() => answer(i)}>{label}</button>
        {/each}
      </div>
    </div>
  {/key}
</div>

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 16px;
    border-radius: 14px;
    background: color-mix(in srgb, var(--tint-solid) 55%, transparent);
    -webkit-app-region: no-drag;
  }
  .square {
    border-radius: 0;
  }
  .box {
    width: min(400px, 100%);
    max-height: 100%;
    box-sizing: border-box;
    padding: 18px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 16px;
    background-color: var(--tint-solid);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
  }
  header {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }
  .badge.danger {
    background: color-mix(in srgb, var(--danger) 18%, transparent);
    color: var(--danger);
  }
  strong {
    min-width: 0;
    font-size: 16px;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  p {
    margin: 12px 0 18px;
    color: var(--text-muted);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .list {
    flex-direction: column;
  }
  .list .no {
    order: 1;
    margin-top: 4px;
    background: none;
  }
  button {
    min-height: 34px;
    padding: 0 18px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    transition: background 0.12s;
  }
  button:hover {
    background: var(--surface-active);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .main {
    background: var(--accent);
    color: var(--tint-solid);
  }
  .main:hover {
    background: color-mix(in srgb, var(--accent) 85%, var(--text));
  }
  .buttons .danger {
    background: color-mix(in srgb, var(--danger) 26%, transparent);
  }
  .buttons .danger:hover {
    background: color-mix(in srgb, var(--danger) 42%, transparent);
  }
</style>
