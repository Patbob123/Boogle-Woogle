<script lang="ts" module>
/** Line icons on a 16 by 16 grid. */
const PATHS = {
  back: 'M9.8 3.5 5.3 8l4.5 4.5',
  forward: 'M6.2 3.5 10.7 8l-4.5 4.5',
  reload: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.2v2.9h-2.9',
  close: 'm4.5 4.5 7 7m0-7-7 7',
  plus: 'M8 3.5v9M3.5 8h9',
  menu: 'M3 5h10M3 8h10M3 11h10',
  download: 'M8 2.8v7m-3-2.9 3 3 3-3M3.5 13h9',
  star: 'm8 2.4 1.7 3.5 3.9.5-2.8 2.7.7 3.8L8 11.1l-3.5 1.8.7-3.8-2.8-2.7 3.9-.5z',
  globe:
    'M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2zm0 0c3.2 3.4 3.2 8.2 0 11.6m0-11.6c-3.2 3.4-3.2 8.2 0 11.6M2.3 8h11.4',
  folder: 'M2.5 12.5v-9h3.8l1.5 1.7h5.7v7.3z',
  more: 'm4 4.5 3.5 3.5L4 11.5m4.5-7L12 8l-3.5 3.5',
  reader: 'M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h6',
  /** Boogle's own pages: the sun from the new tab page. */
  sun: 'M2 12.5h12M3.6 10a4.6 4.6 0 1 1 8.8 0zM5 7.6h6',
}
export type IconName = keyof typeof PATHS
</script>

<script lang="ts">
let { name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean } = $props()
</script>

<svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" class:filled>
  <path d={PATHS[name]} />
</svg>

<style>
  svg {
    display: block;
    flex: none;
    margin: auto;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .filled {
    fill: currentColor;
  }
</style>
