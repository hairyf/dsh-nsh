import Foundation
import UserNotifications
#if os(macOS)
import AppKit
#endif

// As in tauri-plugin-notifications, keep the host delegate for every other
// notification. NSH must still receive its own presses and remote deliveries.
private final class Delegate: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Delegate()
  var host: UNUserNotificationCenterDelegate?
  var emit: (@convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>) -> Void)?
  private var categories = Set<UNNotificationCategory>()
  private var pending: [String: UUID] = [:]

  func close(_ id: String) {
    pending[id] = nil
    let center = UNUserNotificationCenter.current()
    let identifiers = ["dsh.interactive." + id]
    center.removePendingNotificationRequests(withIdentifiers: identifiers)
    center.removeDeliveredNotifications(withIdentifiers: identifiers)
  }

  func install() {
    guard Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil else { return }
    let center = UNUserNotificationCenter.current()
    if center.delegate !== self {
      host = center.delegate
      center.delegate = self
    }
  }

  func post(_ data: [String: Any]) -> Bool {
    guard let id = data["id"] as? String, let actions = data["actions"] as? [[String:String]],
          let title = data["title"] as? String, let body = data["body"] as? String,
          Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil else { return false }
    DispatchQueue.main.async {
      self.install()
      let center = UNUserNotificationCenter.current()
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = body
      content.sound = .default
      content.threadIdentifier = id
      let buttons: [UNNotificationAction] = actions.enumerated().map { index, action in
        let key = "button-\(index)"
        content.userInfo[key] = action["id"]
        let label = action["label"] ?? ""
        if let prompt = action["placeholder"] {
          return UNTextInputNotificationAction(identifier: key, title: label, options: [.authenticationRequired],
            textInputButtonTitle: label, textInputPlaceholder: prompt)
        }
        return UNNotificationAction(identifier: key, title: label, options: [.authenticationRequired])
      }
      let category = "dsh.interactive." + buttons.map { $0.title }.joined(separator: "-")
      content.categoryIdentifier = category
      self.categories.update(with: UNNotificationCategory(identifier: category, actions: buttons,
        intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: data["publicText"] as? String ?? "",
        categorySummaryFormat: nil, options: []))
      let generation = UUID()
      self.pending[id] = generation
      center.getNotificationCategories { existing in
        DispatchQueue.main.async {
          guard self.pending[id] == generation else { return }
          self.pending[id] = nil
          center.setNotificationCategories(self.categories.union(existing.filter { !$0.identifier.hasPrefix("dsh.interactive.") }))
          center.add(UNNotificationRequest(identifier: "dsh.interactive." + id, content: content, trigger: nil))
        }
      }
    }
    return true
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
    if notification.request.identifier.hasPrefix("dsh.interactive.") {
      completion([.banner, .list, .sound])
    } else if host?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completion) == nil {
      completion([])
    }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completion: @escaping () -> Void) {
    let request = response.notification.request
    guard request.identifier.hasPrefix("dsh.interactive.") else {
      if host?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completion) == nil { completion() }
      return
    }
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
      emit?(request.content.threadIdentifier, "")
      #if os(macOS)
      DispatchQueue.main.async { NSApp.activate(ignoringOtherApps: true) }
      #endif
    } else if let id = request.content.userInfo[response.actionIdentifier] as? String {
      emit?(id, (response as? UNTextInputNotificationResponse)?.userText ?? "")
    }
    completion()
  }
}

@_cdecl("dsh_install")
public func install(_ emit: @escaping @convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>) -> Void) {
  DispatchQueue.main.async {
    Delegate.shared.emit = emit
    Delegate.shared.install()
    #if os(iOS)
    if #available(iOS 17, *) {
      DSHLiveApprovalIntent.handler = { _, _, token, decision in emit(token + ":" + decision, "") }
      DSHLiveStopIntent.handler = { _, token in emit(token, "") }
    }
    #endif
  }
}

@_cdecl("dsh_notify")
public func notify(_ json: UnsafePointer<CChar>) -> Bool {
  guard let data = try? JSONSerialization.jsonObject(with: Data(String(cString: json).utf8)) as? [String: Any] else { return false }
  #if os(iOS)
  if data["live"] as? Bool == true {
    guard #available(iOS 16.2, *) else { return false }
    DispatchQueue.main.async { Live.shared.update(data) }
    return true
  }
  #endif
  if data["close"] as? Bool == true, let id = data["id"] as? String, Bundle.main.bundleIdentifier != nil {
    DispatchQueue.main.async { Delegate.shared.close(id) }
    return true
  }
  return Delegate.shared.post(data)
}
