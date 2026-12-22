; Older Yard builds used appId com.ly1989.yard, whose NSIS uninstall GUID differs from com.lyhack.yard.
; Remove only that stale duplicate (same DisplayName and $INSTDIR) so another install is never touched.

!define ORCA_LEGACY_UNINSTALL_APP_KEY "3bf245d3-d3ae-5715-90e6-833cf931d2a1"
!define ORCA_LEGACY_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ORCA_LEGACY_UNINSTALL_APP_KEY}"

!macro ORCA_REMOVE_LEGACY_UNINSTALL_REGISTRATION ROOT
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  ReadRegStr $R0 ${ROOT} "${ORCA_LEGACY_UNINSTALL_KEY}" "DisplayName"
  ${if} $R0 == "${PRODUCT_NAME}"
    ReadRegStr $R0 ${ROOT} "${ORCA_LEGACY_UNINSTALL_KEY}" "UninstallString"
    StrCpy $R1 "$\"$INSTDIR\"
    StrLen $R2 $R1
    StrCpy $R3 $R0 $R2
    ${if} $R1 == $R3
      DeleteRegKey ${ROOT} "${ORCA_LEGACY_UNINSTALL_KEY}"
    ${endIf}
  ${endIf}
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend
