/** The host of a web page, without "www."; empty for anything else. */
export function hostOf(url: string): string {
  const u = URL.parse(url)
  return u && /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : ''
}
