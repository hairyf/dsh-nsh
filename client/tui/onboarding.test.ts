import { expect, open, test } from "nsh/test";

for (const columns of [40, 145]) {
  test(
    "terminal: setup shows changes next to their labels at " + columns + " columns",
    async () => {
      const app = await open("./onboarding.fixture.tsx", { width: columns * 8, height: 18 * 16 });
      type Cell = { symbol: string; modifiers: string[] };
      async function screen(): Promise<Cell[][]> {
        const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
        return frame.rows;
      }
      async function selected() {
        const row = (await screen()).find((cells) => cells.some((c) => c.symbol === "❯"))!;
        return row
          .slice(0, 38)
          .map((cell) => cell.symbol)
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
      const rows = await screen();
      const vim = rows.find((row) => row.some((c) => c.symbol === "V"))!;
      const check = vim.findIndex((c) => c.symbol === "[");
      expect(check - vim.findIndex((c) => c.symbol === "式") - 2).toBe(6);
      const help = rows.find(
        (row) => row.some((c) => c.symbol === "查") && row.some((c) => c.symbol === "h"),
      )!;
      expect(help[check].symbol).toBe("/");
      expect(help[check].modifiers).toContain("dim");
    },
  );
}
