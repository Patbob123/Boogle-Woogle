/**
 * Our own additions to the filter lists.
 *
 * YouTube stalls a video whose ads were removed. The lists answer that by asking for the video again,
 * marked "channel" or "lactmilli" in the user agent, with a small change to the request that goes with
 * each mark. But they make that change to a request that is text, and YouTube compresses its requests,
 * so it never happened: the player started over with the same request, up to ten times.
 * These make the change before the request is packed. Both marks get the one that worked at the first
 * attempt. Requests without a mark (Premium, or once the lists have given up) are left alone.
 */
const PLAYER = '[?.playbackContext.contentPlaybackContext][?..userAgent=/channel|lactmilli/]'
const EDITS = [
  '+={"params":"8AUB"}',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the rule fills it in
  '..playbackContext.contentPlaybackContext.lactMilliseconds="${now}"',
  // The lists look for this to tell which attempts were theirs.
  '..referer=repl({"regex":"(?:#reloadxhr)?$","replacement":"#reloadxhr"})',
]

export const EXTRA_RULES = EDITS.map(
  (edit) =>
    `www.youtube.com##+js(trusted-edit-inbound-object, JSON.stringify, 0, ${encodeURIComponent(PLAYER + edit)})`,
)
