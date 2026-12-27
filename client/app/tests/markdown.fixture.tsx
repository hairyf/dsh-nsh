import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { MarkdownView, markdownForDisplay } from "../../components/markdown-link";
import { Markdown } from "../../components/longbridge/markdown";
import type { DshStore } from "../../shared/app-store";

const store = { settings: () => ({ mathRendering: "render", lang: "zh-CN" }) } as DshStore;
const url =
  "https://github.com/example/project/issues/new?template=bug.yml&title=%5BBug%5D+" +
  "%E4%B8%AD".repeat(300) +
  "&body=fn(a(b))#issue";
const cut = `[Issue](${url.split("&body")[0]}%E`;
const source = [
  "查到了，你桌面上的 [nul](<C:/Users/hairy/Desktop/nul>) 是一个 **0 字节的空文件**。",
  `[打开](${url})`,
  '# [标题](<https://example.org/a(b)> "说明")',
  "- [**列表**](https://example.org/list)\n- [文档](<./my files/a.md>)",
  "> [引用](https://example.org/quote)",
  "| [表头](https://example.org/table) | 路径 |\n| --- | --- |\n| `a|b` | [本地](file:///tmp/test) |",
  "`[代码](https://example.org/code)` [citation 3] [stock ABC]",
  "[公式](https://example.org/math) $x$",
  cut,
  "保留后文",
].join("\n\n");

mount(() => {
  const live = signal(true);
  return (
    <View>
      <Markdown store={store} text={source} />
      <MarkdownView
        markdown={
          "[危险](javascript:alert(1)) [共享](//server/share) [应用](app://route) [空](data:text/html,hi) [路径](<C:/A B/test.md>)\n\n[缺失](https://example.org/unfinished"
        }
      />
      <MarkdownView
        markdown={markdownForDisplay(live() ? cut : `[完成](${url})`, live())}
        options={{ streaming: live() }}
      />
      <Button testID="finish" onPress={() => live.set(false)}>
        <Text>Finish</Text>
      </Button>
    </View>
  );
});
