import { mount, signal, Text, View } from 'nsh';
import { streamText } from '../features/chat/stream-text';
mount(() => {
  const text = signal('A'), live = signal(true);
  const output = streamText(text, () => 'one', live);
  return <View>
    <Text>{output()}</Text>
    <View testID="append" onPress={() => text.set('A😀BCDEFGHI')}><Text>append</Text></View>
    <View testID="burst" onPress={() => text.update(t => t + '字'.repeat(128))}><Text>burst</Text></View>
    <View testID="finish" onPress={() => live.set(false)}><Text>finish</Text></View>
    <View testID="replace" onPress={() => text.set('new')}><Text>replace</Text></View>
  </View>;
});
