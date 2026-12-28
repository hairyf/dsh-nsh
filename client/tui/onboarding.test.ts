import { expect, open, test } from "nsh/test";

for (const columns of [40, 145]) {
  test(
    "terminal: setup shows changes next to their labels at " + columns + " columns",
    async () => {
      const app = await open("./onboarding.fixture.tsx", { width: columns * 8, height: 18 * 16 });
      async function selected() {
        const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
        const row = frame.rows.find((cells: { symbol: string }[]) =>
          cells.some((c) => c.symbol === "❯"),
        );
        return row
          .slice(0, 38)
          .map((cell: { symbol: string }) => cell.symbol)
          .join("")
          .replace(/\s/g, "");
      }
      await app.keyboard.press("down");
      await app.keyboard.press("enter");
      expect(await selected()).toContain("刷新模型目录失败·重试");
      await app.keyboard.press("right");
      await app.keyboard.press("down");
      await app.keyboard.press("enter");
      expect(await selected()).toContain("图形界面配色‹浅色›");
      await app.press("id:tui-setup-launchpad");
      expect(await selected()).toContain("启动台[]");
      await app.keyboard.press("right");
      await app.keyboard.press("enter");
      expect(await selected()).toContain("刷新可用模型已刷新·2个");
      await app.keyboard.press("right");
      await app.keyboard.press("enter");
      expect(await selected()).toContain("Vim编辑模式[✓]");
    },
  );
}
