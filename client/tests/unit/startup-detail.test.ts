import assert from "node:assert/strict";
import { test } from "bun:test";
import { startupAdvice } from "../../shared/startup-detail";

const advice = (message: string) => startupAdvice(message, (zh) => zh);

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
