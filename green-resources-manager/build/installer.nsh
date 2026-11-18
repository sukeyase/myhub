!ifndef APP_64
  !error "The GRM data-safe NSIS installer requires the Windows x64 APP_64 archive."
!endif

!tempfile GRM_UNINSTALL_MANIFEST
!system '"node.exe" "${BUILD_RESOURCES_DIR}\grm-uninstall-manifest.cjs" "${APP_64}" "${GRM_UNINSTALL_MANIFEST}"' = 0
!include "${GRM_UNINSTALL_MANIFEST}"
!delfile "${GRM_UNINSTALL_MANIFEST}"
!undef GRM_UNINSTALL_MANIFEST

!ifdef BUILD_UNINSTALLER
  Var GRMStageRoot
  Var GRMStageRelative
  Var GRMStageMarker
  Var GRMRollbackFailed

  Function un.grmCheckPackagePath
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $9 "1"
    StrCpy $1 "$INSTDIR\$0"
    StrLen $2 $1
    StrCpy $3 0

  grmCheckPathLoop:
    IntCmp $3 $2 grmCheckPathLeaf grmCheckPathCharacter grmCheckPathLeaf

  grmCheckPathCharacter:
    StrCpy $4 $1 1 $3
    StrCmp $4 "\" 0 grmCheckPathNext
    IntOp $5 $3 + 1
    StrCpy $6 $1 $5 0
    System::Call 'kernel32::GetFileAttributesW(w "$6") i.r7'
    IntCmp $7 -1 grmCheckPathMissing grmCheckPathPrefixAttributes grmCheckPathPrefixAttributes

  grmCheckPathPrefixAttributes:
    IntOp $8 $7 & 0x400
    IntCmp $8 0 grmCheckPathPrefixDirectory grmCheckPathUnsafe grmCheckPathUnsafe

  grmCheckPathPrefixDirectory:
    IntOp $8 $7 & 0x10
    IntCmp $8 0 grmCheckPathUnsafe grmCheckPathNext grmCheckPathNext

  grmCheckPathNext:
    IntOp $3 $3 + 1
    Goto grmCheckPathLoop

  grmCheckPathLeaf:
    System::Call 'kernel32::GetFileAttributesW(w "$1") i.r7'
    IntCmp $7 -1 grmCheckPathSafe grmCheckPathLeafAttributes grmCheckPathLeafAttributes

  grmCheckPathLeafAttributes:
    IntOp $8 $7 & 0x400
    IntCmp $8 0 grmCheckPathLeafType grmCheckPathUnsafe grmCheckPathUnsafe

  grmCheckPathLeafType:
    IntOp $8 $7 & 0x10
    IntCmp $8 0 grmCheckPathSafe grmCheckPathUnsafe grmCheckPathUnsafe

  grmCheckPathMissing:
  grmCheckPathSafe:
    StrCpy $9 "1"
    Goto grmCheckPathDone

  grmCheckPathUnsafe:
    StrCpy $9 "0"

  grmCheckPathDone:
    StrCpy $0 $9
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function un.grmCheckPackageDirectory
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $9 "1"
    StrCpy $1 $0
    StrCmp $1 "" 0 +2
    StrCpy $1 "."
    StrCpy $1 "$1\.__grm_dir_probe_${UNINSTALL_APP_KEY}"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmCheckDirectoryUnsafe

    StrCpy $1 "$INSTDIR\$0"
    System::Call 'kernel32::GetFileAttributesW(w "$1") i.r7'
    IntCmp $7 -1 grmCheckDirectorySafe grmCheckDirectoryAttributes grmCheckDirectoryAttributes

  grmCheckDirectoryAttributes:
    IntOp $8 $7 & 0x400
    IntCmp $8 0 grmCheckDirectoryType grmCheckDirectoryUnsafe grmCheckDirectoryUnsafe

  grmCheckDirectoryType:
    IntOp $8 $7 & 0x10
    IntCmp $8 0 grmCheckDirectoryUnsafe grmCheckDirectorySafe grmCheckDirectorySafe

  grmCheckDirectorySafe:
    StrCpy $9 "1"
    Goto grmCheckDirectoryDone

  grmCheckDirectoryUnsafe:
    StrCpy $9 "0"

  grmCheckDirectoryDone:
    StrCpy $0 $9
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function un.grmGetFileParent
    Exch $0
    Push $1
    Push $2
    Push $3

    StrCpy $1 $0
    StrLen $2 $1
    StrCpy $3 $2

  grmGetParentLoop:
    IntCmp $3 0 grmGetParentNoSeparator
    IntOp $3 $3 - 1
    StrCpy $2 $1 1 $3
    StrCmp $2 "\" grmGetParentFound grmGetParentLoop

  grmGetParentFound:
    StrCpy $0 $1 $3 0
    Goto grmGetParentDone

  grmGetParentNoSeparator:
    StrCpy $0 "."

  grmGetParentDone:
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function un.grmStagePackageFile
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $9 "1"
    Push $0
    Call un.grmCheckPackagePath
    Pop $1
    StrCmp $1 "1" 0 grmStagePackageUnsafe
    IfFileExists "$INSTDIR\$0" grmStagePackagePresent grmStagePackageDone

  grmStagePackagePresent:
    StrCpy $1 "$GRMStageRelative\$0"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmStagePackageUnsafe
    IfFileExists "$GRMStageRoot\$0" grmStagePackageUnsafe

    StrCpy $1 "$GRMStageRoot\$0"
    Push $1
    Call un.grmGetFileParent
    Pop $2
    ClearErrors
    CreateDirectory "$2"
    IfErrors grmStagePackageUnsafe

    StrCpy $1 "$GRMStageRelative\$0"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmStagePackageUnsafe
    Push $0
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmStagePackageUnsafe
    ClearErrors
    Rename "$INSTDIR\$0" "$GRMStageRoot\$0"
    IfErrors grmStagePackageUnsafe
    Goto grmStagePackageDone

  grmStagePackageUnsafe:
    StrCpy $9 "0"

  grmStagePackageDone:
    StrCpy $0 $9
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function un.grmRollbackPackageFile
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $9 "1"
    StrCpy $1 "$GRMStageRelative\$0"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmRollbackPackageUnsafe
    IfFileExists "$GRMStageRoot\$0" grmRollbackPackageStaged grmRollbackPackageDone

  grmRollbackPackageStaged:
    Push $0
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmRollbackPackageUnsafe
    IfFileExists "$INSTDIR\$0" grmRollbackPackageUnsafe

    StrCpy $1 "$INSTDIR\$0"
    Push $1
    Call un.grmGetFileParent
    Pop $2
    ClearErrors
    CreateDirectory "$2"
    IfErrors grmRollbackPackageUnsafe

    StrCpy $1 "$GRMStageRelative\$0"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmRollbackPackageUnsafe
    Push $0
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmRollbackPackageUnsafe
    ClearErrors
    Rename "$GRMStageRoot\$0" "$INSTDIR\$0"
    IfErrors grmRollbackPackageUnsafe
    Goto grmRollbackPackageDone

  grmRollbackPackageUnsafe:
    StrCpy $9 "0"

  grmRollbackPackageDone:
    StrCpy $0 $9
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function un.grmDeleteStagedPackageFile
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    StrCpy $9 "1"
    StrCpy $1 "$GRMStageRelative\$0"
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmDeleteStageUnsafe
    IfFileExists "$GRMStageRoot\$0" 0 grmDeleteStageDone
    Push $1
    Call un.grmCheckPackagePath
    Pop $2
    StrCmp $2 "1" 0 grmDeleteStageUnsafe
    ClearErrors
    Delete "$GRMStageRoot\$0"
    IfErrors grmDeleteStageUnsafe
    Goto grmDeleteStageDone

  grmDeleteStageUnsafe:
    StrCpy $9 "0"

  grmDeleteStageDone:
    StrCpy $0 $9
    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd
