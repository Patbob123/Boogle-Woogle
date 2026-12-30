<script lang="ts" module>
import { ICONS, type IconName } from '../../icons'

export type { IconName }
</script>

<script lang="ts">
let { name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean } = $props()
</script>

<svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" class:filled>
  <path d={ICONS[name]} />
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
