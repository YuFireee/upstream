import {
  isLanguageServerExecutable,
  parseNetstatPorts,
  parseWin32ProcessCandidates,
  runCommand,
} from "./shared.js";
import type { PlatformAdapter } from "./types.js";

const POWERSHELL = "powershell.exe";
const DISCOVER_PROCESS_COMMAND =
  "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'language_server*' } | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress";

export const win32Adapter: PlatformAdapter = {
  id: "win32",

  async isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException)?.code === "EPERM";
    }
  },

  async discoverFromProcess() {
    try {
      const output = await runCommand(POWERSHELL, [
        "-NoProfile",
        "-Command",
        DISCOVER_PROCESS_COMMAND,
      ]);
      return parseWin32ProcessCandidates(output);
    } catch {
      return [];
    }
  },

  async discoverPortsForPid(pid) {
    try {
      const output = await runCommand("netstat", ["-ano"]);
      return parseNetstatPorts(output, pid);
    } catch {
      return [];
    }
  },
};
