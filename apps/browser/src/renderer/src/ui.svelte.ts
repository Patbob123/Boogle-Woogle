/**
 * Which popover is open. While one is, main raises the chrome UI above the page so it can draw over it.
 * `editing` and `finding`: the cursor is in the address bar or the find bar.
 */
export const ui = $state<{
  popover:
    | 'menu'
    | 'downloads'
    | 'tabmenu'
    | 'groupmenu'
    | 'history'
    | 'reload'
    | 'suggest'
    | 'siteinfo'
    | 'bookmark'
    | null
  editing: boolean
  finding: boolean
  /** Left edge of the site button, where its popover opens. */
  siteAt: number
}>({
  popover: null,
  editing: false,
  finding: false,
  siteAt: 0,
})