!endif

!macro customInit
  ReadRegStr $0 HKCU "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${if} $0 != ""
    ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" GRMUninstallPolicy
    ${if} $1 != "package-manifest-v1"
      MessageBox MB_OK|MB_ICONSTOP "检测到未标记为资料安全的旧安装器。为保护现有资料，安装已停止。请先保留旧安装并备份资料后再继续。$\r$\n$\r$\nAn older installation without the data-safe uninstall policy was found. Setup stopped to protect its files." /SD IDOK
      SetErrorLevel 1
      Quit
    ${endif}
  ${endif}

  ReadRegStr $0 HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${if} $0 != ""
    ReadRegStr $1 HKLM "${INSTALL_REGISTRY_KEY}" GRMUninstallPolicy
    ${if} $1 != "package-manifest-v1"
      MessageBox MB_OK|MB_ICONSTOP "检测到未标记为资料安全的旧安装器。为保护现有资料，安装已停止。请先保留旧安装并备份资料后再继续。$\r$\n$\r$\nAn older installation without the data-safe uninstall policy was found. Setup stopped to protect its files." /SD IDOK
      SetErrorLevel 1
      Quit
    ${endif}
  ${endif}
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" GRMUninstallPolicy "package-manifest-v1"
!macroend

!macro customRemoveFiles
  StrCpy $GRMStageRelative ".grm-uninstall-stage-${UNINSTALL_APP_KEY}"
  StrCpy $GRMStageRoot "$INSTDIR\$GRMStageRelative"
  StrCpy $GRMStageMarker "$INSTDIR\$GRMStageRelative.owner"

  !insertmacro GRM_PREFLIGHT_PACKAGE_DIRECTORIES
  !insertmacro GRM_PREFLIGHT_PACKAGE_FILES
  Push ""
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe

  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  System::Call 'kernel32::GetFileAttributesW(w "$GRMStageMarker") i.r0'
  IntCmp $0 -1 grmUninstallNoStageMarker grmUninstallExistingMarker grmUninstallExistingMarker

