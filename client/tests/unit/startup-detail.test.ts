import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  startupAdvice,
  startupPercent,
  startupProgress,
  timedStep,
} from "../../shared/startup-detail";

const advice = (message: string) => startupAdvice(message, (zh) => zh);

test("iOS runtime exit offers a restart or a computer", () => {
  const message = "The local iOS runtime exited.";
  assert.match(advice(message), /已退出.*重新启动.*连接电脑/);
  assert.match(
    startupAdvice(message, (_, en) => en),
    /stopped.*restart.*connect to a computer/,
  );
});

test("Android execution denial points to a compatible build or remote connection", () => {
  const message = "Android denied execution of the local runtime.";
  assert.match(advice(message), /Android 已阻止.*连接电脑/);
  assert.match(
    startupAdvice(message, (_, en) => en),
    /Android blocked.*connect to a computer/,
  );
});

test("a bundled runtime failure gives local setup advice without suggesting a download", () => {
  for (const platform of ["Android", "iOS"]) {
    const message = `Could not set up the bundled ${platform} runtime.`;
    assert.match(advice(message), /手机可用存储空间.*重试/);
    assert.match(
      startupAdvice(message, (_, en) => en),
      /free storage.*retry/,
    );
  }
});

test("npm progress reports stages and real package counts without a synthetic percentage", () => {
  const step = { stage: "npm", percent: 65, message: "installing @deepseek-ai/dsh via npm" };
  assert.equal(startupPercent(step), undefined);
  assert.equal(
    startupProgress(step, (zh) => zh),
    "正在通过 npm 安装 DSH",
  );
  const resolving = {
    stage: "npm-resolve",
    percent: 0,
    message: "resolving · 42 packages",
    elapsedSeconds: 17,
  };
  assert.equal(
    startupProgress(resolving, (zh) => zh),
    "npm 正在解析依赖 · 已解析 42 个包 · 已用时 17 秒",
  );
  assert.equal(
    startupProgress({ ...resolving, stage: "npm-verify" }, (_, en) => en),
    "Verifying DSH version · 17s elapsed",
  );
  assert.equal(
    startupProgress({ ...step, stage: "download", percent: 37 }, (zh) => zh),
    "37% · 正在下载 DSH",
  );
  assert.equal(
    startupProgress({ ...step, stage: "tools-node", percent: 100 }, (zh) => zh),
    "正在安装 Node.js 和 npm",
  );
  assert.equal(
    startupProgress({ ...step, stage: "tools-pnpm", percent: 100 }, (zh) => zh),
    "正在安装 pnpm",
  );
  assert.match(advice("npm install timed out"), /npm 安装 DSH 超时/);
});

test("credential lock guidance distinguishes incomplete writes, contention and permissions", () => {
  assert.match(advice("DSH credential lock is incomplete (.credentials.yaml.lock)."), /两分钟/);
  assert.match(advice("DSH credential store is busy (.credentials.yaml.lock)."), /其他实例/);
  assert.match(advice("Cannot access or move the DSH credential lock (.credentials.yaml.lock)."), /读写权限/);
});

test("registry downloads count packages, not a fabricated percentage", () => {
  const progress = {
    stage: "npm-download",
    percent: 65,
    message: "download · 5 packages",
    elapsedSeconds: 3,
  };
  assert.equal(
    startupProgress(progress, (zh) => zh),
    "正在下载 DSH 依赖 · 已下载 5 个包 · 已用时 3 秒",
  );
  assert.match(advice("npm install failed (ETIMEDOUT)"), /超时.*切换下载源/);
  assert.match(advice("npm install failed (ENOSPC)"), /磁盘空间不足/);
  assert.match(advice("npm install failed (ETARGET)"), /缺少对应版本/);
});

test("launch stages share an elapsed timer and report stage-specific recovery", () => {
  for (const [stage, label] of Object.entries({
    start: "启动",
    plugins: "插件",
    workspace: "工作区",
    sessions: "会话",
  })) {
    const step = { stage, percent: 95, elapsedSeconds: 101, message: "starting" };
    assert.equal(timedStep(step), "launch");
    assert.equal(startupPercent(step), undefined);
    assert.match(
      startupProgress(step, (zh) => zh),
      new RegExp(label + ".*已用时 101 秒"),
    );
    assert.match(
      advice(`dsh timed out after 180s waiting for a local launch URL (stage: ${stage})`),
      new RegExp(label),
    );
  }
});

test("a slow local runtime gets startup advice instead of download troubleshooting", () => {
  assert.match(advice("dsh timed out after 90s waiting for a local launch URL"), /启动超时/);
  assert.match(advice("download timed out"), /网络/);
});

test("both old and new launch errors point to the missing local address", () => {
  for (const error of [
    "dsh did not provide a local launch URL",
    "dsh closed stdout before providing a local launch URL",
  ]) {
    assert.match(advice(error), /启动地址/);
    assert.doesNotMatch(advice(error), /插件|网络/);
  }
});
