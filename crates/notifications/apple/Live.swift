import Foundation

@available(iOS 16.2, *)
final class Live {
  static let shared = Live()
  private let classic = LiveActivityEngine()
  private let bot = DsBotLiveActivityEngine()
  private var mode: String?

  func update(_ data: [String: Any]) {
    let next = data["mode"] as? String
    if next != mode || next == nil {
      if next != "classic" { classic.apply(["enabled": false]) }
      if next != "bot" { bot.clear() }
      mode = next
    }
    if next == "classic" { classic.apply(["enabled": true, "activity": data, "canStop": data["canStop"] ?? false, "labels": data["labels"] ?? [:]]) }
    if next == "bot" { bot.apply(data) }
  }
}
