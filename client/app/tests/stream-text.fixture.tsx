import { mount, signal, View } from "nsh";
import { Button } from "nsh/base";
import { streamInk } from "../features/chat/stream-ink";
import { MarkdownView } from "../../components/markdown-link";
mount(() => {
  const text = signal("A"),
    live = signal(true),
    key = signal("one");
  function Body() {
    const ranges = streamInk(live, () => "#121212");
    return (
      <MarkdownView
        markdown={text()}
        textColors={ranges()}
        styles={{ root: { color: "#121212" } }}
      />
    );
  }
  return (
    <View>
      <Each of={[key()]} key={(id) => id}>
        {() => <Body />}
      </Each>
      <Button testID="append" onPress={() => text.set("A😀BCDEFGHI")}>
        append
      </Button>
      <Button testID="burst" onPress={() => text.update((t) => t + "字".repeat(128))}>
        burst
      </Button>
      <Button testID="prose" onPress={() => text.set("A Hello world 你好")}>
        prose
      </Button>
      <Button testID="big" onPress={() => text.update((t) => t + "x".repeat(1024))}>
        big
      </Button>
      <Button testID="emoji" onPress={() => text.update((t) => t + "👩🏽‍💻🇨🇳é".repeat(5))}>
        emoji
      </Button>
      <Button testID="finish" onPress={() => live.set(false)}>
        finish
      </Button>
      <Button testID="replace" onPress={() => text.set("new")}>
        replace
      </Button>
      <Button testID="rewrite" onPress={() => text.set("B")}>
        rewrite
      </Button>
      <Button testID="switch" onPress={() => key.set("two")}>
        switch
      </Button>
    </View>
  );
});
