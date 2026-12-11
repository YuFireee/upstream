Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)

Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = repoRoot
shell.Run "node """ & repoRoot & "\scripts\start-tailscale.mjs"" --watch-antigravity", 0, False
