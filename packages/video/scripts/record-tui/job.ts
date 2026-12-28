import assert from "node:assert/strict";
import { dlopen } from "bun:ffi";

// An unnamed, non-inheritable Windows job, assigned before cmd receives its
// first key. If capture crashes, closing its last handle reaps only this tree.
export function ownShell(pid: number) {
  assert(process.platform === "win32" && process.arch === "x64");
  const win = dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
    SetInformationJobObject: { args: ["ptr", "u32", "ptr", "u32"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
    AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
    CloseHandle: { args: ["ptr"], returns: "i32" },
  }).symbols;
  const job = win.CreateJobObjectW(null, null);
  assert(job, "Cannot create private recording job");
  const close = () => {
    win.CloseHandle(job);
  };
  try {
    const info = Buffer.alloc(144); // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, Win64
    info.writeUInt32LE(0x2000, 16); // LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    assert(
      win.SetInformationJobObject(job, 9, info, info.length),
      "Cannot configure recording job",
    );
    const handle = win.OpenProcess(0x101, 0, pid); // PROCESS_SET_QUOTA | PROCESS_TERMINATE
    assert(handle, "Cannot open demo shell");
    try {
      assert(win.AssignProcessToJobObject(job, handle), "Cannot isolate demo shell");
    } finally {
      win.CloseHandle(handle);
    }
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
