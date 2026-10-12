' Runs the Zoo Code task-history watcher with no console window.
'
' Installed into the per-user Startup folder so the guard is always running at logon,
' whichever workspace VS Code has open (the watcher is global - it guards the extension's
' whole task store, not one project). No admin rights needed.
'
' The settings, and why:
'
'   --prune-over=200000  --keep=120
'       Condense a thread once a request reaches ~200k tokens, keeping ~100k. This shortens the
'       FILE, which is what a reload reads, so a reload restores a small session.
'
'   --warn-over=200000
'       The extension sends its SESSION history, held in memory, not the file. That grows without
'       bound during a session, and its own trim - the one that can cut an assistant tool_calls
'       away from its tool results, or duplicate a call id, and so produce the 400s - is driven
'       by it. Measured: one failure landed at 247k tokens, another at 643k. So prompt a reload
'       at 200k, which is ~45k before the earliest failure seen. Reload when it says so.
'
' Absolute paths are intentional: a logon launcher has no working directory, and the watcher
' resolves its helper scripts relative to the current directory.
'
' Stop it permanently with:
'   del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\zoo-watch.vbs"
Dim shell, cmd
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\dchy\Documents\VSCode\PersonalAssistant"
cmd = """C:\Program Files\nodejs\node.exe"" ""C:\Users\dchy\Documents\VSCode\PersonalAssistant\scripts\watch-roo-history.mjs"" --prune-over=200000 --keep=120 --warn-over=200000"
shell.Run cmd, 0, False
