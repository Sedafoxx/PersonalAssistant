' Runs the Zoo Code task-history watcher with no console window.
'
' Installed into the per-user Startup folder so the guard is always running at logon,
' whichever workspace VS Code has open (the watcher is global - it guards the extension's
' whole task store, not one project). No admin rights needed.
'
' The thresholds matter: `--prune-over=200000` condenses a thread as soon as a request reaches
' ~200k tokens, keeping only ~100k of recent conversation, which sits well below the point at
' which the extension starts trimming a conversation to fit. Trimming is what cuts an assistant
' tool_calls away from its tool results, and its own converter then emits the orphan `tool`
' message DeepSeek rejects with "must be a response to a preceding message with 'tool_calls'".
'
' Absolute paths are intentional: a logon launcher has no working directory, and the watcher
' resolves its helper scripts relative to the current directory.
'
' Stop it permanently with:
'   del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\zoo-watch.vbs"
Dim shell, cmd
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\dchy\Documents\VSCode\PersonalAssistant"
cmd = """C:\Program Files\nodejs\node.exe"" ""C:\Users\dchy\Documents\VSCode\PersonalAssistant\scripts\watch-roo-history.mjs"" --prune-over=200000 --keep=120"
shell.Run cmd, 0, False
