/** The new tab page's scenery. In Zen Mode the window shows it too, behind the sidebar. */

/** How solid the sky is, for a window that is `opacity` percent solid. */
export const skyOpacity = (opacity: number): string =>
  opacity === 100 ? '1' : (opacity / 200).toFixed(2)

/** The scene's colours, made from the theme's. */
export const SCENE_VARS = `--bg:var(--tint-solid);--sky:var(--raised);--dusk:color-mix(in srgb,var(--raised) 72%,var(--accent));--gold:light-dark(color-mix(in srgb,var(--warn) 25%,#ffd890),var(--warn));--stars:light-dark(transparent,var(--text));
    --hill-1:color-mix(in srgb,var(--raised) 86%,var(--accent));--hill-2:color-mix(in srgb,var(--raised) 95%,var(--accent));
    --hill-3:color-mix(in srgb,var(--raised) 50%,var(--bg));--hill-4:color-mix(in srgb,var(--raised) 18%,var(--bg));`

/** Moves the sun out from behind Zen Mode's sidebar, when that is on the right. */
export const SUN_BESIDE = '--sun-shift:-215px'

/** x, y and radius of each star. */
const STARS = [
  [90, 120, 1.6],
  [210, 260, 1.1],
  [305, 90, 1.3],
  [420, 330, 1.5],
  [500, 170, 1],
  [610, 60, 1.7],
  [735, 210, 1.1],
  [860, 110, 1.4],
  [985, 45, 1],
  [1060, 250, 1.6],
  [1190, 140, 1.2],
  [1290, 300, 1],
  [1375, 80, 1.8],
  [1465, 220, 1.2],
  [1545, 110, 1.4],
  [150, 420, 1.2],
  [1500, 400, 1.1],
  [330, 480, 1],
]

/** A low sun behind rolling hills. Anchored to the bottom, so small windows lose sky, not hills. */
export const SCENE = `<svg class="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="var(--bg)" stop-opacity="var(--clear)"/><stop offset=".55" stop-color="var(--sky)" stop-opacity="var(--clear)"/><stop offset=".85" stop-color="var(--dusk)"/></linearGradient>
<linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="var(--gold)"/><stop offset=".6" stop-color="var(--accent)"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="var(--accent)" stop-opacity=".38"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient>
<mask id="slits"><rect width="1600" height="900" fill="#fff"/>
<path d="M1150 640h320v5h-320zM1150 664h320v8h-320zM1150 692h320v11h-320zM1150 723h320v14h-320z" fill="#000"/></mask>
</defs>
<rect width="1600" height="900" fill="url(#sky)"/>
<g fill="var(--stars)" opacity=".6">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
<g style="transform:translateX(var(--sun-shift,0))"><circle cx="1310" cy="650" r="330" fill="url(#glow)"/>
<circle cx="1310" cy="650" r="120" fill="url(#sun)" mask="url(#slits)"/></g>
<path fill="var(--hill-1)" d="M0 720C160 660 300 650 460 700S760 770 940 715S1290 660 1600 735V900H0Z"/>
<path fill="var(--hill-2)" d="M0 770C220 730 380 800 600 780S960 720 1180 765S1460 805 1600 765V900H0Z"/>
<path fill="var(--hill-3)" d="M0 805C180 845 380 785 620 825S1080 855 1300 810S1520 800 1600 825V900H0Z"/>
<path fill="var(--hill-4)" d="M0 865C260 835 520 880 800 862S1340 850 1600 872V900H0Z"/>
</svg>`
