import { appInfo } from "nsh";
import { latestRelease, releasesUrl } from "../../shared/app-releases";
import type { DshStore } from "../../shared/app-store";

export async function checkTuiUpdate(store: DshStore) {
  const zh = store.settings().lang === "zh-CN";
  const instruction = zh ? "退出后运行 dnsh update" : "Exit and run dnsh update";
  try {
    const current = appInfo().version;
    const release = await latestRelease();
    if (!release || !current) throw Error("Missing release");
    if (release.tag_name === `v${current}`) {
      store.showNotice("/update", zh ? "已是最新版本" : "You're up to date");
      return;
    }
    store.showNotice(
      "/update",
      `${current} → ${release.tag_name}\n${instruction}\n${releasesUrl}/tag/${release.tag_name}`,
    );
  } catch {
    store.showNotice(
      "/update",
      `${zh ? "检查失败，请重试" : "Check failed, retry"}\n${instruction}\n${releasesUrl}`,
      "warning",
    );
  }
}
