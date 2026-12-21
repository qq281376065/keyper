; 完成页沿用准备页的原生控件、启动勾选与既有升级参数。
!ifndef BUILD_UNINSTALLER
Var RdCtlRun

!macro customFinishPage
  ; 自定义完成页不是 MUI_PAGE_FINISH；SetAutoClose 在 customInit 里启用，
  ; 否则安装进度到 100% 后会停在进度页等待点击「下一步」。
  Page custom RdFinishCreate RdFinishLeave
!macroend

Function RdFinishCreate
  nsDialogs::Create 1018
  Pop $RdDlg
  ${If} $RdDlg == error
    Abort
  ${EndIf}
  StrCpy $0 "Keyper v${VERSION} 已就绪，现在可以连接数据库了。"
  ${If} $RdInstalled == 1
    StrCpy $0 "Keyper v${VERSION} 已就绪，原有配置已保留。"
  ${EndIf}
  KeyperSkin::Page /NOUNLOAD $RdDlg 2 "Windows x64   ·   v${VERSION}" "$RdAction完成" "$0"

  ; ---- 摘要数据 ----
  StrCpy $1 ""
  ${If} $RdOptDesktop == ${BST_CHECKED}
    StrCpy $1 "桌面"
  ${EndIf}
  ${If} $RdOptStartMenu == ${BST_CHECKED}
    ${If} $1 == ""
      StrCpy $1 "开始菜单"
    ${Else}
      StrCpy $1 "$1、开始菜单"
    ${EndIf}
  ${EndIf}
  ${If} $1 == ""
    StrCpy $1 "未创建"
  ${EndIf}

  ${If} $RdInstalled == 1
    StrCpy $2 "保持现状"
  ${ElseIf} $RdOptPath == ${BST_CHECKED}
    StrCpy $2 "已加入用户 PATH"
  ${Else}
    StrCpy $2 "未修改"
  ${EndIf}

  ${If} $RdInstalled == 1
    StrCpy $3 "已保留原有配置"
  ${Else}
    StrCpy $3 "保存在安装目录的 config 子目录"
  ${EndIf}

  !insertmacro RdLabel note 40 190 79 "安装位置"
  !insertmacro RdLabel path 126 190 321 "$INSTDIR"
  !insertmacro RdLabel note 40 223 79 "快捷方式"
  !insertmacro RdLabel value 126 223 321 "$1"
  !insertmacro RdLabel note 40 256 79 "PATH"
  !insertmacro RdLabel value 126 256 321 "$2"
  !insertmacro RdLabel note 40 289 79 "配置"
  !insertmacro RdLabel value 126 289 321 "$3"
  !insertmacro RdCheck $RdCtlRun 40 345 350 "立即启动 Keyper" $RdOptLaunch

  ; 安装已完成：不允许后退/取消，按钮改为「完成」
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:完成"
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 0
  GetDlgItem $0 $HWNDPARENT 3
  EnableWindow $0 0

  nsDialogs::Show
FunctionEnd

!ifndef KEYPER_PREVIEW
Function RdFinishLeave
  ${NSD_GetState} $RdCtlRun $0
  ${If} $0 == ${BST_CHECKED}
    ; 用 $INSTDIR 拼路径而不是 $appExe：本函数在 common.nsh 之前编译，
    ; 引用不到 $appExe；${PRODUCT_FILENAME} 由 -D 注入，任何位置都可用。
    ${If} $RdInstalled == 1
      ExecShell "open" "$INSTDIR\${PRODUCT_FILENAME}.exe" "--updated"
    ${Else}
      ExecShell "open" "$INSTDIR\${PRODUCT_FILENAME}.exe"
    ${EndIf}
  ${EndIf}
FunctionEnd
!endif

!endif
