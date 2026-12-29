import assert from "node:assert/strict";
import { test } from "bun:test";
import { startupAdvice, startupPercent, startupProgress } from "../../shared/startup-detail";

const advice = (message: string) => startupAdvice(message, (zh) => zh);

test("npm progress reports stages and real package counts without a synthetic percentage", () => {
  const step = { stage: "npm", percent: 65, message: "installing @deepseek-ai/dsh via npm" };
  assert.equal(startupPercent(step), undefined);
  assert.equal(startupProgress(step, zh => zh), "正在通过 npm 安装 DSH");
  const resolving = { stage: "npm-resolve", percent: 0, message: "resolving · 42 packages", elapsedSeconds: 17 };
  assert.equal(startupProgress(resolving, zh => zh), "npm 正在解析依赖 · 已解析 42 个包 · 已用时 17 秒");
  assert.equal(startupProgress({ ...resolving, stage: "npm-verify" }, (_, en) => en), "Verifying DSH version · 17s elapsed");
  assert.equal(startupProgress({ ...step, stage: "download", percent: 37 }, zh => zh), "37% · 正在下载 DSH");
  assert.match(advice("npm install timed out"), /npm 安装 DSH 超时/);
});

test("credential lock guidance distinguishes incomplete writes, contention and permissions", () => {
  assert.match(advice("DSH credential lock is incomplete (.credentials.yaml.lock)."), /两分钟/);
  assert.match(advice("DSH credential store is busy (.credentials.yaml.lock)."), /其他实例/);
  assert.match(advice("Cannot access or move the DSH credential lock (.credentials.yaml.lock)."), /读写权限/);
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
