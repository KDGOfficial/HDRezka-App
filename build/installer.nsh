; =============================================================================
; HDREZKA Desktop — Custom "Neon Ember Cinema" NSIS Theme & Installer Script
; Loaded via package.json -> build.nsis.include (both installer & uninstaller)
; =============================================================================

; --- MUI2 Dark Obsidian Theme Constants (must precede MUI_INTERFACE) ---
!define MUI_BGCOLOR "0B070A"
!define MUI_TEXTCOLOR "F5F0F3"
!define MUI_HEADER_TRANSPARENT_TEXT
!define MUI_INSTFILESPAGE_COLORS "F5F0F3 0B070A"
!define MUI_FINISHPAGE_LINK_COLOR "FF7A00"
!define MUI_ABORTWARNING

!define HDREZKA_PBM_SETBKCOLOR 0x2001
!define HDREZKA_PBM_SETBARCOLOR 0x0409

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT HdrezkaGuiInit

  Var HdrezkaFontTitle
  Var HdrezkaFontHeader
  Var HdrezkaFontBody
  Var HdrezkaFontSmall

  Var HdrezkaDirPage
  Var HdrezkaDirInput
  Var HdrezkaDirBrowseBtn
  Var HdrezkaDirSpaceLabel
  Var HdrezkaDesktopChk
  Var HdrezkaStartMenuChk

  Var CreateDesktopShortcut
  Var CreateStartMenuShortcut
!else
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.HdrezkaGuiInit

  Var HdrezkaUnFontTitle
  Var HdrezkaUnFontHeader
  Var HdrezkaUnFontBody
!endif

; --- Shared Native Windows 10/11 Dark Obsidian Chrome ---
!macro HDREZKA_APPLY_DARK_CHROME FONT_HEADER FONT_BODY
  ; Enable Win10/Win11 dark mode for app controls & dialog frame
  System::Call 'uxtheme::#135(i 1)'
  System::Call 'uxtheme::#133(p $HWNDPARENT, i 1)'

  ; DWMWA_USE_IMMERSIVE_DARK_MODE (20) + legacy Win10 1809-1903 fallback (19)
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'
  ; Win11 DWM caption/text/border colors (COLORREF = 0x00BBGGRR)
  ; #0B070A -> 0x000A070B, #F5F0F3 -> 0x00F3F0F5, #281C24 -> 0x00241C28
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i 0x000A070B, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 36, *i 0x00F3F0F5, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x00241C28, i 4)'

  ; Outer dialog background & text
  SetCtlColors $HWNDPARENT 0xF5F0F3 0x0B070A

  ; Header bar & transparent header typography
  SetCtlColors $mui.Header.Background "" 0x0B070A
  SendMessage $mui.Header.Text ${WM_SETFONT} ${FONT_HEADER} 0
  SetCtlColors $mui.Header.Text 0xFFFFFF transparent
  SendMessage $mui.Header.SubText ${WM_SETFONT} ${FONT_BODY} 0
  SetCtlColors $mui.Header.SubText 0xC4B4BE transparent

  ; Subtle footer branding text
  SetCtlColors $mui.Branding.Background 0x7A6673 0x0B070A
  SetCtlColors $mui.Branding.Text 0x7A6673 0x0B070A

  ; Hide legacy Win95 etched gray horizontal divider lines
  ShowWindow $mui.Line.Standard ${SW_HIDE}
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}

  ; Style bottom navigation buttons with Windows DarkMode_Explorer
  System::Call 'uxtheme::SetWindowTheme(p $mui.Button.Next, w "DarkMode_Explorer", p 0)'
  System::Call 'uxtheme::SetWindowTheme(p $mui.Button.Cancel, w "DarkMode_Explorer", p 0)'
  System::Call 'uxtheme::SetWindowTheme(p $mui.Button.Back, w "DarkMode_Explorer", p 0)'
  SendMessage $mui.Button.Next ${WM_SETFONT} ${FONT_BODY} 0
  SendMessage $mui.Button.Cancel ${WM_SETFONT} ${FONT_BODY} 0
  SendMessage $mui.Button.Back ${WM_SETFONT} ${FONT_BODY} 0
