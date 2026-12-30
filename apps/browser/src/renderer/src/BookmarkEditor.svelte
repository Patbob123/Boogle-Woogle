<script lang="ts">
import type { BookmarkEdit } from '@boogle/protocol'
import { frost } from './frost'
import { ui } from './ui.svelte'

let edit = $state<BookmarkEdit | null>(null)
let title = $state('')
let parent = $state<number | null>(null)
let name = $state<HTMLInputElement>()

const act = window.boogle.bookmarkAction

$effect(() =>
  window.boogle.onBookmarkEdit((e) => {
    save()
    edit = e
    title = e.title
    parent = e.parent
    ui.popover = 'bookmark'
  }),
)
$effect(() => {
  name?.focus()
  name?.select()
})
// Clicking elsewhere closes it too, and keeps what was typed.
$effect(() => {
  if (ui.popover !== 'bookmark') save()
})

function save() {
  if (edit) act({ type: 'save', id: edit.id, title, parent })
  edit = null
}
function close() {
  save()
  ui.popover = null
  act({ type: 'leave' })
}
function remove() {
  if (edit) act({ type: 'remove', id: edit.id })
  edit = null
  close()
}
function onkeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // As it was before the editor opened.
  edit = null
  close()
}
</script>

{#if ui.popover === 'bookmark' && edit}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <form use:frost
    class="pop"
    aria-label="Bookmark"
    onclick={(e) => e.stopPropagation()}
    onsubmit={(e) => {
      e.preventDefault()
      close()
    }}
    {onkeydown}
  >
    <strong>{edit.added ? 'Bookmark added' : edit.folder ? 'Edit folder' : 'Edit bookmark'}</strong>
    <label>Name <input bind:this={name} bind:value={title} maxlength="1000" placeholder={edit.folder ? edit.title : 'No name, just the icon'} spellcheck="false" /></label>
    <label>Folder
      <select bind:value={parent}>
        {#each edit.folders as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
      </select>
    </label>
    <div class="row">
      <button type="button" onclick={remove}>Remove</button>
      <button class="done">Done</button>
    </div>
  </form>
{/if}

<style>
  .pop {
    position: fixed;
    top: var(--pop-top, 74px);
    right: var(--pop-right, 12px);
    bottom: var(--pop-bottom, auto);
    left: var(--pop-left, auto);
    z-index: 10;
    width: 270px;
    box-sizing: border-box;
    display: grid;
    gap: 10px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    font-size: 12px;
  }
  strong {
    font-size: 13px;
    font-weight: 500;
  }
  label {
    display: grid;
    grid-template-columns: 48px 1fr;
    align-items: center;
    color: var(--text-muted);
  }
  input,
  select {
    min-width: 0;
    width: 100%;
    height: 28px;
    box-sizing: border-box;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-pill);
    outline: none;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  :is(input, select):focus {
    border-color: var(--accent);
  }
  option {
    background: var(--tint-solid);
  }
  .row {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  button {
    height: 26px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  button:hover {
    background: var(--surface-hover);
  }
  .done {
    background: var(--accent);
    color: var(--tint-solid);
  }
  .done:hover {
    background: color-mix(in srgb, var(--accent) 85%, var(--text));
  }
</style>
