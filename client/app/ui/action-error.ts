import { showAppNotice } from "./notice-toast";

export function actionError(_action: string, detail: string, t: (zh: string, en: string) => string) {
  showAppNotice(t("操作失败", "Action failed"), detail, "error");
}
