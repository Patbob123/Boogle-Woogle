/**
 * Which popover is open. While one is, main raises the chrome UI above the page so it can draw over it.
 * `editing` and `finding`: the cursor is in the address bar or the find bar.
 */
export const ui = $state<{
  popover:
    | 'downloads'
    | 'tabmenu'
    | 'history'
    | 'reload'
    | 'suggest'
    | 'siteinfo'
    | 'bookmark'
    | null
  editing: boolean
  finding: boolean
}>({
  popover: null,
  editing: false,
  finding: false,
})
