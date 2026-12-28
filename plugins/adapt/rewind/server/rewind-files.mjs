import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";

const maxBytes = 8 * 1024 * 1024;
const hash = (data) => createHash("sha256").update(data).digest("hex");

function targets({ name, arguments: args = {} }) {
  if (name === "write" || name === "edit") return [args.file_path];
  if (name !== "apply_patch" || typeof args.input !== "string") return [];
  const headers = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;
  return [...new Set(Array.from(args.input.matchAll(headers), (match) => match[1].trim()))];
}

function atomic(file, data) {
  const temp = file + "." + randomUUID();
  try {
    fs.writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function directory(parent, name) {
  const dir = path.join(parent, name);
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Invalid snapshot directory");
  return dir;
}

// Keep session IDs and message IDs out of file names. Only bytes referenced by
// a confirmed mutation or a later checkpoint are published under their digest.
function journal(home, sessionId, cwd) {
  const dir = directory(directory(home, "nsh-rewind-v1"), hash(sessionId));
  const file = path.join(dir, "index.json");
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return { dir, file, cwd, checkpoints: [] };
  if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes)
    throw Error("Invalid snapshot index");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (data.cwd !== cwd || !Array.isArray(data.checkpoints))
    throw Error("Invalid snapshot workspace");
  return { dir, file, cwd, checkpoints: data.checkpoints };
}

function save({ file, dir, cwd, checkpoints }) {
  const prune = checkpoints.length > 100;
  const kept = checkpoints.slice(-100);
  const index = JSON.stringify({ cwd, checkpoints: kept });
  if (Buffer.byteLength(index) > maxBytes) throw Error("Snapshot index too large");
  atomic(file, index);
  if (!prune) return;
  const used = new Set(kept.flatMap((point) => point.files.map((file) => file.digest)));
  for (const name of fs.readdirSync(dir)) {
    if (/^[0-9a-f]{64}$/.test(name) && !used.has(name)) fs.unlinkSync(path.join(dir, name));
  }
}

function capture(cwd, name) {
  const unsafe = { path: name, kind: "skipped", reason: "unsafe" };
  const parts = name.split("/");
  if (parts.some((part) => !part || /[:\\]|[. ]$/.test(part))) return unsafe;
  let file = cwd;
  let stat;
  for (const part of parts) {
    file = path.join(file, part);
    stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { path: name, kind: "absent" };
    if (stat.isSymbolicLink()) return unsafe;
  }
  if (!stat.isFile() || stat.nlink !== 1) return unsafe;
  if (stat.size > maxBytes) return { ...unsafe, reason: "oversized" };
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.nlink !== 1) return unsafe;
    const bytes = Buffer.alloc(stat.size);
    if (fs.readSync(fd, bytes) !== stat.size || fs.fstatSync(fd).mtimeMs !== stat.mtimeMs)
      return unsafe;
    return { path: name, kind: "file", digest: hash(bytes), mode: stat.mode & 0o777, bytes };
  } finally {
    fs.closeSync(fd);
  }
}

function preimage(cwd, name) {
  try {
    return capture(cwd, name);
  } catch {
    return { path: name, kind: "skipped", reason: "unsafe" };
  }
}

function persist(dir, { bytes, ...entry }) {
  if (bytes) {
    const blob = path.join(dir, entry.digest);
    if (!fs.existsSync(blob)) atomic(blob, bytes);
  }
  return entry;
}

function eligible(session) {
  return session && session.header.origin !== "subagent" && !(session.header.delegationDepth > 0);
}

export function watchFiles(ctx, { home, isCommitting }) {
  if (!home) return;
  const current = new WeakMap();
  const warn = (err) => ctx.logger.warn("[nsh-rewind] " + err.message);
  ctx.on(
    "agent/pre-step",
    async ({ agent }, next) => {
      const decision = await next();
      const session = agent.session;
      if (decision.kind !== "enter" || !eligible(session) || isCommitting?.(session.id))
        return decision;
      const ids = new Set(
        decision.messages.filter((m) => m.source.kind === "user").map((m) => m.id),
      );
      if (!ids.size) return decision;
      current.delete(session);
      try {
        const cwd = fs.realpathSync.native(await ctx.workingDirectory.ensure(agent));
        const log = journal(home, session.id, cwd);
        const tracked = log.checkpoints.at(-1)?.files ?? [];
        const files = tracked.map((entry) => persist(log.dir, preimage(cwd, entry.path)));
        for (const id of ids) {
          if (log.checkpoints.some((point) => point.id === id)) continue;
          log.checkpoints.push({ id, files });
        }
        save(log);
        current.set(session, { cwd, id: log.checkpoints.at(-1).id });
      } catch (err) {
        warn(err);
      }
      return decision;
    },
    { global: true, prepend: true },
  );

  ctx.inject(["fs", "workingDirectory"], (scope) => {
    const active = new WeakMap();
    scope.on("fs/observed", (target, _observation, actor) => {
      active.get(actor)?.add(target.displayPath);
    });
    scope.on("tools/execute", async (exec, next) => {
      const session = exec.agent?.session;
      const checkpoint = current.get(session);
      if (!checkpoint || exec.host !== undefined || isCommitting?.(session.id)) return next();
      const paths = targets(exec);
      if (!paths.length) return next();
      const staged = new Map();
      const observed = new Set();
      const { cwd, id } = checkpoint;
      try {
        const known = new Set(
          journal(home, session.id, cwd)
            .checkpoints.at(-1)
            .files.map((file) => file.path),
        );
        for (const input of paths) {
          if (!input) continue;
          const target = await scope.fs.resolve(input, { cwd, signal: exec.signal });
          const local = scope.fs.processPathFromHostPath(target.displayPath);
          if (!local) continue;
          const name = path.relative(cwd, local).split(path.sep).join("/");
          if (
            !name ||
            name === ".." ||
            name.startsWith("../") ||
            path.isAbsolute(name) ||
            known.has(name)
          )
            continue;
          staged.set(target.displayPath, preimage(cwd, name));
        }
      } catch (err) {
        warn(err);
      }
      if (!staged.size) return next();
      active.set(exec, observed);
      try {
        return await next();
      } finally {
        active.delete(exec);
        // Re-read after awaiting the tool. Other calls may have published
        // first-touch rows during this execution. Keep the earliest image.
        try {
          const log = journal(home, session.id, cwd);
          const point = log.checkpoints.find((point) => point.id === id);
          const additions = [...staged].filter(
            ([key, entry]) =>
              observed.has(key) && point && !point.files.some((file) => file.path === entry.path),
          );
          if (additions.length) {
            for (const [, entry] of additions) point.files.push(persist(log.dir, entry));
            save(log);
          }
        } catch (err) {
          warn(err);
        }
      }
    });
  });
}
