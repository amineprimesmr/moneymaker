//
//  Finance.swift
//  MoneyMaker — ce que les clients paient, ce qu'Apple ou Stripe garde, ce qui te revient.
//
//  Un seul choix pour toute l'app : « Avec les frais » (payé par les clients) ou
//  « Sans les frais » (ce qui te revient). Aucun impôt n'est calculé ici.
//

import SwiftUI

struct FinanceSettings: Codable, Hashable {
    var appleSmallBusiness: Bool
    var deductAffiliates: Bool?
    var affiliateRate: Double?
}

struct Waterfall: Codable, Hashable {
    struct StoreLine: Codable, Hashable {
        let grossMicros: Int; let vatMicros: Int; let feesMicros: Int; let netMicros: Int
        var estimated: Bool? = nil
    }
    let currency: String
    let days: Int
    let grossMicros: Int
    let withheldMicros: Int
    var affiliateMicros: Int? = nil
    let netRevenueMicros: Int
    let byStore: [String: StoreLine]
    let settings: FinanceSettings
}

/// Virement attendu d'Apple ou de Stripe.
struct Payout: Codable, Hashable, Identifiable {
    let store: String
    let date: Double
    let amountMicros: Int
    var from: Double? = nil
    var to: Double? = nil
    var id: String { "\(store)|\(date)" }
}

extension MoneyMakerClient {
    func finance(days: Int, projectIds: [String]?, since: Date? = nil) async throws -> Waterfall {
        try await get("finance?days=\(days)" + (projectIds.map { "&projectIds=\($0.joined(separator: ","))" } ?? "")
                      + (since.map { "&since=\(Int($0.timeIntervalSince1970 * 1000))" } ?? ""))
    }
    func payouts(projectIds: [String]?) async throws -> (currency: String, list: [Payout]) {
        struct R: Decodable { let currency: String; let payouts: [Payout] }
        let r: R = try await get("finance/plan?days=28" + (projectIds.map { "&projectIds=\($0.joined(separator: ","))" } ?? ""))
        return (r.currency, r.payouts)
    }
    func saveFinance(_ changes: [String: Any]) async throws {
        struct R: Decodable { let settings: FinanceSettings }
        let _: R = try await send("PUT", "finance/settings", body: changes)
    }
}

@MainActor
final class FinanceModel: ObservableObject {
    static let shared = FinanceModel()
    @Published var waterfall: Waterfall?
    @Published var payouts: [Payout] = []
    @Published var currency = "EUR"
    @Published var error: String?
    private var generation = 0

    /// Déconnexion : rien de l'ancien compte ne reste.
    func reset() { generation += 1; waterfall = nil; payouts = []; error = nil }

    func load(_ store: Store) async {
        generation += 1
        let mine = generation, days = store.period == 0 ? 1 : store.periodDays
        do {
            async let w = store.client.finance(days: days, projectIds: store.scopeIds, since: store.monthMode ? CalendarMonth.start : nil)
            async let p = store.client.payouts(projectIds: store.scopeIds)
            let (nw, np) = try await (w, p)
            guard mine == generation else { return }
            withAnimation(.smooth(duration: 0.4)) { waterfall = nw; payouts = np.list; currency = np.currency; error = nil }
        } catch is CancellationError {
        } catch {
            if mine == generation { self.error = error.localizedDescription }
        }
    }
}

// MARK: - Le choix, dans la page Frais (aussi dans les Réglages)

struct FeesToggle: View {
    @EnvironmentObject var store: Store
    @AppStorage(AppPrefs.netKey) private var net = false

    var body: some View {
        MMSegmented(options: [(false, String(localized: "Avec les frais")), (true, String(localized: "Sans les frais"))],
                    selection: Binding(get: { net }, set: { v in
                        guard v != net else { return }
                        net = v
                        store.feesChanged()
                    }))
            .sensoryFeedback(.selection, trigger: net)
    }
}

// MARK: - Page « Frais et virements »

