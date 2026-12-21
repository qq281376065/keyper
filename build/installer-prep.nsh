; Keyper · 朱红印记。NSIS 保留真实控件与回调，KeyperSkin 负责缩放和绘制。
!ifndef BUILD_UNINSTALLER

!system 'node "${BUILD_RESOURCES_DIR}\compile-skin.cjs"' = 0
!addplugindir /x86-unicode "${BUILD_RESOURCES_DIR}\..\node_modules\.cache\keyper-skin"

Var RdDlg
Var RdAction
Var RdOptDesktop
Var RdOptStartMenu
Var RdOptLaunch
Var RdOptPath
Var RdCtlDesktop
Var RdCtlStartMenu
Var RdCtlLaunch
Var RdCtlPathOpt
Var RdCtlPath
Var RdCtlForce
Var RdCtlEnv

; 原始坐标与 840 × 494 设计稿一致，由插件按 DPI 和工作区缩放。
!macro RdCheck HANDLE X Y W TEXT STATE
  ${NSD_CreateCheckbox} 0 0 1 1 "${TEXT}"
  Pop ${HANDLE}
  ${NSD_SetState} ${HANDLE} ${STATE}
  KeyperSkin::Bind /NOUNLOAD ${HANDLE} check ${X} ${Y} ${W} 26
!macroend

!macro RdLabel TYPE X Y W TEXT
  ${NSD_CreateLabel} 0 0 1 1 "${TEXT}"
  Pop $RdCtlScratch
  KeyperSkin::Bind /NOUNLOAD $RdCtlScratch ${TYPE} ${X} ${Y} ${W} 25
!macroend

Function RdRefreshEnv
  ${If} $EnvAllOk == "1"
    ShowWindow $RdCtlForce ${SW_HIDE}
    ${NSD_SetState} $RdCtlForce ${BST_UNCHECKED}
    ${If} $RdInstalled == 1
      ${NSD_SetText} $RdCtlEnv "检查通过 · 保留现有配置 · $EnvOsTiny x64   ›"
    ${Else}
      ${NSD_SetText} $RdCtlEnv "环境检查通过   ·   $EnvOsTiny x64   ›"
    ${EndIf}
    KeyperSkin::Bind /NOUNLOAD $RdCtlEnv status 40 130 403 26
  ${Else}
    ShowWindow $RdCtlForce ${SW_SHOW}
    ${NSD_SetText} $RdCtlEnv "环境检查未通过，点击查看详情并重新检测   ›"
    KeyperSkin::Bind /NOUNLOAD $RdCtlEnv error 40 130 403 26
  ${EndIf}
FunctionEnd

Function PrepRetest
  Pop $0
  MessageBox MB_ICONINFORMATION|MB_RETRYCANCEL "操作系统　$EnvOsShort$\r$\n系统架构　$EnvArchShort$\r$\n磁盘空间　$EnvSpaceShort$\r$\n目标目录　$EnvDirShort$\r$\n$\r$\n点击「重试」重新检测。" IDRETRY retest
  Return
  retest:
  Call DetectEnvironment
  Call RdRefreshEnv
FunctionEnd

Function PrepBrowse
  Pop $0
  ${NSD_GetText} $RdCtlPath $0
  nsDialogs::SelectFolderDialog "选择安装位置" "$0"
  Pop $0
  ${If} $0 != "error"
  ${AndIf} $0 != ""
    ${NSD_SetText} $RdCtlPath "$0"
  ${EndIf}
FunctionEnd

Function PrepPageCreate
  StrCpy $RdAction "安装"
  ${If} $RdInstalled == 1
    !insertmacro RdApplyUpgradeDir
    StrCpy $RdAction "升级"
    ${If} $RdOldVersion == "${VERSION}"
      StrCpy $RdAction "重新安装"
    ${EndIf}
  ${EndIf}
  Call DetectEnvironment
  nsDialogs::Create 1018
  Pop $RdDlg
  ${If} $RdDlg == error
    Quit
  ${EndIf}
  StrCpy $0 "$RdAction Keyper"
  ${If} $RdAction == "升级"
    StrCpy $0 "升级到 Keyper ${VERSION}"
  ${EndIf}
  KeyperSkin::Page /NOUNLOAD $RdDlg 0 "Windows x64   ·   v${VERSION}" "$0" "$RdAction选项"

  ${NSD_CreateButton} 0 0 1 1 "环境检查"
  Pop $RdCtlEnv
  ${NSD_OnClick} $RdCtlEnv PrepRetest
  ${If} $RdInstalled == 1
    !insertmacro RdLabel path 78 216 282 "$INSTDIR"
    !insertmacro RdLabel note 381 216 62 "已锁定"
  ${Else}
    nsDialogs::CreateControl EDIT "${DEFAULT_STYLES}|${WS_TABSTOP}|${ES_AUTOHSCROLL}" "0" 0 0 1 1 "$INSTDIR"
    Pop $RdCtlPath
    KeyperSkin::Bind /NOUNLOAD $RdCtlPath edit 79 220 286 20
    ${NSD_CreateButton} 0 0 1 1 "更改"
    Pop $RdCtlScratch
    KeyperSkin::Bind /NOUNLOAD $RdCtlScratch browse 375 213 64 32
    ${NSD_OnClick} $RdCtlScratch PrepBrowse
  ${EndIf}
  !insertmacro RdCheck $RdCtlDesktop 40 302 196 "创建桌面快捷方式" $RdOptDesktop
  !insertmacro RdCheck $RdCtlStartMenu 248 302 196 "添加到开始菜单" $RdOptStartMenu
  !insertmacro RdCheck $RdCtlLaunch 40 338 203 "完成后启动 Keyper" $RdOptLaunch
  ${If} $RdInstalled != 1
    !insertmacro RdCheck $RdCtlPathOpt 248 338 198 "加入用户 PATH" $RdOptPath
  ${EndIf}
  !insertmacro RdCheck $RdCtlForce 40 372 404 "我了解上述风险，仍然继续安装" ${BST_UNCHECKED}
  Call RdRefreshEnv

  GetDlgItem $0 $HWNDPARENT 1
  ${If} $RdAction == "重新安装"
    ${NSD_SetText} $0 "$RdAction"
  ${Else}
    ${NSD_SetText} $0 "开始$RdAction"
  ${EndIf}
  GetDlgItem $0 $HWNDPARENT 2
  ${NSD_SetText} $0 "取消"
  GetDlgItem $0 $HWNDPARENT 3
  EnableWindow $0 0
  nsDialogs::Show
