/** Files that can run programs when opened: installers, scripts, launchers, packages. */
const PROGRAMS =
  /\.(appimage|run|sh|bash|zsh|fish|desktop|deb|rpm|flatpakref|flatpak|snap|pkg\.tar(\.\w+)?|bin|elf|py|pl|rb|jar|jnlp|exe|msi|msix|bat|cmd|com|scr|ps1|vbs|js|jse|wsf|hta|lnk|reg|apk|dmg|pkg)$/i

export const isProgram = (name: string): boolean => PROGRAMS.test(name)