!macroend

; =============================================================================
; INSTALLER HOOKS
; =============================================================================
!ifndef BUILD_UNINSTALLER

!macro customInit
  StrCpy $CreateDesktopShortcut "1"
  StrCpy $CreateStartMenuShortcut "1"
!macroend

!macro customWelcomePage
  !insertmacro skipPageIfUpdated

  !define MUI_WELCOMEPAGE_TITLE "$(HDREZKA_WELCOME_TITLE)"
  !define MUI_WELCOMEPAGE_TEXT "$(HDREZKA_WELCOME_TEXT)"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW HdrezkaStyleWelcomePage
  !insertmacro MUI_PAGE_WELCOME

  ; AssistedInstaller inserts PAGE_INSTALL_MODE right after customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW HdrezkaStyleInstallModePage
!macroend

!macro customPageAfterChangeDir
  !include "StrContains.nsh"

  Function HdrezkaUpdateSpaceLabel
    ${NSD_GetText} $HdrezkaDirInput $0
    ${GetRoot} "$0" $1
    ${DriveSpace} "$1\" "/D=F /S=M" $2

    !ifdef APP_64_UNPACKED_SIZE
      IntOp $3 ${APP_64_UNPACKED_SIZE} / 1024
    !else
      StrCpy $3 "280"
    !endif

    ${If} $2 != ""
      IntOp $4 $2 / 1024
      IntOp $5 $2 % 1024
      IntOp $5 $5 / 102
      StrCpy $6 "$4.$5"
    ${Else}
      StrCpy $6 "--"
    ${EndIf}

    ${NSD_SetText} $HdrezkaDirSpaceLabel "$(HDREZKA_DIR_SPACE_FMT)"
  FunctionEnd

  Function HdrezkaOnBrowseDir
    ${NSD_GetText} $HdrezkaDirInput $0
    nsDialogs::SelectFolderDialog "$(HDREZKA_DIR_BROWSE_TITLE)" "$0"
    Pop $0
    ${If} $0 != "error"
      StrCpy $1 $0 1 -1
      ${If} $1 == "\"
        StrCpy $0 $0 -1
      ${EndIf}
      ${StrContains} $2 "${APP_FILENAME}" "$0"
      ${If} $2 == ""
        StrCpy $0 "$0\${APP_FILENAME}"
      ${EndIf}
      ${NSD_SetText} $HdrezkaDirInput "$0"
      Call HdrezkaUpdateSpaceLabel
    ${EndIf}
  FunctionEnd

  Function HdrezkaDirOptionsPre
    ${If} ${isUpdated}
    ${OrIf} ${Silent}
      Abort
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "$(HDREZKA_DIR_TITLE)" "$(HDREZKA_DIR_SUBTITLE)"

    nsDialogs::Create 1018
    Pop $HdrezkaDirPage
    ${If} $HdrezkaDirPage == error
      Abort
    ${EndIf}
    SetCtlColors $HdrezkaDirPage 0xF5F0F3 0x0B070A

    ; Destination folder label
    ${NSD_CreateLabel} 0u 4u 300u 12u "$(HDREZKA_DIR_LABEL)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $HdrezkaFontHeader 0
    SetCtlColors $0 0xFFFFFF 0x0B070A

    ; Dark path input & Browse button
    ${NSD_CreateDirRequest} 0u 20u 232u 14u "$INSTDIR"
    Pop $HdrezkaDirInput
    SendMessage $HdrezkaDirInput ${WM_SETFONT} $HdrezkaFontBody 0
    SetCtlColors $HdrezkaDirInput 0xF5F0F3 0x181116

    ${NSD_CreateBrowseButton} 238u 19u 62u 16u "$(HDREZKA_DIR_BROWSE)"
    Pop $HdrezkaDirBrowseBtn
    System::Call 'uxtheme::SetWindowTheme(p $HdrezkaDirBrowseBtn, w "DarkMode_Explorer", p 0)'
    SendMessage $HdrezkaDirBrowseBtn ${WM_SETFONT} $HdrezkaFontBody 0
    ${NSD_OnClick} $HdrezkaDirBrowseBtn HdrezkaOnBrowseDir

    ; Live disk space readout
    ${NSD_CreateLabel} 0u 40u 300u 14u ""
    Pop $HdrezkaDirSpaceLabel
    SendMessage $HdrezkaDirSpaceLabel ${WM_SETFONT} $HdrezkaFontSmall 0
    SetCtlColors $HdrezkaDirSpaceLabel 0xC4B4BE 0x0B070A
    Call HdrezkaUpdateSpaceLabel

    ; Shortcuts section label
    ${NSD_CreateLabel} 0u 68u 300u 12u "$(HDREZKA_SHORTCUTS_LABEL)"
    Pop $0
    SendMessage $0 ${WM_SETFONT} $HdrezkaFontHeader 0
    SetCtlColors $0 0xFFFFFF 0x0B070A

    ; Desktop shortcut checkbox
    ${NSD_CreateCheckbox} 8u 86u 288u 14u "$(HDREZKA_CHK_DESKTOP)"
    Pop $HdrezkaDesktopChk
    System::Call 'uxtheme::SetWindowTheme(p $HdrezkaDesktopChk, w " ", w " ")'
    SendMessage $HdrezkaDesktopChk ${WM_SETFONT} $HdrezkaFontBody 0
    SetCtlColors $HdrezkaDesktopChk 0xF5F0F3 0x0B070A
    ${If} $CreateDesktopShortcut == "1"
      ${NSD_Check} $HdrezkaDesktopChk
    ${EndIf}

    ; Start Menu shortcut checkbox
    ${NSD_CreateCheckbox} 8u 106u 288u 14u "$(HDREZKA_CHK_STARTMENU)"
    Pop $HdrezkaStartMenuChk
    System::Call 'uxtheme::SetWindowTheme(p $HdrezkaStartMenuChk, w " ", w " ")'
    SendMessage $HdrezkaStartMenuChk ${WM_SETFONT} $HdrezkaFontBody 0
    SetCtlColors $HdrezkaStartMenuChk 0xF5F0F3 0x0B070A
    ${If} $CreateStartMenuShortcut == "1"
      ${NSD_Check} $HdrezkaStartMenuChk
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function HdrezkaDirOptionsLeave
    ${NSD_GetText} $HdrezkaDirInput $0
    ${If} $0 != ""
      StrCpy $1 $0 1 -1
      ${If} $1 == "\"
        StrCpy $0 $0 -1
      ${EndIf}
      ${StrContains} $2 "${APP_FILENAME}" "$0"
      ${If} $2 == ""
        StrCpy $0 "$0\${APP_FILENAME}"
      ${EndIf}
      StrCpy $INSTDIR "$0"
    ${EndIf}

    ${NSD_GetState} $HdrezkaDesktopChk $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $CreateDesktopShortcut "1"
    ${Else}
      StrCpy $CreateDesktopShortcut "0"
    ${EndIf}

    ${NSD_GetState} $HdrezkaStartMenuChk $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $CreateStartMenuShortcut "1"
    ${Else}
      StrCpy $CreateStartMenuShortcut "0"
    ${EndIf}
  FunctionEnd

  PageEx custom
    PageCallbacks HdrezkaDirOptionsPre HdrezkaDirOptionsLeave
    Caption " "
  PageExEnd

  ; AssistedInstaller inserts MUI_PAGE_INSTFILES immediately after this macro
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW HdrezkaStyleInstFilesPage
!macroend