FunctionEnd

Function PrepPageLeave
  ${If} $RdInstalled != 1
    ${NSD_GetText} $RdCtlPath $0

    ; 去掉尾部分隔符（C:\Keyper\ → C:\Keyper）
    rd_pl_trim:
      StrCpy $1 $0 1 -1
      ${If} $1 == "\"
        StrCpy $0 $0 -1
        Goto rd_pl_trim
      ${EndIf}

    ${If} $0 == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "请填写安装位置。"
      Abort
    ${EndIf}

    ; 只接受盘符路径（C:\...）或 UNC 路径（\\server\share）
    StrCpy $1 $0 1
    StrCpy $2 $0 1 1
    ${If} $1 == "\"
      ${If} $2 != "\"
        MessageBox MB_ICONEXCLAMATION|MB_OK "安装位置必须是完整路径，例如 D:\Program Files\Keyper。"
        Abort
      ${EndIf}
    ${Else}
      ${If} $2 != ":"
        MessageBox MB_ICONEXCLAMATION|MB_OK "安装位置必须是完整路径，例如 D:\Program Files\Keyper。"
        Abort
      ${EndIf}
    ${EndIf}

    ; 自动补全应用子目录：用户选 C:\Apps 时实际装到 C:\Apps\Keyper
    StrLen $2 "${APP_FILENAME}"
    StrLen $3 $0
    IntOp $3 $3 - $2
    ${If} $3 >= 1
      StrCpy $4 $0 "" $3
      IntOp $5 $3 - 1
      StrCpy $6 $0 1 $5
      ${If} $4 == "${APP_FILENAME}"
      ${AndIf} $6 == "\"
        Goto rd_pl_dir_ok
      ${EndIf}
    ${EndIf}
    StrCpy $0 "$0\${APP_FILENAME}"
    rd_pl_dir_ok:

    StrCpy $INSTDIR "$0"

    ${NSD_GetState} $RdCtlDesktop $RdOptDesktop
    ${NSD_GetState} $RdCtlStartMenu $RdOptStartMenu
    ${NSD_GetState} $RdCtlLaunch $RdOptLaunch
    ${NSD_GetState} $RdCtlPathOpt $RdOptPath
  ${Else}
    ${NSD_GetState} $RdCtlDesktop $RdOptDesktop
    ${NSD_GetState} $RdCtlStartMenu $RdOptStartMenu
    ${NSD_GetState} $RdCtlLaunch $RdOptLaunch
    StrCpy $RdOptPath ${BST_UNCHECKED}
  ${EndIf}

  ; 路径可能在离开前刚被改过：重新检测磁盘与写入权限
  Call DetectEnvironment
  Call RdRefreshEnv

  ${If} $EnvBlocking == "1"
    MessageBox MB_ICONSTOP|MB_OK "本安装包仅支持 64 位 Windows，无法继续安装。"
    Abort
  ${EndIf}

  ${If} $EnvAllOk == "0"
    ${NSD_GetState} $RdCtlForce $0
    ${If} $0 != ${BST_CHECKED}
      MessageBox MB_ICONEXCLAMATION|MB_OK "环境检查有未通过项。$\r$\n$\r$\n如确认继续，请勾选下方「我了解上述风险，仍然继续安装」。"
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

; 安装进度取自 MUI 的进度条。以窗口类定位，不能依赖 nsDialogs 也会分配的 1004 号 ID。
Function RdInstFilesShow
  StrCpy $0 0
  ${Do}
    System::Call 'user32::FindWindowEx(p $HWNDPARENT,p r0,t "#32770",p 0)p.r0'
    ${If} $0 == 0
      Return
    ${EndIf}
    System::Call 'user32::FindWindowEx(p r0,p 0,t "msctls_progress32",p 0)p.r1'
    ${If} $1 != 0
      ${ExitDo}
    ${EndIf}
  ${Loop}
  KeyperSkin::Page /NOUNLOAD $0 1 "Windows x64   ·   v${VERSION}" "正在$RdAction Keyper" "正在写入程序文件，关闭窗口可取消安装。"
FunctionEnd

!endif