struct FeesPage: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var model = FinanceModel.shared
    @AppStorage(AppPrefs.netKey) private var net = false
    @State private var saving = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            FeesToggle()
            note(net ? String(localized: "Toute l'app affiche ce qui te revient, une fois retiré ce que gardent Apple et Stripe.")
                     : String(localized: "Toute l'app affiche ce que tes clients ont payé."))
            if let w = model.waterfall {
                breakdown(w)
                payouts
                settings(w.settings)
            } else if let e = model.error {
                Label(e, systemImage: "exclamationmark.triangle").font(MMFont.system(13)).foregroundStyle(MMColor.red)
                Button("Réessayer") { Task { await model.load(store) } }.font(MMFont.system(14, .medium)).tint(MMColor.accent)
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
            }
        }
        .task(id: "\(store.period)|\(store.monthMode)|\(store.scopeIds ?? [])") { await model.load(store) }
    }

    private func breakdown(_ w: Waterfall) -> some View {
        MMCard(padding: 18) {
            VStack(alignment: .leading, spacing: 12) {
                MMLabel(text: String(localized: "Où va l'argent"), trailing: store.period == 0 ? String(localized: "aujourd'hui") : (store.monthMode ? CalendarMonth.name : String(localized: "\(w.days) j")))
                line(String(localized: "Payé par tes clients"), w.grossMicros, w.currency)
                line(String(localized: "Gardé par Apple et Stripe"), -w.withheldMicros, w.currency, color: MMColor.ink2)
                if let a = w.affiliateMicros, a != 0 { line(String(localized: "Commissions d'affiliation"), -a, w.currency, color: MMColor.ink2) }
                divider
                line(String(localized: "Pour toi"), w.netRevenueMicros, w.currency, strong: true)
                let stores = w.byStore.sorted { $0.value.grossMicros > $1.value.grossMicros }
                ForEach(stores, id: \.key) { k, v in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack {
                            Text(storeName(k)).font(MMFont.system(14, .medium)).foregroundStyle(MMColor.ink)
                            Spacer()
                            Text(v.netMicros.money(w.currency)).font(MMFont.number(14, .regular)).foregroundStyle(MMColor.ink).mmNumeric()
                        }
                        Text(storeDetail(v, w.currency)).font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(MMColor.fg(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
        }
    }

    private func storeDetail(_ v: Waterfall.StoreLine, _ cur: String) -> String {
        var parts = [String(localized: "Commission \(v.feesMicros.money(cur))")]
        if v.vatMicros != 0 { parts.append(String(localized: "TVA \(v.vatMicros.money(cur))")) }
        parts.append(v.estimated == false ? String(localized: "montants réels") : String(localized: "estimation"))
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    private var payouts: some View {
        MMCard(padding: 18) {
            VStack(alignment: .leading, spacing: 12) {
                MMLabel(text: String(localized: "Prochains virements"))
                if model.payouts.isEmpty {
                    Text("Aucun virement attendu pour l'instant.").font(MMFont.system(14)).foregroundStyle(MMColor.ink3)
                }
                ForEach(model.payouts) { p in
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(storeName(p.store)), vers le \(day(p.date))").font(MMFont.system(14, .medium)).foregroundStyle(MMColor.ink)
                            if let f = p.from, let t = p.to {
                                Text("Ventes du \(day(f)) au \(day(t - 1))").font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                            }
                        }
                        Spacer()
                        Text(p.amountMicros.money(model.currency)).font(MMFont.number(15, .regular)).foregroundStyle(MMColor.ink).mmNumeric()
                    }
                }
            }
        }
        note(String(localized: "Dates et montants estimés. Apple paie environ 33 jours après la fin de son mois, puis ta banque met parfois quelques jours."))
    }

    private func settings(_ s: FinanceSettings) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            MMCard(padding: 0) {
                VStack(spacing: 0) {
                    toggle(String(localized: "Apple garde 15 %"), String(localized: "Seulement si tu es inscrit au Small Business Program. Sinon Apple garde 30 %, ou 26 % dans l'Union européenne."),
                           s.appleSmallBusiness) { save(["appleSmallBusiness": $0]) }
                    divider.padding(.leading, 16)
                    toggle(String(localized: "Déduire les commissions d'affiliation"), nil, s.deductAffiliates == true) { save(["deductAffiliates": $0]) }
                    if s.deductAffiliates == true {
                        Stepper(value: Binding(get: { s.affiliateRate ?? 0.4 }, set: { save(["affiliateRate": ($0 * 100).rounded() / 100]) }), in: 0...1, step: 0.05) {
                            HStack {
                                Text("Commission versée à l'affilié").font(MMFont.system(14))
                                Spacer()
                                Text((s.affiliateRate ?? 0.4).formatted(.percent.precision(.fractionLength(0)))).font(MMFont.number(14, .regular)).foregroundStyle(MMColor.ink2)
                            }
                        }
                        .padding(.horizontal, 16).padding(.bottom, 12)
                    }
                }
                .tint(MMColor.accent).disabled(saving)
            }
            note(String(localized: "Apple retire aussi la TVA du pays du client et la reverse à l'État. Aucun impôt n'est calculé dans l'app."))
        }
    }

    private func toggle(_ title: String, _ detail: String?, _ value: Bool, _ set: @escaping (Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { value }, set: set)) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(MMFont.system(15))
                if let detail { Text(detail).font(MMFont.system(12)).foregroundStyle(MMColor.ink3) }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    private func line(_ title: String, _ micros: Int, _ cur: String, color: Color = MMColor.ink, strong: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(MMFont.system(strong ? 16 : 14, strong ? .semibold : .regular)).foregroundStyle(color)
            Spacer()
            Text(micros.money(cur)).font(MMFont.number(strong ? 24 : 15, .regular)).foregroundStyle(color).mmNumeric()
                .lineLimit(1).minimumScaleFactor(0.6)
        }
    }

    private var divider: some View { Rectangle().fill(MMColor.hairline).frame(height: 1) }
    private func note(_ s: String) -> some View { Text(s).font(MMFont.system(12)).foregroundStyle(MMColor.ink3).padding(.horizontal, 4) }
    /// Le jour tel que donné par Apple (minuit UTC), jamais décalé par le fuseau de l'iPhone.
    private func day(_ ms: Double) -> String {
        var f = Date.FormatStyle.dateTime.day().month(.wide); f.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        return Date(timeIntervalSince1970: ms / 1000).formatted(f)
    }
    private func storeName(_ k: String) -> String {
        ["app_store": "App Store", "mac_app_store": "Mac App Store", "stripe": "Stripe"][k] ?? String(localized: "Autre store")
    }

    private func save(_ changes: [String: Any]) {
        saving = true
        Task {
            do { try await store.client.saveFinance(changes) } catch { model.error = error.localizedDescription }
            await model.load(store)
            saving = false
            if net { store.feesChanged() }
        }
    }
}
