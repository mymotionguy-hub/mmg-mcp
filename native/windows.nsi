Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
Name "MMG Studio MCP"
OutFile "@OUTPUT@"
InstallDir "$LOCALAPPDATA\MMG MCP\Installation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
@SIGN_UNINSTALLER@
VIProductVersion "@VERSION@.0"
VIAddVersionKey "ProductName" "MMG Studio MCP"
VIAddVersionKey "FileDescription" "MMG Studio MCP Installer"
VIAddVersionKey "FileVersion" "@VERSION@"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function CheckAdobe
 nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -Command "if (Get-Process AfterFX,Premiere* -ErrorAction SilentlyContinue) { exit 1 }"'
 Pop $0
 Pop $1
 ${If} $0 != 0
  MessageBox MB_OK|MB_ICONSTOP "Close After Effects and Premiere Pro, then try again."
  Abort
 ${EndIf}
FunctionEnd
Function .onInit
 Call CheckAdobe
FunctionEnd
Section "Install"
 SetOutPath "$PLUGINSDIR\payload"
 File /r "@PAYLOAD@\*"
 nsExec::ExecToStack '"$PLUGINSDIR\payload\panel\runtime\node.exe" "$PLUGINSDIR\payload\lifecycle.mjs" install "$PLUGINSDIR\payload"'
 Pop $0
 Pop $1
 ${If} $0 != 0
  MessageBox MB_OK|MB_ICONSTOP "Installation failed: $1"
  Abort
 ${EndIf}
 SetOutPath "$INSTDIR"
 File "@PAYLOAD@\lifecycle.mjs"
 File "@PAYLOAD@\panel\runtime\node.exe"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateDirectory "$SMPROGRAMS\MMG Studio"
 CreateShortcut "$SMPROGRAMS\MMG Studio\Uninstall MMG MCP.lnk" "$INSTDIR\Uninstall.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MMGStudioMCP" "DisplayName" "MMG Studio MCP"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MMGStudioMCP" "DisplayVersion" "@VERSION@"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MMGStudioMCP" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
SectionEnd
Section "Uninstall"
 nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -Command "if (Get-Process AfterFX,Premiere* -ErrorAction SilentlyContinue) { exit 1 }"'
 Pop $0
 Pop $1
 ${If} $0 != 0
  MessageBox MB_OK "Close Adobe applications first."
  Abort
 ${EndIf}
 nsExec::ExecToStack '"$INSTDIR\node.exe" "$INSTDIR\lifecycle.mjs" uninstall'
 Pop $0
 Pop $1
 ${If} $0 != 0
  MessageBox MB_OK|MB_ICONSTOP "Uninstall failed: $1"
  Abort
 ${EndIf}
 Delete "$INSTDIR\node.exe"
 Delete "$INSTDIR\lifecycle.mjs"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 Delete "$SMPROGRAMS\MMG Studio\Uninstall MMG MCP.lnk"
 RMDir "$SMPROGRAMS\MMG Studio"
 DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MMGStudioMCP"
SectionEnd
