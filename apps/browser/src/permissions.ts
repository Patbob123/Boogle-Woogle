import type { PermissionKind } from '@boogle/protocol'
import type { IconName } from './icons'

/** How permissions are shown, in the chrome UI and on boogle's own pages. */
export const PERMISSIONS: Record<PermissionKind, { label: string; icon: IconName }> = {
  camera: { label: 'Camera', icon: 'camera' },
  microphone: { label: 'Microphone', icon: 'microphone' },
  geolocation: { label: 'Location', icon: 'location' },
  notifications: { label: 'Notifications', icon: 'bell' },
  clipboard: { label: 'Read the clipboard', icon: 'clipboard' },
  fullscreen: { label: 'Full screen', icon: 'fullscreen' },
}
