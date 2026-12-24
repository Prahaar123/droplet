; droplet's own link (link.js). "--" keeps a link from being read as a switch.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\prahaar-droplet" "" "URL:droplet"
  WriteRegStr HKCU "Software\Classes\prahaar-droplet" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\prahaar-droplet\DefaultIcon" "" "$INSTDIR\droplet.exe,0"
  WriteRegStr HKCU "Software\Classes\prahaar-droplet\shell\open\command" "" '"$INSTDIR\droplet.exe" -- "%1"'
!macroend

; An update runs the old uninstaller first; then everything stays.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\prahaar-droplet"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.prahaar.droplet"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.prahaar.droplet"
  ${endIf}
!macroend
