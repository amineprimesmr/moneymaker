import UserNotifications

/// Ajoute le logo du business à droite de la notification. L'adresse arrive dans la clé `icon` du push.
/// Sans logo, ou si le téléchargement échoue, la notification part telle quelle.
final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var handler: ((UNNotificationContent) -> Void)?
    private var content: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        content = request.content
        guard let s = request.content.userInfo["icon"] as? String, let url = URL(string: s),
              url.scheme == "https", url.host == "usemoneymaker.com" else { return finish() }
        var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad)
        req.timeoutInterval = 8
        URLSession.shared.dataTask(with: req) { [self] data, res, _ in
            guard let data, (res as? HTTPURLResponse)?.statusCode == 200,
                  let new = request.content.mutableCopy() as? UNMutableNotificationContent else { return finish() }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
            if (try? data.write(to: file)) != nil, let a = try? UNNotificationAttachment(identifier: "icon", url: file) {
                new.attachments = [a]
                finish(new)
            } else { finish() }
        }.resume()
    }

    override func serviceExtensionTimeWillExpire() { finish() }

    private func finish(_ new: UNNotificationContent? = nil) {
        lock.lock()
        let h = handler, c = new ?? content
        handler = nil
        lock.unlock()
        if let h, let c { h(c) }
    }
}
