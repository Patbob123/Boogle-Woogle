/** Which popover is open. While one is, main raises the chrome UI above the page so it can draw over it. */
export const ui = $state<{
  popover: 'downloads' | 'tabmenu' | 'history' | 'reload' | 'suggest' | 'siteinfo' | null
}>({
  popover: null,
})
