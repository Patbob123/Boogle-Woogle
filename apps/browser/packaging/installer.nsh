; Tells Windows that boogle is a browser, so it can be chosen in Settings > Default apps.
; default-browser-windows.ts looks for these names.
!define BOOGLE_CLIENT "Software\Clients\StartMenuInternet\Boogle Woogle"

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\BoogleURL" "" "Boogle Woogle"
  WriteRegStr SHCTX "Software\Classes\BoogleURL" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\BoogleURL\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "Software\Classes\BoogleURL\shell\open\command" "" '"$appExe" "%1"'
  WriteRegStr SHCTX "${BOOGLE_CLIENT}" "" "Boogle Woogle"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\shell\open\command" "" '"$appExe"'
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\Capabilities" "ApplicationName" "Boogle Woogle"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\Capabilities" "ApplicationDescription" "A web browser you can share with friends"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\Capabilities" "ApplicationIcon" "$appExe,0"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\Capabilities\URLAssociations" "http" "BoogleURL"
  WriteRegStr SHCTX "${BOOGLE_CLIENT}\Capabilities\URLAssociations" "https" "BoogleURL"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Boogle Woogle" "${BOOGLE_CLIENT}\Capabilities"
  ; SHCNE_ASSOCCHANGED
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue SHCTX "Software\RegisteredApplications" "Boogle Woogle"
    DeleteRegKey SHCTX "${BOOGLE_CLIENT}"
    DeleteRegKey SHCTX "Software\Classes\BoogleURL"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