grmUninstallExistingMarker:
  IfFileExists "$GRMStageMarker" grmUninstallReadMarker grmUninstallUnsafe

grmUninstallReadMarker:
  ClearErrors
  FileOpen $0 "$GRMStageMarker" r
  IfErrors grmUninstallUnsafe
  FileRead $0 $1
  IfErrors grmUninstallUnsafe
  FileClose $0
  StrCmp $1 "GRM-UNINSTALL-STAGE-V1" grmUninstallRecoverStage grmUninstallUnsafe

grmUninstallRecoverStage:
  System::Call 'kernel32::GetFileAttributesW(w "$GRMStageRoot") i.r0'
  IntCmp $0 -1 grmUninstallRemoveStaleMarker grmUninstallCheckStageDirectory grmUninstallCheckStageDirectory

grmUninstallCheckStageDirectory:
  IntOp $1 $0 & 0x400
  IntCmp $1 0 grmUninstallCheckStageDirectoryType grmUninstallUnsafe grmUninstallUnsafe

grmUninstallCheckStageDirectoryType:
  IntOp $1 $0 & 0x10
  IntCmp $1 0 grmUninstallUnsafe grmUninstallRestoreStage grmUninstallRestoreStage

grmUninstallRestoreStage:
  StrCpy $GRMRollbackFailed "0"
  !insertmacro GRM_ROLLBACK_PACKAGE_FILES
  StrCmp $GRMRollbackFailed "0" grmUninstallRecoveredStage grmUninstallKeepStage

grmUninstallRecoveredStage:
  !insertmacro GRM_PRUNE_STAGE_DIRECTORIES
  Push $GRMStageRelative
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallKeepStage
  RMDir "$GRMStageRoot"
  IfErrors grmUninstallKeepStage
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  Delete "$GRMStageMarker"
  IfErrors grmUninstallUnsafe
  Goto grmUninstallCreateStage

grmUninstallRemoveStaleMarker:
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  Delete "$GRMStageMarker"
  IfErrors grmUninstallUnsafe
  Goto grmUninstallCreateStage

grmUninstallNoStageMarker:
  System::Call 'kernel32::GetFileAttributesW(w "$GRMStageRoot") i.r0'
  IntCmp $0 -1 grmUninstallCreateStage grmUninstallUnsafe grmUninstallUnsafe

