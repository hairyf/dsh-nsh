// Remote workspace file, search, transfer and Git operations executed through
// DSH's official execution-host daemon (Node >= 24 + ripgrep). Zero Python.
import { createHash } from "node:crypto";

export const name = "nsh-exec-host-ops";
export const inject = ["connection", "execHosts"];

export async function remoteHandler(req, host) {
  const { fs, path, exec } = host;
  const SKIP_DIRS = new Set([".git", "node_modules", "target", "dist", "build", "__pycache__", ".venv", ".next"]);

  function sha256(str) {
    const data = new TextEncoder().encode(str);
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const bitLen = data.length * 8;
    const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(padded.length - 4, bitLen >>> 0, false);
    const w = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
  }

  function fail(code, message) {
    const err = new Error(`${code}: ${message}`);
    err.code = code;
    throw err;
  }

  function splitParts(rel, allowRoot = false) {
    if (typeof rel !== "string") fail("request", "expected a string");
    if (allowRoot && (rel === "" || rel === ".")) return [];
    if (new TextEncoder().encode(rel).length > 4096 || rel.includes("\0")) {
      fail("invalid-path", "invalid workspace path");
    }
    const segs = rel.split("/");
    if (segs.some((s) => s === "" || s === "." || s === "..")) {
      fail("invalid-path", "expected a relative workspace path");
    }
    return segs;
  }

  async function resolveInside(rootDir, rel, { allowRoot = false, leafMayNotExist = false } = {}) {
    const segs = splitParts(rel, allowRoot);
    const realRoot = await fs.realpath(rootDir);
    let cur = realRoot;
    for (let i = 0; i < segs.length; i++) {
      const next = path.join(cur, segs[i]);
      const isLeaf = i === segs.length - 1;
      try {
        const st = await fs.lstat(next);
        if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) {
          fail("invalid-path", "symbolic links and special files are not supported");
        }
        if (!isLeaf && !st.isDirectory()) fail("invalid-path", "expected a directory");
      } catch (err) {
        if (err?.code === "ENOENT" && isLeaf && leafMayNotExist) return next;
        if (err?.code === "ENOENT") fail("not-found", "No such file or directory");
        if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
        throw err;
      }
      cur = next;
    }
    return cur;
  }

  async function readUtf8(fullPath) {
    const st = await fs.lstat(fullPath).catch((err) => {
      if (err?.code === "ENOENT") fail("not-found", "No such file or directory");
      throw err;
    });
    if (st.isSymbolicLink() || !st.isFile()) fail("invalid-path", "expected a regular file");
    if (st.size > 1024 * 1024) fail("too-large", "file exceeds 1 MiB");
    const raw = await fs.readFile(fullPath);
    if (raw.byteLength > 1024 * 1024) fail("too-large", "file exceeds 1 MiB");
    for (let i = 0; i < raw.byteLength; i++) {
      if (raw[i] === 0) fail("binary", "cannot open binary data as text");
    }
    try {
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(raw), mode: st.mode };
    } catch {
      fail("binary", "expected UTF-8 text");
    }
  }

  async function walkFiles(baseDir, limit = 5000) {
    const out = [];
    const stack = [""];
    while (stack.length && out.length < limit) {
      const rel = stack.pop();
      const dir = rel ? path.join(baseDir, rel) : baseDir;
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const child = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) stack.push(child);
        } else if (entry.isFile()) {
          out.push(child);
          if (out.length >= limit) break;
        }
      }
    }
    return out;
  }

  async function gitSnapshot(realRoot) {
    const probe = await exec(["git", "rev-parse", "--is-inside-work-tree"], { cwd: realRoot });
    if (probe.exitCode !== 0 || probe.stdout.trim() !== "true") {
      return { isRepo: false, branch: "", changes: [], truncated: false, writable: false, fingerprint: "", head: "", push: null };
    }
    const topRes = await exec(["git", "rev-parse", "--show-toplevel"], { cwd: realRoot });
    const top = topRes.exitCode === 0 ? await fs.realpath(topRes.stdout.trim()).catch(() => "") : "";
    const writable = top === realRoot;
    let branch = (await exec(["git", "symbolic-ref", "--short", "HEAD"], { cwd: realRoot })).stdout.trim();
    const headRes = await exec(["git", "rev-parse", "HEAD"], { cwd: realRoot });
    const head = headRes.exitCode === 0 ? headRes.stdout.trim() : "";
    if (!branch) branch = head ? head.slice(0, 7) : "";
    const status = await exec(["git", "status", "--porcelain=v1", "-z", "-uall"], { cwd: realRoot });
    const changes = [];
    const tokens = status.stdout.split("\0");
    let truncated = false;
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      if (entry.length < 4) continue;
      const x = entry[0], y = entry[1];
      const filePath = entry.slice(3);
      if (x === "R" || x === "C") i++;
      const untracked = x === "?" && y === "?";
      const unmerged = x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D");
      const staged = !untracked && x !== " ";
      const unstaged = untracked || y !== " ";
      changes.push({
        path: filePath,
        status: untracked ? "?" : (x !== " " ? x : y),
        staged,
        unstaged,
        discardable: unstaged && !unmerged,
        indexStatus: x === " " ? "" : x,
        worktreeStatus: y === " " ? "" : y,
        unsupported: unmerged,
      });
      if (changes.length >= 500) { truncated = true; break; }
    }
    let push = null;
    if (writable && branch && head) {
      const up = await exec(["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { cwd: realRoot });
      if (up.exitCode === 0 && up.stdout.includes("/")) {
        const ref = up.stdout.trim();
        const slash = ref.indexOf("/");
        push = { remote: ref.slice(0, slash), branch: ref.slice(slash + 1) };
      } else {
        const remotes = (await exec(["git", "remote"], { cwd: realRoot })).stdout.split(/\r?\n/).filter(Boolean);
        if (remotes.length === 1) push = { remote: remotes[0], branch };
      }
    }
    const fingerprint = sha256(JSON.stringify([head, branch, status.stdout]));
    return { isRepo: true, branch, head, writable, fingerprint, push, changes, truncated };
  }

  const { op, root, params = {} } = req;

  if (op === "status") return { ok: true };

  if (op === "info") {
    const target = typeof params.path === "string" && params.path ? params.path : "~";
    const home = params.home || host.cwd;
    const expanded = target === "~" ? home : target.startsWith("~/") ? path.posix.join(home, target.slice(2)) : target;
    let resolved;
    try {
      resolved = await fs.realpath(expanded);
      const st = await fs.stat(resolved);
      if (!st.isDirectory()) fail("invalid-path", "target is not a directory");
    } catch (err) {
      if (err?.code === "ENOENT") fail("not-found", "Directory does not exist");
      if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
      throw err;
    }
    return { root: resolved, home, platform: host.platform };
  }

  if (op === "list") {
    const dir = await resolveInside(root, params.path ?? "", { allowRoot: true });
    const raw = await fs.readdir(dir, { withFileTypes: true }).catch((err) => {
      if (err?.code === "ENOENT") fail("not-found", "No such directory");
      if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
      throw err;
    });
    const base = params.path ? params.path.replace(/^\/+|\/+$/g, "") : "";
    const items = [];
    for (const entry of raw) {
      let kind = "other";
      if (entry.isDirectory()) kind = "dir";
      else if (entry.isFile()) kind = "file";
      else if (entry.isSymbolicLink()) kind = "link";
      let size = 0;
      if (kind === "file") {
        try { size = (await fs.lstat(path.join(dir, entry.name))).size; } catch {}
      }
      items.push({ name: entry.name, path: base ? `${base}/${entry.name}` : entry.name, kind, size });
    }
    items.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
    const truncated = items.length > 1000;
    return { entries: truncated ? items.slice(0, 1000) : items, truncated };
  }

  if (op === "read") {
    const full = await resolveInside(root, params.path);
    const { text } = await readUtf8(full);
    return { text: params.versionOnly ? "" : text, version: sha256(text) };
  }

  if (op === "write") {
    if (typeof params.text !== "string") fail("request", "expected text");
    if (new TextEncoder().encode(params.text).length > 1024 * 1024) fail("too-large", "file exceeds 1 MiB");
    const full = await resolveInside(root, params.path, { leafMayNotExist: true });
    const dir = path.dirname(full);
    const ver = params.version;
    if (ver === null) {
      try {
        await fs.writeFile(full, params.text, { encoding: "utf8", flag: "wx" });
      } catch (err) {
        if (err?.code === "EEXIST") fail("already-exists", "File already exists");
        if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
        throw err;
      }
      return { version: sha256(params.text) };
    }
    let mode;
    if (typeof ver === "string") {
      let existing;
      try { existing = await readUtf8(full); } catch (err) {
        if (err?.code === "not-found") fail("conflict", "file no longer exists");
        throw err;
      }
      if (sha256(existing.text) !== ver) fail("conflict", "file changed, reload before continuing");
      mode = existing.mode;
    }
    const tmp = path.join(dir, `.nsh-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    try {
      await fs.writeFile(tmp, params.text, { encoding: "utf8", mode: mode ? mode & 0o777 : 0o644 });
      await fs.rename(tmp, full);
    } catch (err) {
      await fs.unlink(tmp).catch(() => {});
      if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
      throw err;
    }
    return { version: sha256(params.text) };
  }

  if (op === "mkdir") {
    const full = await resolveInside(root, params.path, { leafMayNotExist: true });
    try { await fs.mkdir(full); } catch (err) {
      if (err?.code === "EEXIST") fail("already-exists", "File exists");
      if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
      throw err;
    }
    return {};
  }

  if (op === "rename") {
    const src = await resolveInside(root, params.path);
    const dst = await resolveInside(root, params.to, { leafMayNotExist: true });
    if (await fs.lstat(dst).then(() => true, () => false)) fail("already-exists", "Destination already exists");
    try { await fs.rename(src, dst); } catch (err) {
      if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
      throw err;
    }
    return {};
  }

  if (op === "delete") {
    const full = await resolveInside(root, params.path);
    const st = await fs.lstat(full);
    if (st.isDirectory()) {
      try { await fs.rmdir(full); } catch (err) {
        if (err?.code === "ENOTEMPTY" || err?.code === "EEXIST") fail("not-empty", "Directory is not empty");
        if (err?.code === "EACCES" || err?.code === "EPERM") fail("permission-denied", "Permission denied");
        throw err;
      }
      return {};
    }
    if (typeof params.version === "string") {
      const { text } = await readUtf8(full);
      if (sha256(text) !== params.version) fail("conflict", "file changed, reload before continuing");
    }
    await fs.unlink(full);
    return {};
  }

  if (op === "transfer") {
    const action = params.action;
    if (action === "upload") {
      const target = await resolveInside(root, params.path, { leafMayNotExist: true });
      if (await fs.lstat(target).then(() => true, () => false)) fail("already-exists", "File already exists");
      const tmp = path.join(path.dirname(target), `.nsh-upload-${String(params.token).replace(/[^a-zA-Z0-9-]/g, "")}`);
      await fs.writeFile(tmp, new Uint8Array(0), { flag: "wx" });
      return { tmp };
    }
    if (action === "write") {
      const target = await resolveInside(root, params.path, { leafMayNotExist: true });
      const tmp = path.join(path.dirname(target), `.nsh-upload-${String(params.token).replace(/[^a-zA-Z0-9-]/g, "")}`);
      const buf = Buffer.from(params.data, "base64");
      const fh = await fs.open(tmp, "r+");
      try { await fh.write(buf, 0, buf.length, params.offset); } finally { await fh.close(); }
      return {};
    }
    if (action === "download") {
      const full = await resolveInside(root, params.path);
      const st = await fs.lstat(full);
      if (!st.isFile()) fail("invalid-path", "expected a regular file");
      return { size: st.size };
    }
    if (action === "read") {
      const full = await resolveInside(root, params.path);
      const fh = await fs.open(full, "r");
      try {
        const size = Math.min(384 * 1024, Number(params.chunk) || 384 * 1024);
        const buf = Buffer.alloc(size);
        const { bytesRead } = await fh.read(buf, 0, size, params.offset);
        return { data: buf.subarray(0, bytesRead).toString("base64") };
      } finally { await fh.close(); }
    }
    if (action === "finish") {
      if (params.mode === "upload") {
        const target = await resolveInside(root, params.path, { leafMayNotExist: true });
        if (await fs.lstat(target).then(() => true, () => false)) fail("already-exists", "File already exists");
        const tmp = path.join(path.dirname(target), `.nsh-upload-${String(params.token).replace(/[^a-zA-Z0-9-]/g, "")}`);
        await fs.rename(tmp, target);
      }
      return {};
    }
    if (action === "cancel") {
      if (params.path && params.token) {
        try {
          const target = await resolveInside(root, params.path, { leafMayNotExist: true });
          const tmp = path.join(path.dirname(target), `.nsh-upload-${String(params.token).replace(/[^a-zA-Z0-9-]/g, "")}`);
          await fs.unlink(tmp).catch(() => {});
        } catch {}
      }
      return {};
    }
    fail("request", `unknown transfer action: ${action}`);
  }

  if (op === "findFiles") {
    const q = typeof params.query === "string" ? params.query.trim().toLowerCase() : "";
    const realRoot = await fs.realpath(root);
    let files;
    if (host.ripgrep) {
      const res = await exec([host.ripgrep, "--files", "--hidden", "--glob", "!.git/**"], { cwd: realRoot });
      files = res.stdout.split(/\r?\n/).filter(Boolean).map((p) => p.replaceAll("\\", "/"));
    } else {
      files = await walkFiles(realRoot, 5000);
    }
    const matched = q ? files.filter((p) => p.toLowerCase().includes(q)) : files;
    return { paths: matched.slice(0, 200) };
  }

  if (op === "search") {
    const query = typeof params.query === "string" ? params.query : "";
    if (!query) return { matches: [], truncated: false };
    const realRoot = await fs.realpath(root);
    const matches = [];
    let truncated = false;
    if (host.ripgrep) {
      const res = await exec(
        [host.ripgrep, "--no-heading", "--line-number", "--color=never", "-F", "--max-filesize", "1M", "--", query, "."],
        { cwd: realRoot },
      );
      for (const line of res.stdout.split(/\r?\n/)) {
        if (!line) continue;
        const m = /^(?:\.[\\/])?(.+?):(\d+):(.*)$/.exec(line);
        if (!m) continue;
        matches.push({ path: m[1].replaceAll("\\", "/"), line: Number(m[2]), text: m[3].slice(0, 400) });
        if (matches.length >= 200) { truncated = true; break; }
      }
      return { matches, truncated };
    }
    const files = await walkFiles(realRoot, 2000);
    for (const rel of files) {
      try {
        const { text } = await readUtf8(path.join(realRoot, rel));
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(query)) {
            matches.push({ path: rel, line: i + 1, text: lines[i].slice(0, 400) });
            if (matches.length >= 200) return { matches, truncated: true };
          }
        }
      } catch {}
    }
    return { matches, truncated };
  }

  if (op === "git") {
    return await gitSnapshot(await fs.realpath(root));
  }

  if (op === "gitStage" || op === "gitDiscard" || op === "gitCommit" || op === "gitPush") {
    const realRoot = await fs.realpath(root);
    const snap = await gitSnapshot(realRoot);
    if (!snap.isRepo || !snap.writable) fail("git-readonly", "Repository is read-only");
    if (typeof params.expected === "string" && params.expected !== snap.fingerprint) {
      fail("conflict", "Repository status changed");
    }
    if (op === "gitStage") {
      const rel = splitParts(params.path).join("/");
      const args = params.stage
        ? ["git", "add", "--", rel]
        : snap.head
          ? ["git", "reset", "HEAD", "--", rel]
          : ["git", "rm", "--cached", "--", rel];
      const res = await exec(args, { cwd: realRoot });
      if (res.exitCode !== 0) fail("git-stage", res.stderr.trim() || "Stage failed");
      return {};
    }
    if (op === "gitDiscard") {
      if (params.confirmed !== true) fail("request", "Confirmation required");
      const rel = splitParts(params.path).join("/");
      const item = snap.changes.find((c) => c.path === rel);
      if (!item || !item.discardable) fail("conflict", "File cannot be discarded");
      if (item.status === "?") {
        await fs.unlink(await resolveInside(root, rel));
      } else {
        const res = await exec(["git", "checkout", "--", rel], { cwd: realRoot });
        if (res.exitCode !== 0) fail("git-discard", res.stderr.trim() || "Discard failed");
      }
      return {};
    }
    if (op === "gitCommit") {
      const msg = typeof params.message === "string" ? params.message.trim() : "";
      if (!msg || msg.length > 65536) fail("git-message", "Invalid commit message");
      const nameRes = await exec(["git", "config", "user.name"], { cwd: realRoot });
      const emailRes = await exec(["git", "config", "user.email"], { cwd: realRoot });
      if (!nameRes.stdout.trim() || !emailRes.stdout.trim()) fail("git-identity", "Git user.name or user.email not set");
      const signRes = await exec(["git", "config", "--bool", "commit.gpgsign"], { cwd: realRoot });
      if (signRes.stdout.trim() === "true") fail("git-signing", "GPG signing enabled");
      const res = await exec(["git", "commit", "-m", msg], { cwd: realRoot });
      if (res.exitCode !== 0) fail("git-commit", res.stderr.trim() || "Commit failed");
      const hash = (await exec(["git", "rev-parse", "--short", "HEAD"], { cwd: realRoot })).stdout.trim();
      return { hash };
    }
    if (op === "gitPush") {
      const target = params.target;
      if (!target || typeof target.remote !== "string" || typeof target.branch !== "string") {
        fail("request", "Invalid push target");
      }
      const res = await exec(["git", "push", "--", target.remote, `HEAD:${target.branch}`], { cwd: realRoot });
      if (res.exitCode !== 0) fail("git-push", res.stderr.trim() || "Push failed");
      return {};
    }
  }

  if (op === "diff") {
    const rel = splitParts(params.path).join("/");
    const realRoot = await fs.realpath(root);
    const scope = params.scope || "all";
    const tracked = await exec(["git", "ls-files", "--error-unmatch", "--", rel], { cwd: realRoot });
    if (tracked.exitCode !== 0) {
      if (scope === "staged") return { text: "", truncated: false };
      const { text } = await readUtf8(await resolveInside(root, rel));
      const lines = text.split("\n");
      return { text: `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => "+" + l).join("\n")}\n`, truncated: false };
    }
    const clamp = (s, tr) => ({
      text: s.length > 512 * 1024 ? s.slice(0, 512 * 1024) : s,
      truncated: s.length > 512 * 1024 || tr,
    });
    if (scope === "staged") {
      const res = await exec(["git", "diff", "--cached", "--no-color", "--", rel], { cwd: realRoot });
      return clamp(res.stdout, res.stdoutTruncated);
    }
    if (scope === "unstaged") {
      const res = await exec(["git", "diff", "--no-color", "--", rel], { cwd: realRoot });
      return clamp(res.stdout, res.stdoutTruncated);
    }
    const stagedRes = await exec(["git", "diff", "--cached", "--no-color", "--", rel], { cwd: realRoot });
    const unstagedRes = await exec(["git", "diff", "--no-color", "--", rel], { cwd: realRoot });
    if (stagedRes.stdout && unstagedRes.stdout) {
      const combined = stagedRes.stdout + (stagedRes.stdout.endsWith("\n") ? "" : "\n") + unstagedRes.stdout;
      const split = stagedRes.stdout.length + (stagedRes.stdout.endsWith("\n") ? 0 : 1);
      return { ...clamp(combined, stagedRes.stdoutTruncated || unstagedRes.stdoutTruncated), split };
    }
    const single = stagedRes.stdout || unstagedRes.stdout;
    return clamp(single, stagedRes.stdoutTruncated || unstagedRes.stdoutTruncated);
  }

  fail("request", `unsupported op: ${op}`);
}

export function apply(ctx) {
  const runner = ctx.execHosts.define(remoteHandler);

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: "/api/nsh-exec-host/call",
        methods: ["POST"],
        requestBody: "buffered",
        async fetch(request) {
          const body = await request.json().catch(() => null);
          if (!body || typeof body.handle !== "string" || typeof body.op !== "string") {
            return Response.json({ ok: false, error: "request: invalid payload" }, { status: 400 });
          }
          try {
            const handle = ctx.execHosts.handle(body.handle);
            const params = body.params && typeof body.params === "object" ? { ...body.params } : {};
            if (body.op === "info") {
              const caps = await ctx.execHosts.capabilities(handle, { signal: request.signal });
              params.home = caps.home;
            }
            const value = await runner(
              handle,
              { op: body.op, root: body.root ?? "", params },
              { signal: request.signal },
            );
            if (body.op === "read" && typeof value?.text === "string" && !value.version) {
              value.version = createHash("sha256").update(value.text, "utf8").digest("hex");
            }
            return Response.json({ ok: true, value });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            const code = error?.code;
            const text =
              code === "EXEC_HOST_UNKNOWN" || msg.includes("unknown")
                ? `ssh/unknown-host: ${msg}`
                : msg;
            return Response.json({ ok: false, error: text }, { status: 200 });
          }
        },
      }),
    "/api/nsh-exec-host/call",
  );
}
