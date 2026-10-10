' Shows an auto-dismissing popup. Used by watch-roo-history.mjs to tell you when a repair has
' been written to disk, because Zoo Code keeps its session history in memory: the file is fixed
' within seconds, but the repair only takes effect after a window reload.
'
'   wscript.exe scripts\zoo-notify.vbs "message text"
'
' Popup(text, secondsBeforeAutoClose, title, icon) — 64 = information icon, 0 = modal buttons.
Dim shell
Set shell = CreateObject("WScript.Shell")
shell.Popup WScript.Arguments(0), 25, "Zoo Code task-history guard", 64