grmUninstallCreateStage:
  ClearErrors
  CreateDirectory "$GRMStageRoot"
  IfErrors grmUninstallUnsafe
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  IfFileExists "$GRMStageMarker" grmUninstallUnsafe
  ClearErrors
  FileOpen $0 "$GRMStageMarker" w
  IfErrors grmUninstallStageInitAbort
  ClearErrors
  FileWrite $0 "GRM-UNINSTALL-STAGE-V1"
  IfErrors grmUninstallStageInitCloseFailure
  FileClose $0

  !insertmacro GRM_STAGE_PACKAGE_FILES
  !insertmacro GRM_DELETE_STAGED_PACKAGE_FILES
  !insertmacro GRM_PRUNE_STAGE_DIRECTORIES
  Push $GRMStageRelative
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  RMDir "$GRMStageRoot"
  IfErrors grmUninstallStageCleanupFailure

  ; Match electron-builder's special handling for its running uninstaller.
  InitPluginsDir
  ClearErrors
  CreateDirectory "$PLUGINSDIR\old-install"
  Push "${UNINSTALL_FILENAME}"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  ClearErrors
  Rename "$INSTDIR\${UNINSTALL_FILENAME}" "$PLUGINSDIR\old-install\${UNINSTALL_FILENAME}"
  IfErrors 0 +2
  ClearErrors

  !insertmacro GRM_PRUNE_PACKAGE_DIRECTORIES
  Push ""
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  Delete "$GRMStageMarker"
  IfErrors grmUninstallStageCleanupFailure
  ClearErrors
  RMDir "$INSTDIR"
  ClearErrors
  Goto grmUninstallDone

grmUninstallStageFailure:
  StrCpy $GRMRollbackFailed "0"
  !insertmacro GRM_ROLLBACK_PACKAGE_FILES
  StrCmp $GRMRollbackFailed "0" grmUninstallRemoveStageAfterRollback grmUninstallKeepStage

grmUninstallStageCleanupFailure:
  Goto grmUninstallKeepStage

grmUninstallRemoveStageAfterRollback:
  !insertmacro GRM_PRUNE_STAGE_DIRECTORIES
  Push $GRMStageRelative
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallKeepStage
  RMDir "$GRMStageRoot"
  IfErrors grmUninstallKeepStage
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallKeepStage
  Delete "$GRMStageMarker"
  IfErrors grmUninstallKeepStage
  Goto grmUninstallAbortRestored

grmUninstallUnsafe:
  MessageBox MB_OK|MB_ICONSTOP "卸载已停止，未递归删除安装目录。检测到重解析路径或无法安全处理的安装状态。$\r$\n$\r$\nUninstall stopped before recursive deletion because a reparse path or unsafe install state was found." /SD IDOK
  SetErrorLevel 1
  Quit

grmUninstallKeepStage:
  MessageBox MB_OK|MB_ICONSTOP "卸载已停止。资料安全清理未完成；保留了恢复目录：$GRMStageRoot$\r$\n$\r$\nUninstall stopped. The owned staging directory was kept for recovery: $GRMStageRoot" /SD IDOK
  SetErrorLevel 1
  Quit

grmUninstallAbortRestored:
  MessageBox MB_OK|MB_ICONSTOP "卸载已停止，原有应用文件已恢复。请稍后重试。$\r$\n$\r$\nUninstall stopped after restoring staged application files. Retry later." /SD IDOK
  SetErrorLevel 1
  Quit

grmUninstallStageInitCloseFailure:
  FileClose $0

grmUninstallStageInitAbort:
  Push "$GRMStageRelative.owner"
  Call un.grmCheckPackagePath
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  IfFileExists "$GRMStageMarker" 0 grmUninstallStageInitRemoveRoot
  Delete "$GRMStageMarker"
  IfErrors grmUninstallKeepStage

grmUninstallStageInitRemoveRoot:
  Push $GRMStageRelative
  Call un.grmCheckPackageDirectory
  Pop $R0
  StrCmp $R0 "1" +2
  Goto grmUninstallUnsafe
  RMDir "$GRMStageRoot"
  IfErrors grmUninstallKeepStage
  MessageBox MB_OK|MB_ICONSTOP "卸载已停止，无法建立安全的临时清理目录。未移除应用文件。$\r$\n$\r$\nUninstall stopped because the owned staging directory could not be initialized. No package files were removed." /SD IDOK
  SetErrorLevel 1
  Quit

grmUninstallDone:
!macroend
