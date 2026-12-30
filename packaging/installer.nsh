; «Abrir al iniciar sesión» lo escribe la app (LOGIN_ITEM_NAME en
; widget-electron/lib/login-item.js), así que el desinstalador no lo conoce.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Foquito"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Foquito"
  ${endIf}
!macroend
