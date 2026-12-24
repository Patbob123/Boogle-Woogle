// Runs in an isolated world of the page, after Readability: the page's own scripts can't see or change it.
// Returns the article with everything taken out that isn't plain content.
// biome-ignore-all lint/correctness/noUndeclaredVariables: Readability is put in front of this file
// biome-ignore lint/correctness/noUnusedVariables: reader.ts calls it in the code it puts after this file
function readArticle() {
  const article = new Readability(document.cloneNode(true)).parse()
  if (!article?.content) return null
  const TAGS =
    'A ABBR B BLOCKQUOTE BR CAPTION CITE CODE DD DEL DFN DIV DL DT EM FIGCAPTION FIGURE H1 H2 H3 H4 H5 H6 HR I IMG INS KBD LI MARK OL P PICTURE PRE Q S SAMP SECTION SMALL SPAN STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TIME TR U UL VAR WBR'
  const keep = new Set(TAGS.split(' '))
  const drop = new Set(
    'SCRIPT STYLE NOSCRIPT TEMPLATE IFRAME OBJECT EMBED FORM INPUT BUTTON SELECT TEXTAREA LINK META BASE SVG MATH AUDIO VIDEO CANVAS'.split(
      ' ',
    ),
  )
  const attributes = new Set(
    'id href src srcset alt title colspan rowspan lang dir datetime'.split(' '),
  )
  const body = new DOMParser().parseFromString(article.content, 'text/html').body
  for (const el of [...body.querySelectorAll('*')]) {
    const tag = el.tagName.toUpperCase()
    if (drop.has(tag)) el.remove()
    else if (!keep.has(tag)) el.replaceWith(...el.childNodes)
    else {
      for (const { name, value } of [...el.attributes]) {
        const bad =
          !attributes.has(name) ||
          (name === 'href' && !/^(https?:|#)/i.test(value)) ||
          (name === 'src' && !/^(https?:|data:image\/)/i.test(value))
        if (bad) el.removeAttribute(name)
      }
    }
  }
  return {
    title: article.title || document.title,
    byline: article.byline || '',
    site: article.siteName || location.host,
    lang: article.lang || '',
    dir: article.dir || '',
    words: (article.textContent || '').split(/\s+/).filter(Boolean).length,
    content: body.innerHTML,
  }
}
