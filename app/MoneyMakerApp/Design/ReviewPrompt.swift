import SwiftUI
import StoreKit

/// Demande de note App Store au bon moment : l'utilisateur se sert de l'app depuis au moins 3 jours
/// et vient de voir de l'argent rentrer (vente du jour ou vente reçue en direct). Une fois tous les 90 jours
/// au plus ; Apple limite de toute façon à 3 demandes par an.
@MainActor
enum ReviewPrompt {
    private static let daysKey = "mm.review.days", lastKey = "mm.review.last"

    /// À appeler à chaque passage au premier plan : compte les jours d'utilisation distincts.
    static func noteActiveDay() {
        let d = UserDefaults.standard
        let today = Calendar.current.startOfDay(for: .now).timeIntervalSince1970
        var days = d.array(forKey: daysKey) as? [Double] ?? []
        if !days.contains(today) { days = Array((days + [today]).suffix(30)); d.set(days, forKey: daysKey) }
    }

    /// `happy` : une vente vient d'être vue. Renvoie vrai si la demande doit partir maintenant.
    static func shouldAsk(happy: Bool) -> Bool {
        let d = UserDefaults.standard
        guard happy, (d.array(forKey: daysKey) as? [Double] ?? []).count >= 3 else { return false }
        if let last = d.object(forKey: lastKey) as? Date, Date.now.timeIntervalSince(last) < 90 * 86400 { return false }
        d.set(Date.now, forKey: lastKey)
        return true
    }
}