!macro customInstall
  ${IfNot} ${Silent}
  ${AndIfNot} ${isUpdated}
    ${If} $CreateDesktopShortcut == "0"
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${EndIf}
    ${If} $CreateStartMenuShortcut == "0"
      WinShell::UninstShortcut "$newStartMenuLink"
      Delete "$newStartMenuLink"
      StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${EndIf}
  ${EndIf}
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_TITLE "$(HDREZKA_FINISH_TITLE)"
  !define MUI_FINISHPAGE_TEXT "$(HDREZKA_FINISH_TEXT)"
  !define MUI_FINISHPAGE_TITLE_3LINES
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "$(HDREZKA_FINISH_RUN)"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_LINK "$(HDREZKA_FINISH_LINK)"
  !define MUI_FINISHPAGE_LINK_LOCATION "https://t.me/HDRezkaPC"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW HdrezkaStyleFinishPage
  !insertmacro MUI_PAGE_FINISH
!macroend

; =============================================================================
; UNINSTALLER HOOKS
; =============================================================================
!else

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "$(HDREZKA_UNWELCOME_TITLE)"
  !define MUI_WELCOMEPAGE_TEXT "$(HDREZKA_UNWELCOME_TEXT)"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.HdrezkaStyleWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.HdrezkaStyleInstallModePage
