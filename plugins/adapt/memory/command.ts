export const memoryCommand = {
  name: "memory",
  label: "记忆",
  descriptionZh: "切换记忆范围、查看记忆和审核规则",
  descriptionEn: "Browse memory scopes and review learned rules",
  onboarding: ["Memory and learning", "记忆与学习"],
  visible: (store: { engineReady(): boolean; runtime(): { safeMode: boolean } }) =>
    store.engineReady() && !store.runtime().safeMode,
} as const;
