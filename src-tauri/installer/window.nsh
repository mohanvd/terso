; The window an install is watched in.
;
; The stock one is a page of a wizard: a white header, a list of file names, and
; Back, Next and Cancel, none of which can be pressed. Nothing is asked here
; (see "no wizard" in installer.nsi), so what is left is a name, a sign that
; something is happening, and a word for what.
;
; Only the look is changed. The page underneath is still NSIS's own, shrunk to
; nothing because NSIS shows it again whatever is done to hide it, and the
; section it runs does not know any of this is here. Everything is drawn with
; what Windows already has, so there is no plugin to ship.
;
; Included before the sections, because the archive is one solid block: a
; bitmap filed behind FFmpeg would have to wait for FFmpeg to be unpacked.

!define WINDOW_GROUND 0x161513 ; --cd-bg
!define WINDOW_TRACK 0x34312D  ; --cd-line
!define WINDOW_ACCENT 0xF1EDE5   ; --cd-accent
!define WINDOW_MUTED 0xABA59C  ; --cd-text-muted

; The same colours for calls that want them blue first.
!define WINDOW_GROUND_BGR 0x131516
!define WINDOW_TRACK_BGR 0x2D3134
!define WINDOW_ACCENT_BGR 0xE5EDF1

Var WindowScale ; what Windows is set to, in percent
Var WindowBar
Var WindowWords
Var WindowName
Var WindowFont

; A length on a screen at 100%, as it is on this one.
!macro WINDOW_PX OUT LENGTH
  IntOp ${OUT} ${LENGTH} * $WindowScale
  IntOp ${OUT} ${OUT} / 100
!macroend

; A control of ours on the outer window, at a place measured at 100%.
!macro WINDOW_ADD OUT CLASS WORDS STYLE X Y W H
  !insertmacro WINDOW_PX $1 ${X}
  !insertmacro WINDOW_PX $2 ${Y}
  !insertmacro WINDOW_PX $3 ${W}
  !insertmacro WINDOW_PX $4 ${H}
  ; WS_CHILD | WS_VISIBLE
  System::Call 'user32::CreateWindowEx(i 0, t "${CLASS}", t "${WORDS}", i 0x50000000|${STYLE}, i r1, i r2, i r3, i r4, p $HWNDPARENT, p 0, p 0, p 0) p .s'
  Pop ${OUT}
!macroend

