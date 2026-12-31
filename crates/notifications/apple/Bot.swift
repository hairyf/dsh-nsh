// Adapted for NSH from DS Bot e818174 (Apache-2.0, see plugins/builtin/bot/NOTICE.txt)
// DS-Bot/mobile/plugins/ios-native/DsBotLiveActivityModule.swift
import ActivityKit
import UIKit

@available(iOS 16.2, *)
final class DsBotLiveActivityEngine {
  private typealias State = DsBotLiveAttributes.ContentState

  private static let runningStaleSeconds: TimeInterval = 150
  private static let runningRefreshSeconds: TimeInterval = 60
  private static let backgroundHoldSeconds: TimeInterval = 20
  private static let endedLockScreenSeconds: TimeInterval = 15 * 60

  private var tail: Task<Void, Never>?
  private var latestPayload: [String: Any] = [:]
  private var episodeKey: String?
  private var dismissed = false
  private var shown = false
  private var runClock: (episode: String, sinceMs: Double, untilMs: Double?)?
  private var refreshTimer: Timer?
  private var holdTimer: Timer?
  private var foregroundObserver: NSObjectProtocol?
  private var backgroundObserver: NSObjectProtocol?
  private var endingBackgroundTask: UIBackgroundTaskIdentifier = .invalid

