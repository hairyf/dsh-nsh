import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { streamText } from "../features/chat/stream-text";
mount(() => {
  const text = signal("A"),
    live = signal(true),
    key = signal("one");
  const output = streamText(text, key, live);
  return (
    <View>
      <Text>{output()}</Text>
      <Button testID="append" onPress={() => text.set("A😀BCDEFGHI")}>
        append
      </Button>
      <Button testID="burst" onPress={() => text.update((t) => t + "字".repeat(128))}>
        burst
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