Function WindowShow
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6

  ; Missing before Windows 10 1607, which leaves the letters "error" here.
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .s'
  Pop $0
  !ifdef WINDOW_TEST_DPI
    StrCpy $0 ${WINDOW_TEST_DPI}
  !endif
  ${If} $0 == "error"
  ${OrIf} $0 < 96
    StrCpy $0 96
  ${EndIf}
  IntOp $WindowScale $0 * 100
  IntOp $WindowScale $WindowScale / 96

  ; Everything the wizard put on its frame.
  ${For} $0 1 3
    GetDlgItem $1 $HWNDPARENT $0
    ShowWindow $1 ${SW_HIDE}
    ; NSIS shows these again when an install fails, so they are left no size.
    ; SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE
    System::Call 'user32::SetWindowPos(p r1, p 0, i 0, i 0, i 0, i 0, i 0x16)'
  ${Next}
  ${For} $0 1028 1050
    GetDlgItem $1 $HWNDPARENT $0
    ${If} $1 <> 0
      ShowWindow $1 ${SW_HIDE}
    ${EndIf}
  ${Next}
  GetDlgItem $1 $HWNDPARENT 1256
  ShowWindow $1 ${SW_HIDE}
  FindWindow $1 "#32770" "" $HWNDPARENT
  ; SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE
  System::Call 'user32::SetWindowPos(p r1, p 0, i 0, i 0, i 0, i 0, i 0x16)'

  ; No title bar and no frame: the name is in the middle of the window already,
  ; and none of its buttons did anything while files were being copied. What is
  ; left of the style keeps the taskbar button, which still minimises it.
  ; WS_CAPTION | WS_THICKFRAME | WS_MAXIMIZEBOX | DS_MODALFRAME
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -16) i .r0'
  IntOp $1 0x00C50080 ~
  IntOp $0 $0 & $1
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i r0)'
  ; WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -20) i .r0'
  IntOp $1 0x301 ~
  IntOp $0 $0 & $1
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -20, i r0)'
  ; SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i 0, i 0, i 0x37)'

  ; Round corners, the shadow that comes with them, and a hairline edge.
  ; Windows 10 knows neither and leaves it square.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i ${WINDOW_TRACK_BGR}, i 4)'
  SetCtlColors $HWNDPARENT "" ${WINDOW_GROUND}

  ; 460 by 380, and still in the middle of the screen.
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, @ r0)'
  System::Call '*$0(i .r1, i .r2, i .r3, i .r4)'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, @ r0)'
  System::Call '*$0(i, i, i .r5, i .r6)'
  IntOp $3 $3 - $1 ; how wide it was
  IntOp $4 $4 - $2
  IntOp $5 $3 - $5 ; how much of that is frame
  IntOp $6 $4 - $6
  !insertmacro WINDOW_PX $0 460
  IntOp $5 $5 + $0
  !insertmacro WINDOW_PX $0 380
  IntOp $6 $6 + $0
  IntOp $3 $3 - $5
  IntOp $3 $3 / 2
  IntOp $1 $1 + $3
  IntOp $4 $4 - $6
  IntOp $4 $4 / 2
  IntOp $2 $2 + $4
  ; SWP_NOZORDER | SWP_NOACTIVATE
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r5, i r6, i 0x14)'

  ; The name, drawn for this scale or the nearest below it.
  InitPluginsDir
  ${If} $WindowScale >= 300
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-300.bmp"
  ${ElseIf} $WindowScale >= 250
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-250.bmp"
  ${ElseIf} $WindowScale >= 200
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-200.bmp"
  ${ElseIf} $WindowScale >= 175
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-175.bmp"
  ${ElseIf} $WindowScale >= 150
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-150.bmp"
  ${ElseIf} $WindowScale >= 125
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-125.bmp"
  ${Else}
    File "/oname=$PLUGINSDIR\lockup.bmp" "${WINDOW_ART}\lockup-100.bmp"
  ${EndIf}
  ; SS_BITMAP | SS_CENTERIMAGE. Its words are for a screen reader.
  !insertmacro WINDOW_ADD $WindowName "STATIC" "${PRODUCTNAME}" 0x20E 0 96 460 92
  SetCtlColors $WindowName "" ${WINDOW_GROUND}
  ; IMAGE_BITMAP, LR_LOADFROMFILE, then STM_SETIMAGE
  System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\lockup.bmp", i 0, i 0, i 0, i 0x10) p .r0'
  SendMessage $WindowName 0x172 0 $0

  ; A bar that moves without saying how far along it is. NSIS counts lines of
  ; the script, not bytes, so its own stood at 15% for nearly the whole install
  ; and then jumped to the end.
  !insertmacro WINDOW_ADD $WindowBar "msctls_progress32" "" 0x9 40 324 380 4
  System::Call 'uxtheme::SetWindowTheme(p $WindowBar, w "", w "")'
  ; Without its theme it has a sunken edge, which at this height is all of it.
  System::Call 'user32::SetWindowLong(p $WindowBar, i -20, i 0)'
  ; SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
  System::Call 'user32::SetWindowPos(p $WindowBar, p 0, i 0, i 0, i 0, i 0, i 0x37)'
  SendMessage $WindowBar 0x2001 0 ${WINDOW_TRACK_BGR} ; PBM_SETBKCOLOR
  SendMessage $WindowBar 0x409 0 ${WINDOW_ACCENT_BGR}   ; PBM_SETBARCOLOR
  ; PBM_SETMARQUEE. It steps the same few pixels whatever the scale is, so a
  ; longer bar is stepped more often.
  IntOp $0 2000 / $WindowScale
  SendMessage $WindowBar 0x40A 1 $0

  ; SS_CENTER | SS_NOPREFIX
  !insertmacro WINDOW_ADD $WindowWords "STATIC" "" 0x81 40 284 380 24
  CreateFont $WindowFont "Segoe UI" 10 400
  SendMessage $WindowWords ${WM_SETFONT} $WindowFont 1
  SetCtlColors $WindowWords ${WINDOW_MUTED} ${WINDOW_GROUND}
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayName"
  ${If} $0 == ""
    SendMessage $WindowWords ${WM_SETTEXT} 0 "STR:Installing ${PRODUCTNAME}"
  ${Else}
    SendMessage $WindowWords ${WM_SETTEXT} 0 "STR:Updating ${PRODUCTNAME} to ${VERSION}"
  ${EndIf}

  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Runs when the section has finished, whichever way it went. After a good one
; the window closes by itself; after a bad one it has to say so, and needs
; something to press.
Function WindowLeave
  IfAbort 0 done
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  ShowWindow $WindowBar ${SW_HIDE}
  ; Most often a file that was in use, which NSIS has already named in a box.
  SendMessage $WindowWords ${WM_SETTEXT} 0 "STR:${PRODUCTNAME} was not installed.$\r$\nClose it if it is open, then try again."
  !insertmacro WINDOW_PX $1 40
  !insertmacro WINDOW_PX $2 236
  !insertmacro WINDOW_PX $3 380
  !insertmacro WINDOW_PX $4 44
  System::Call 'user32::SetWindowPos(p $WindowWords, p 0, i r1, i r2, i r3, i r4, i 0x14)'
  ; A button of ours, because NSIS writes "Cancel" on its own again as soon as
  ; this returns. It carries the same number, which is what closes the window.
  ; WS_TABSTOP | BS_DEFPUSHBUTTON
  !insertmacro WINDOW_ADD $0 "BUTTON" "Close" 0x10001 180 304 100 32
  System::Call 'user32::SetWindowLong(p r0, i -12, i 2)' ; GWL_ID
  SendMessage $0 ${WM_SETFONT} $WindowFont 1
  System::Call 'uxtheme::SetWindowTheme(p r0, w "DarkMode_Explorer", p 0)'
  System::Call 'user32::SetFocus(p r0)'
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  done:
FunctionEnd