!macroend

!macro customUninstallPage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.HdrezkaStyleFinishPage
!macroend

!endif

; =============================================================================
; POST-PAGE STYLING FUNCTIONS & LOCALIZATION (runs after assistedInstaller & addLangs)
; =============================================================================
!macro customHeader
  BrandingText "HDREZKA v${VERSION}  ·  Neon Ember Cinema"

  !ifndef BUILD_UNINSTALLER
    Function HdrezkaGuiInit
      CreateFont $HdrezkaFontTitle "Segoe UI" 13 700
      CreateFont $HdrezkaFontHeader "Segoe UI" 10 700
      CreateFont $HdrezkaFontBody "Segoe UI" 9 400
      CreateFont $HdrezkaFontSmall "Segoe UI" 8 400

      !insertmacro HDREZKA_APPLY_DARK_CHROME $HdrezkaFontHeader $HdrezkaFontBody
    FunctionEnd

    Function HdrezkaStyleWelcomePage
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
      SendMessage $mui.WelcomePage.Title ${WM_SETFONT} $HdrezkaFontTitle 0
      SetCtlColors $mui.WelcomePage.Title 0xFFFFFF 0x0B070A
      SendMessage $mui.WelcomePage.Text ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $mui.WelcomePage.Text 0xD8CDD4 0x0B070A
    FunctionEnd

    Function HdrezkaStyleInstallModePage
      SetCtlColors $MultiUser.InstallModePage 0xF5F0F3 0x0B070A
      SendMessage $MultiUser.InstallModePage.Text ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $MultiUser.InstallModePage.Text 0xF5F0F3 0x0B070A

      SendMessage $RadioButtonLabel1 ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $RadioButtonLabel1 0xC4B4BE 0x0B070A

      System::Call 'uxtheme::SetWindowTheme(p $MultiUser.InstallModePage.AllUsers, w " ", w " ")'
      System::Call 'uxtheme::SetWindowTheme(p $MultiUser.InstallModePage.CurrentUser, w " ", w " ")'
      SendMessage $MultiUser.InstallModePage.AllUsers ${WM_SETFONT} $HdrezkaFontBody 0
      SendMessage $MultiUser.InstallModePage.CurrentUser ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $MultiUser.InstallModePage.AllUsers 0xF5F0F3 0x0B070A
      SetCtlColors $MultiUser.InstallModePage.CurrentUser 0xF5F0F3 0x0B070A
    FunctionEnd

    Function HdrezkaStyleInstFilesPage
      SetCtlColors $mui.InstFilesPage 0xF5F0F3 0x0B070A
      SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $mui.InstFilesPage.Text 0xF5F0F3 0x0B070A
      SetCtlColors $mui.InstFilesPage.Log 0xC4B4BE 0x140E12

      ; Neon Ember progress bar (#FF333D -> COLORREF 0x003D33FF on #1D141A -> 0x001A141D)
      System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w "", w "")'
      SendMessage $mui.InstFilesPage.ProgressBar ${HDREZKA_PBM_SETBKCOLOR} 0 0x001A141D
      SendMessage $mui.InstFilesPage.ProgressBar ${HDREZKA_PBM_SETBARCOLOR} 0 0x003D33FF
    FunctionEnd

    Function HdrezkaStyleFinishPage
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
      SendMessage $mui.FinishPage.Title ${WM_SETFONT} $HdrezkaFontTitle 0
      SetCtlColors $mui.FinishPage.Title 0xFFFFFF 0x0B070A
      SendMessage $mui.FinishPage.Text ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $mui.FinishPage.Text 0xD8CDD4 0x0B070A

      System::Call 'uxtheme::SetWindowTheme(p $mui.FinishPage.Run, w " ", w " ")'
      SendMessage $mui.FinishPage.Run ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $mui.FinishPage.Run 0xF5F0F3 0x0B070A

      SendMessage $mui.FinishPage.Link ${WM_SETFONT} $HdrezkaFontBody 0
      SetCtlColors $mui.FinishPage.Link 0xFF7A00 0x0B070A
    FunctionEnd

    ; --- English ---
    LangString HDREZKA_WELCOME_TITLE ${LANG_ENGLISH} "Welcome to HDREZKA"
    LangString HDREZKA_WELCOME_TEXT ${LANG_ENGLISH} "This wizard will install HDREZKA v${VERSION} on your PC.$\r$\n$\r$\n• Movies, series & anime in Full HD / 4K$\r$\n• Ad-free player with remembered voiceover$\r$\n• Watch history auto-sync with Android$\r$\n$\r$\nClick Next to continue."
    LangString HDREZKA_DIR_TITLE ${LANG_ENGLISH} "Location & Shortcuts"
    LangString HDREZKA_DIR_SUBTITLE ${LANG_ENGLISH} "Choose where to install HDREZKA and which shortcuts to create."
    LangString HDREZKA_DIR_LABEL ${LANG_ENGLISH} "Destination folder"
    LangString HDREZKA_DIR_BROWSE ${LANG_ENGLISH} "Browse..."
    LangString HDREZKA_DIR_BROWSE_TITLE ${LANG_ENGLISH} "Select installation folder for HDREZKA"
    LangString HDREZKA_DIR_SPACE_FMT ${LANG_ENGLISH} "Space required: ~$3 MB  ·  Available on drive: $6 GB"
    LangString HDREZKA_SHORTCUTS_LABEL ${LANG_ENGLISH} "Additional shortcuts"
    LangString HDREZKA_CHK_DESKTOP ${LANG_ENGLISH} "Create Desktop shortcut"
    LangString HDREZKA_CHK_STARTMENU ${LANG_ENGLISH} "Create Start Menu shortcut"
    LangString HDREZKA_FINISH_TITLE ${LANG_ENGLISH} "HDREZKA Is Ready"
    LangString HDREZKA_FINISH_TEXT ${LANG_ENGLISH} "HDREZKA v${VERSION} has been successfully installed on your computer.$\r$\n$\r$\nClick Finish to close setup and start watching."
    LangString HDREZKA_FINISH_RUN ${LANG_ENGLISH} "Launch HDREZKA now"
    LangString HDREZKA_FINISH_LINK ${LANG_ENGLISH} "Join @HDRezkaPC on Telegram"

    ; --- Russian ---
    LangString HDREZKA_WELCOME_TITLE ${LANG_RUSSIAN} "Добро пожаловать в HDREZKA"
    LangString HDREZKA_WELCOME_TEXT ${LANG_RUSSIAN} "Мастер установит HDREZKA v${VERSION} на ваш ПК.$\r$\n$\r$\n• Фильмы, сериалы и аниме в Full HD / 4K$\r$\n• Плеер без рекламы с памятью озвучки$\r$\n• Синхронизация истории с Android$\r$\n$\r$\nНажмите «Далее», чтобы продолжить."
    LangString HDREZKA_DIR_TITLE ${LANG_RUSSIAN} "Папка установки и ярлыки"
    LangString HDREZKA_DIR_SUBTITLE ${LANG_RUSSIAN} "Выберите расположение HDREZKA и нужные ярлыки."
    LangString HDREZKA_DIR_LABEL ${LANG_RUSSIAN} "Папка установки"
    LangString HDREZKA_DIR_BROWSE ${LANG_RUSSIAN} "Обзор..."
    LangString HDREZKA_DIR_BROWSE_TITLE ${LANG_RUSSIAN} "Выберите папку для установки HDREZKA"
    LangString HDREZKA_DIR_SPACE_FMT ${LANG_RUSSIAN} "Требуется места: ~$3 МБ  ·  Свободно на диске: $6 ГБ"
    LangString HDREZKA_SHORTCUTS_LABEL ${LANG_RUSSIAN} "Ярлыки приложения"
    LangString HDREZKA_CHK_DESKTOP ${LANG_RUSSIAN} "Создать ярлык на рабочем столе"
    LangString HDREZKA_CHK_STARTMENU ${LANG_RUSSIAN} "Создать ярлык в меню «Пуск»"
    LangString HDREZKA_FINISH_TITLE ${LANG_RUSSIAN} "Установка HDREZKA завершена"
    LangString HDREZKA_FINISH_TEXT ${LANG_RUSSIAN} "HDREZKA v${VERSION} успешно установлена на ваш компьютер.$\r$\n$\r$\nНажмите «Готово», чтобы завершить установку и начать просмотр."
    LangString HDREZKA_FINISH_RUN ${LANG_RUSSIAN} "Запустить HDREZKA сейчас"
    LangString HDREZKA_FINISH_LINK ${LANG_RUSSIAN} "Сообщество @HDRezkaPC в Telegram"

    ; --- Ukrainian ---
    LangString HDREZKA_WELCOME_TITLE ${LANG_UKRAINIAN} "Ласкаво просимо до HDREZKA"
    LangString HDREZKA_WELCOME_TEXT ${LANG_UKRAINIAN} "Майстер встановить HDREZKA v${VERSION} на ваш ПК.$\r$\n$\r$\n• Фільми, серіали та аніме у Full HD / 4K$\r$\n• Плеєр без реклами з памʼяттю озвучення$\r$\n• Синхронізація історії з Android$\r$\n$\r$\nНатисніть «Далі», щоб продовжити."
    LangString HDREZKA_DIR_TITLE ${LANG_UKRAINIAN} "Папка встановлення та ярлики"
    LangString HDREZKA_DIR_SUBTITLE ${LANG_UKRAINIAN} "Оберіть розташування HDREZKA та потрібні ярлики."
    LangString HDREZKA_DIR_LABEL ${LANG_UKRAINIAN} "Папка встановлення"
    LangString HDREZKA_DIR_BROWSE ${LANG_UKRAINIAN} "Огляд..."
    LangString HDREZKA_DIR_BROWSE_TITLE ${LANG_UKRAINIAN} "Оберіть папку для встановлення HDREZKA"
    LangString HDREZKA_DIR_SPACE_FMT ${LANG_UKRAINIAN} "Потрібно місця: ~$3 МБ  ·  Вільно на диску: $6 ГБ"
    LangString HDREZKA_SHORTCUTS_LABEL ${LANG_UKRAINIAN} "Ярлики застосунку"
    LangString HDREZKA_CHK_DESKTOP ${LANG_UKRAINIAN} "Створити ярлик на робочому столі"
    LangString HDREZKA_CHK_STARTMENU ${LANG_UKRAINIAN} "Створити ярлик у меню «Пуск»"
    LangString HDREZKA_FINISH_TITLE ${LANG_UKRAINIAN} "Встановлення HDREZKA завершено"
    LangString HDREZKA_FINISH_TEXT ${LANG_UKRAINIAN} "HDREZKA v${VERSION} успішно встановлено на ваш компʼютер.$\r$\n$\r$\nНатисніть «Готово», щоб завершити встановлення та почати перегляд."
    LangString HDREZKA_FINISH_RUN ${LANG_UKRAINIAN} "Запустити HDREZKA зараз"
    LangString HDREZKA_FINISH_LINK ${LANG_UKRAINIAN} "Спільнота @HDRezkaPC у Telegram"
  !else
    Function un.HdrezkaGuiInit
      CreateFont $HdrezkaUnFontTitle "Segoe UI" 13 700
      CreateFont $HdrezkaUnFontHeader "Segoe UI" 10 700
      CreateFont $HdrezkaUnFontBody "Segoe UI" 9 400

      !insertmacro HDREZKA_APPLY_DARK_CHROME $HdrezkaUnFontHeader $HdrezkaUnFontBody
    FunctionEnd

    Function un.HdrezkaStyleWelcomePage
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
      SendMessage $mui.WelcomePage.Title ${WM_SETFONT} $HdrezkaUnFontTitle 0
      SetCtlColors $mui.WelcomePage.Title 0xFFFFFF 0x0B070A
      SendMessage $mui.WelcomePage.Text ${WM_SETFONT} $HdrezkaUnFontBody 0
      SetCtlColors $mui.WelcomePage.Text 0xD8CDD4 0x0B070A
    FunctionEnd

    Function un.HdrezkaStyleInstallModePage
      SetCtlColors $MultiUser.InstallModePage 0xF5F0F3 0x0B070A
      SendMessage $MultiUser.InstallModePage.Text ${WM_SETFONT} $HdrezkaUnFontBody 0
      SetCtlColors $MultiUser.InstallModePage.Text 0xF5F0F3 0x0B070A

      SendMessage $RadioButtonLabel1 ${WM_SETFONT} $HdrezkaUnFontBody 0
      SetCtlColors $RadioButtonLabel1 0xC4B4BE 0x0B070A

      System::Call 'uxtheme::SetWindowTheme(p $MultiUser.InstallModePage.AllUsers, w " ", w " ")'
      System::Call 'uxtheme::SetWindowTheme(p $MultiUser.InstallModePage.CurrentUser, w " ", w " ")'
      SendMessage $MultiUser.InstallModePage.AllUsers ${WM_SETFONT} $HdrezkaUnFontBody 0
      SendMessage $MultiUser.InstallModePage.CurrentUser ${WM_SETFONT} $HdrezkaUnFontBody 0
      SetCtlColors $MultiUser.InstallModePage.AllUsers 0xF5F0F3 0x0B070A
      SetCtlColors $MultiUser.InstallModePage.CurrentUser 0xF5F0F3 0x0B070A
    FunctionEnd

    Function un.HdrezkaStyleFinishPage
      ShowWindow $mui.Line.FullWindow ${SW_HIDE}
      SendMessage $mui.FinishPage.Title ${WM_SETFONT} $HdrezkaUnFontTitle 0
      SetCtlColors $mui.FinishPage.Title 0xFFFFFF 0x0B070A
      SendMessage $mui.FinishPage.Text ${WM_SETFONT} $HdrezkaUnFontBody 0
      SetCtlColors $mui.FinishPage.Text 0xD8CDD4 0x0B070A
    FunctionEnd

    LangString HDREZKA_UNWELCOME_TITLE ${LANG_ENGLISH} "Uninstall HDREZKA"
    LangString HDREZKA_UNWELCOME_TEXT ${LANG_ENGLISH} "This wizard will remove HDREZKA v${VERSION} from your computer.$\r$\n$\r$\nYour watch history, favorites, and settings are preserved unless removed manually.$\r$\n$\r$\nClick Next to continue."
    LangString HDREZKA_UNWELCOME_TITLE ${LANG_RUSSIAN} "Удаление HDREZKA"
    LangString HDREZKA_UNWELCOME_TEXT ${LANG_RUSSIAN} "Мастер удалит HDREZKA v${VERSION} с вашего компьютера.$\r$\n$\r$\nВаша история просмотров, избранное и настройки будут сохранены.$\r$\n$\r$\nНажмите «Далее», чтобы продолжить."
    LangString HDREZKA_UNWELCOME_TITLE ${LANG_UKRAINIAN} "Видалення HDREZKA"
    LangString HDREZKA_UNWELCOME_TEXT ${LANG_UKRAINIAN} "Майстер видалить HDREZKA v${VERSION} з вашого компʼютера.$\r$\n$\r$\nВаша історія переглядів, обране та налаштування будуть збережені.$\r$\n$\r$\nНатисніть «Далі», щоб продовжити."
  !endif
!macroend