  init() {
    foregroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.handleDidBecomeActive()
    }
    backgroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.handleDidEnterBackground()
    }
    enqueue { engine in
      await engine.cleanupStaleOnLaunch()
    }
  }

  deinit {
    if let observer = foregroundObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    if let observer = backgroundObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    refreshTimer?.invalidate()
    holdTimer?.invalidate()
  }

  func apply(_ raw: [String: Any]) {
    enqueue { engine in
      engine.latestPayload = raw
      await engine.render(raw, allowHold: true)
    }
  }

  func clear() {
    enqueue { engine in
      engine.latestPayload = ["enabled": false, "active": false]
      await engine.finishAll(Activity<DsBotLiveAttributes>.activities, keepEndedOnLockScreen: false)
    }
  }

  private func enqueue(_ work: @escaping @MainActor (DsBotLiveActivityEngine) async -> Void) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let previous = self.tail
      self.tail = Task { @MainActor in
        await previous?.value
        await work(self)
      }
    }
  }

  @MainActor
  private func cleanupStaleOnLaunch() async {
    let all = Activity<DsBotLiveAttributes>.activities
    for activity in all {
      switch activity.activityState {
      case .ended, .stale:
        await activity.end(nil, dismissalPolicy: .immediate)
      case .active:
        shown = true
        episodeKey = episodeIdentifier(for: activity.content.state)
      default:
        break
      }
    }
  }

  private func handleDidBecomeActive() {
    enqueue { engine in
      for activity in Activity<DsBotLiveAttributes>.activities where activity.activityState == .ended {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
      if !engine.latestPayload.isEmpty {
        await engine.render(engine.latestPayload, allowHold: false)
      }
    }
  }

  private func endPendingBackgroundTask() {
    guard endingBackgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(endingBackgroundTask)
    endingBackgroundTask = .invalid
  }

  private func handleDidEnterBackground() {
    let hasEnding = Activity<DsBotLiveAttributes>.activities.contains {
      ($0.activityState == .active || $0.activityState == .stale) && $0.content.state.isEnding
    }
    guard hasEnding else { return }
    endPendingBackgroundTask()
    endingBackgroundTask = UIApplication.shared.beginBackgroundTask(withName: "DsBotLiveActivityEnd") { [weak self] in
      DispatchQueue.main.async {
        self?.endPendingBackgroundTask()
      }
    }
    enqueue { engine in
      defer { engine.endPendingBackgroundTask() }
      let all = Activity<DsBotLiveAttributes>.activities
      let stillEnding = all.contains {
        ($0.activityState == .active || $0.activityState == .stale) && $0.content.state.isEnding
      }
      guard stillEnding else { return }
      await engine.finishAll(all, keepEndedOnLockScreen: true)
    }
  }

  @MainActor
  private func render(_ raw: [String: Any], allowHold: Bool) async {
    let all = Activity<DsBotLiveAttributes>.activities
    let live = all.filter { $0.activityState == .active || $0.activityState == .stale }
    let enabled = raw["enabled"] as? Bool == true
    let activeFlag = raw["active"] as? Bool == true
    let forceRefresh = raw["forceRefresh"] as? Bool == true

    guard enabled, activeFlag, let nextState = buildState(from: raw) else {
      // Hold briefly if a running turn ends while backgrounded so a trailing done/failed update
      // can reuse the existing Live Activity (iOS does not allow starting a new one in background).
      if enabled, allowHold, UIApplication.shared.applicationState != .active,
         live.contains(where: { $0.content.state.isRunning }) {
        scheduleBackgroundHold()
        return
      }
      await finishAll(all, keepEndedOnLockScreen: enabled)
      return
    }

    holdTimer?.invalidate()
    holdTimer = nil

    let nextEpisode = episodeIdentifier(for: nextState)

    if let existing = live.first {
      for duplicate in live.dropFirst() {
        await duplicate.end(nil, dismissalPolicy: .immediate)
      }
      episodeKey = nextEpisode
      updateRefreshTimer(for: nextState)

      if nextState.isEnding && UIApplication.shared.applicationState != .active {
        await existing.end(
          ActivityContent(state: nextState, staleDate: nil),
          dismissalPolicy: .after(Date().addingTimeInterval(Self.endedLockScreenSeconds))
        )
        shown = false
        return
      }

      // Skip redundant ActivityKit updates when ContentState is unchanged and still active,
      // unless the caller explicitly requested a forced refresh.
      if !forceRefresh && existing.activityState == .active && existing.content.state == nextState {
        shown = true
        return
      }

      await existing.update(ActivityContent(state: nextState, staleDate: staleDate(for: nextState)))
      shown = true
      return
    }

    // Do not start a brand-new Live Activity for an already-finished state.
    guard nextState.isActiveEpisode else { return }

    // Detect user swipe-dismissal of the current episode and avoid respawning until episode changes.
    if shown {
      shown = false
      dismissed = true
    }
    if nextEpisode != episodeKey {
      episodeKey = nextEpisode
      dismissed = false
    }
    guard !dismissed else { return }

    // ActivityKit permits starting a new activity only while the app is active in foreground.
    guard UIApplication.shared.applicationState == .active else { return }

    for staleEnded in all {
      await staleEnded.end(nil, dismissalPolicy: .immediate)
    }
    do {
      _ = try Activity.request(
        attributes: DsBotLiveAttributes(),
        content: ActivityContent(state: nextState, staleDate: staleDate(for: nextState)),
        pushType: nil
      )
      shown = true
      updateRefreshTimer(for: nextState)
    } catch {
      NSLog("dsbot live activity: failed to start (%@)", String(describing: error))
    }
  }

  @MainActor
  private func scheduleBackgroundHold() {
    guard holdTimer == nil else { return }
    holdTimer = Timer.scheduledTimer(withTimeInterval: Self.backgroundHoldSeconds, repeats: false) { [weak self] timer in
      self?.enqueue { engine in
        guard engine.holdTimer === timer else { return }
        engine.holdTimer = nil
        await engine.render(engine.latestPayload, allowHold: false)
      }
    }
  }

  @MainActor
  private func finishAll(_ all: [Activity<DsBotLiveAttributes>], keepEndedOnLockScreen: Bool) async {
    episodeKey = nil
    dismissed = false
    shown = false
    runClock = nil
    refreshTimer?.invalidate()
    refreshTimer = nil
    holdTimer?.invalidate()
    holdTimer = nil

    let inBackground = UIApplication.shared.applicationState != .active
    for activity in all {
      switch activity.activityState {
      case .active, .stale:
        let last = activity.content.state
        let linger = keepEndedOnLockScreen && inBackground && last.isEnding
        await activity.end(
          ActivityContent(state: last, staleDate: nil),
          dismissalPolicy: linger
            ? .after(Date().addingTimeInterval(Self.endedLockScreenSeconds))
            : .immediate
        )
      case .ended where !inBackground:
        await activity.end(nil, dismissalPolicy: .immediate)
      default:
        break
      }
    }
  }

  /// Refreshes `staleDate` (+150s every 60s) ONLY while `state.isRunning`.
  /// Waiting states intentionally have no staleDate so approval cards stay bright and active.
  @MainActor
  private func updateRefreshTimer(for state: State) {
    guard state.isRunning else {
      refreshTimer?.invalidate()
      refreshTimer = nil
      return
    }
    guard refreshTimer == nil else { return }
    refreshTimer = Timer.scheduledTimer(withTimeInterval: Self.runningRefreshSeconds, repeats: true) { [weak self] _ in
      self?.enqueue { engine in
        for activity in Activity<DsBotLiveAttributes>.activities
        where activity.activityState == .active || activity.activityState == .stale {
          let current = activity.content.state
          guard current.isRunning else { continue }
          await activity.update(ActivityContent(state: current, staleDate: engine.staleDate(for: current)))
        }
      }
    }
  }

  private func staleDate(for state: State) -> Date? {
    state.isRunning ? Date().addingTimeInterval(Self.runningStaleSeconds) : nil
  }

  private func episodeIdentifier(for state: State) -> String {
    if !state.eventId.isEmpty { return state.eventId }
    return "\(state.deepLink)|\(state.title)"
  }

  private func buildState(from raw: [String: Any]) -> State? {
    guard let kind = raw["kind"] as? String,
          ["running", "waiting", "done", "failed"].contains(kind) else {
      return nil
    }
    func str(_ key: String, _ limit: Int) -> String {
      let value = (raw[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      return String(value.prefix(limit))
    }

    let title = str("title", 80)
    let text = str("text", 160)
    let publicText = str("publicText", 160)
    let chip = str("chip", 16)
    let badgeCount = max(0, (raw["badgeCount"] as? NSNumber)?.intValue ?? 0)
    let accentHex = str("accentHex", 16)
    let character = str("character", 48)
    let preview = (raw["preview"] as? Bool) ?? true
    let rawLink = str("deepLink", 2048)
    let deepLink = rawLink.hasPrefix("dshnsh://") ? rawLink : "dshnsh://notice"
    let eventId = str("eventId", 200)
    let staleLabel = str("staleLabel", 80)
    let stage = str("stage", 32)
    let stageLabel = str("stageLabel", 60)
    let steps: [String] = Array((raw["steps"] as? [Any] ?? []).compactMap { value -> String? in
      guard let step = value as? String else { return nil }
      let trimmed = step.trimmingCharacters(in: .whitespacesAndNewlines)
      return trimmed.isEmpty ? nil : String(trimmed.prefix(24))
    }.prefix(4))
    let waitGroups: [DsBotWaitGroup] = Array((raw["waitGroups"] as? [[String: Any]] ?? []).compactMap { item -> DsBotWaitGroup? in
      guard let kind = item["kind"] as? String, !kind.isEmpty else { return nil }
      let count = (item["count"] as? NSNumber)?.intValue ?? 0
      guard count > 0 else { return nil }
      let label = ((item["label"] as? String) ?? kind).trimmingCharacters(in: .whitespacesAndNewlines)
      return DsBotWaitGroup(kind: String(kind.prefix(24)), count: count, label: String((label.isEmpty ? kind : label).prefix(24)))
    }.prefix(4))
    let waitSuffix = str("waitSuffix", 24)
    let waitBotsText = str("waitBotsText", 32)
    let leadName = str("leadName", 60)
    let leadText = str("leadText", 120)
    let othersText = str("othersText", 40)
    let avatarColor = str("avatarColor", 16)

    let rawSince = (raw["sinceMs"] as? NSNumber)?.doubleValue
    var sinceMs = (rawSince != nil && rawSince! > 0) ? rawSince : nil
    var untilMs: Double? = nil
    let clockKey = deepLink

    if kind == "done" || kind == "failed" {
      if let tracked = runClock, tracked.episode == clockKey {
        let nowMs = Date().timeIntervalSince1970 * 1000.0
        let resolvedUntil = tracked.untilMs ?? max(nowMs, tracked.sinceMs)
        runClock = (clockKey, tracked.sinceMs, resolvedUntil)
        sinceMs = tracked.sinceMs
        untilMs = resolvedUntil
      }
    } else if kind == "running", let start = sinceMs {
      runClock = (clockKey, start, nil)
    }

    return State(
      kind: kind,
      title: title.isEmpty ? "DS Bot" : title,
      text: text,
      publicText: publicText.isEmpty ? chip : publicText,
      chip: chip,
      badgeCount: badgeCount,
      sinceMs: sinceMs,
      untilMs: untilMs,
      accentHex: accentHex.isEmpty ? "#4D6BFE" : accentHex,
      character: character,
      preview: preview,
      deepLink: deepLink,
      eventId: eventId,
      staleLabel: staleLabel.isEmpty ? "Paused" : staleLabel,
      stage: stage.isEmpty ? nil : stage,
      stageLabel: stageLabel.isEmpty ? nil : stageLabel,
      steps: steps.isEmpty ? nil : steps,
      waitGroups: waitGroups.isEmpty ? nil : waitGroups,
      waitSuffix: waitSuffix.isEmpty ? nil : waitSuffix,
      waitBotsText: waitBotsText.isEmpty ? nil : waitBotsText,
      leadName: leadName.isEmpty ? nil : leadName,
      leadText: leadText.isEmpty ? nil : leadText,
      othersText: othersText.isEmpty ? nil : othersText,
      avatarColor: avatarColor.isEmpty ? nil : avatarColor
    )
  }
}
