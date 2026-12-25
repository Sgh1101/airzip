Option Explicit
Dim fso, shell, scriptDir, appRoot, electronExe, cmd, i, arg
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
appRoot = fso.GetParentFolderName(scriptDir)
electronExe = fso.BuildPath(appRoot, "node_modules\electron\dist\electron.exe")

cmd = Chr(34) & electronExe & Chr(34) & " " & Chr(34) & appRoot & Chr(34)
For i = 0 To WScript.Arguments.Count - 1
  arg = WScript.Arguments(i)
  cmd = cmd & " " & Chr(34) & arg & Chr(34)
Next

shell.Run cmd, 0, False
