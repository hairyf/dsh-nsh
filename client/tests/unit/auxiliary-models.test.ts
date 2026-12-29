import assert from "node:assert/strict";
import { test } from "bun:test";
import { auxiliaryRows } from "../../shared/auxiliary-models";

test("auxiliary model tasks inherit routes, expose stale choices and reset effort atomically", () => {
  const route = { provider: "a", model: "path/model" };
  const [shared, task] = auxiliaryRows(
    {
      groups: [
        {
          id: "a",
          name: "Provider",
          models: [
            {
              id: route.model,
              name: "Model",
              reasoning: { efforts: [{ id: "low", name: "Low" }] },
            },
          ],
        },
      ],
      default: route,
      auxiliaryAutomatic: "primary",
      failures: [],
      auxiliarySlots: [
        {
          settingsNs: "title",
          label: { en: "Titles", zh: "标题" },
          defaultEffort: "lowest",
          defaultModel: "auxiliary",
        },
      ],
    },
    {
      writable: true,
      namespaces: [
        { ns: "auxiliary-model", revision: 1, value: { model: "automatic" } },
        { ns: "title", revision: 2, value: { reasoningEffort: "gone" } },
      ],
    },
    true,
  );
  assert.equal(task.title, "标题");
  assert.equal(task.model, "auxiliary");
  assert.equal(task.levels[0].title, "默认 · Low");
  assert.equal(task.levels[1].disabled, true);
  const clear = { op: "unset", path: ["reasoningEffort"] };
  assert.deepEqual(task.changeEffort(""), [clear]);
  assert.deepEqual(shared.changeModel(shared.choices[1].value), [
    { op: "set", path: ["model"], value: route },
    clear,
  ]);
});
