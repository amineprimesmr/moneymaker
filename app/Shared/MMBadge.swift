//
//  MMBadge.swift
//  MoneyMaker — badge du type de transaction (ONE TIME, NEW SUB, TRIAL…) : libellé et couleur,
//  source unique pour l'app et les widgets.
//

import SwiftUI

extension FeedEvent {
    struct Badge { let label: String; let color: Color; var free = false }
    /// Type de transaction, comme les badges des transactions RevenueCat.
    var badge: Badge {
        let purple = Color(red: 0.72, green: 0.55, blue: 1), blue = Color(red: 0.45, green: 0.58, blue: 1)
        let green = Color(red: 0.2, green: 0.85, blue: 0.5), teal = Color(red: 0.3, green: 0.8, blue: 0.85)
        let red = Color(red: 1, green: 0.38, blue: 0.38), grey = MMColor.fg(0.6)
        switch type {
        case "NON_RENEWING_PURCHASE": return Badge(label: String(localized: "ONE TIME"), color: purple, free: true)
        case "INITIAL_PURCHASE": return isTrial == true ? Badge(label: String(localized: "TRIAL"), color: teal, free: true) : Badge(label: String(localized: "NEW SUB"), color: blue, free: true)
        case "TRIAL_STARTED": return Badge(label: String(localized: "TRIAL"), color: teal, free: true)
        case "TRIAL_CONVERTED": return Badge(label: String(localized: "CONVERSION"), color: green)
        case "RENEWAL": return Badge(label: String(localized: "RENEWAL"), color: green, free: true)
        case "UNCANCELLATION": return Badge(label: String(localized: "RESUBSCRIBED"), color: green)
        case "BILLING_RECOVERED": return Badge(label: String(localized: "RECOVERED"), color: green)
        case "PRODUCT_CHANGE": return Badge(label: String(localized: "PLAN CHANGE"), color: blue)
        // Rouge : remboursement, échec de paiement, résiliation.
        case "CANCELLATION": return isTrial == true ? Badge(label: String(localized: "TRIAL CANCELLED"), color: red) : Badge(label: String(localized: "CANCELLED"), color: red)
        case "BILLING_ISSUE": return Badge(label: String(localized: "BILLING ISSUE"), color: red)
        case "PAUSED": return Badge(label: String(localized: "PAUSED"), color: grey)
        case "EXPIRATION": return Badge(label: String(localized: "EXPIRED"), color: red)
        case "REFUND", "REVOKED": return Badge(label: String(localized: "REFUND"), color: red)
        case "REFUND_REQUESTED": return Badge(label: String(localized: "REFUND REQUEST"), color: red)
        case "REFUND_DECLINED": return Badge(label: String(localized: "REFUND DECLINED"), color: green)
        case "REFUND_REVERSED": return Badge(label: String(localized: "REFUND REVERSED"), color: green)
        case "GRANT": return Badge(label: String(localized: "PROMO"), color: purple, free: true)
        default: return Badge(label: type.replacingOccurrences(of: "_", with: " "), color: grey)
        }
    }
}

/// Badge coloré du type de transaction (ONE TIME, NEW SUB, RENEWAL, TRIAL…).
struct TransactionBadge: View {
    let kind: FeedEvent.Badge
    var size: CGFloat = 10.5
    /// Avec un symbole : badge plein, texte sombre (page Transactions).
    var symbol: String? = nil
    var body: some View {
        HStack(spacing: size * 0.3) {
            if let symbol { Image(systemName: symbol).font(.system(size: size, weight: .bold)) }
            Text(kind.label)
                .font(.system(size: size, weight: .bold)).tracking(size * (symbol == nil ? 0.076 : 0.03))
        }
        .foregroundStyle(symbol == nil ? kind.color : .black)
        .padding(.horizontal, size * (symbol == nil ? 0.86 : 0.6)).padding(.vertical, size * 0.38)
        .background(kind.color.opacity(symbol == nil ? 0.16 : 1), in: Capsule())
        .lineLimit(1).fixedSize()
    }
}
