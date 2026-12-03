//
//  MMBadge.swift
//  MoneyMaker — badge du type de transaction (ONE TIME, NEW SUB, TRIAL…) : libellé et couleur,
//  source unique pour l'app et les widgets.
//

import SwiftUI
import WidgetKit

extension FeedEvent {
    struct Badge { let label: String; let color: Color; var free = false }
    /// Couleurs vives des badges (texte noir par-dessus).
    enum Palette {
        static let purple = Color(red: 0.69, green: 0.38, blue: 1), blue = Color(red: 0.27, green: 0.52, blue: 1)
        static let green = Color(red: 0.1, green: 0.92, blue: 0.46), teal = Color(red: 0.08, green: 0.85, blue: 0.94)
        static let red = Color(red: 1, green: 0.24, blue: 0.3), orange = Color(red: 1, green: 0.58, blue: 0.1)
        static let grey = Color(white: 0.68)
    }
    /// Type de transaction, comme les badges des transactions RevenueCat.
    var badge: Badge {
        let purple = Palette.purple, blue = Palette.blue, green = Palette.green, teal = Palette.teal, red = Palette.red, grey = Palette.grey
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
    var symbol: String? = nil
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        // Widgets teintés : iOS remplace toutes les couleurs, un badge plein y serait illisible.
        let solid = mode == .fullColor
        HStack(spacing: size * 0.3) {
            if let symbol { Image(systemName: symbol).font(.system(size: size, weight: .heavy)) }
            Text(kind.label).font(.system(size: size, weight: .heavy)).tracking(size * 0.04)
        }
        .foregroundStyle(solid ? Color.black.opacity(0.88) : kind.color)
        // Lettres gravées : fin reflet sous le texte.
        .shadow(color: .white.opacity(solid ? 0.38 : 0), radius: 0, x: 0, y: 0.7)
        .padding(.horizontal, size * 0.78).padding(.vertical, size * 0.42)
        .background { if solid { relief } else { Capsule().fill(kind.color.opacity(0.16)) } }
        .lineLimit(1).fixedSize()
    }

    /// Pastille bombée : tranche sombre dessous, dégradé lumineux, reflet en haut, arêtes et lueur colorée.
    private var relief: some View {
        ZStack {
            Capsule().fill(kind.color)
                .overlay { Capsule().fill(.black.opacity(0.55)) }
                .offset(y: size * 0.14)
                .shadow(color: kind.color.opacity(0.45), radius: size * 0.45, y: size * 0.2)
            Capsule().fill(kind.color)
            Capsule().fill(LinearGradient(stops: [.init(color: .white.opacity(0.42), location: 0), .init(color: .white.opacity(0), location: 0.5),
                                                  .init(color: .black.opacity(0.26), location: 1)], startPoint: .top, endPoint: .bottom))
            GeometryReader { g in
                Capsule()
                    .fill(LinearGradient(colors: [.white.opacity(0.6), .white.opacity(0.04)], startPoint: .top, endPoint: .bottom))
                    .frame(width: max(0, g.size.width - g.size.height * 0.5), height: g.size.height * 0.4)
                    .position(x: g.size.width / 2, y: g.size.height * 0.28)
            }
            Capsule().strokeBorder(LinearGradient(colors: [.white.opacity(0.8), .white.opacity(0.1), .black.opacity(0.35)],
                                                  startPoint: .top, endPoint: .bottom), lineWidth: max(0.7, size * 0.07))
        }
    }
}
