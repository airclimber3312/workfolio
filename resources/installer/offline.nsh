; CUDA dependencies exceed the embedded NSIS payload limit. Use a verified,
; adjacent .7z package with nsis-web's built-in local-payload extraction.
; No hosting or internet installer download is required.
!macro customInit
  !ifndef BUILD_UNINSTALLER
    !ifdef APP_64_NAME
      IfFileExists "$EXEDIR\${APP_64_NAME}" payload_present
        MessageBox MB_ICONSTOP|MB_OK "The application package ${APP_64_NAME} is missing.$\r$\nKeep the Setup.exe and .7z package together in the same folder, then run Setup again."
        Abort
      payload_present:
    !endif
  !endif
!macroend
