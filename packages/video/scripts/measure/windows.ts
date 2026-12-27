// Win64 timing and teardown checks for the isolated child processes.
import assert from "node:assert/strict";
import { dlopen, FFIType } from "bun:ffi";

assert(process.platform === "win32" && process.arch === "x64", "Requires Windows x64");
const { u32, u64, i32, ptr } = FFIType;
const { symbols: win } = dlopen("kernel32.dll", {
  OpenProcess: { args: [u32, i32, u32], returns: u64 },
  GetProcessTimes: { args: [u64, ptr, ptr, ptr, ptr], returns: i32 },
  GetSystemTimes: { args: [ptr, ptr, ptr], returns: i32 },
  WaitForSingleObject: { args: [u64, u32], returns: u32 },
  CloseHandle: { args: [u64], returns: i32 },
});

export function cpuTime(pid: number) {
  const handle = win.OpenProcess(0x101000, 0, pid); // SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION
  assert(handle, "Cannot open measured process");
  const creation = new BigUint64Array(1);
  const exit = new BigUint64Array(1);
  const kernel = new BigUint64Array(1);
  const user = new BigUint64Array(1);
  try {
    assert(win.GetProcessTimes(handle, creation, exit, kernel, user), "CPU time unavailable");
    assert.equal(win.WaitForSingleObject(handle, 0), 258, "Measured process did not stay alive");
    return Number(kernel[0] + user[0]) / 10_000;
  } finally {
    win.CloseHandle(handle);
  }
}

export function waitForExit(pid: number) {
  const handle = win.OpenProcess(0x100000, 0, pid);
  if (!handle) return; // Already gone.
  try {
    assert.equal(win.WaitForSingleObject(handle, 2000), 0, "Local engine has not exited");
  } finally {
    win.CloseHandle(handle);
  }
}

export function systemTime() {
  const idle = new BigUint64Array(1);
  const kernel = new BigUint64Array(1);
  const user = new BigUint64Array(1);
  assert(win.GetSystemTimes(idle, kernel, user));
  // The system kernel time already includes idle time.
  return { idle: Number(idle[0]), total: Number(kernel[0] + user[0]) };
}
