//
//  AppConversion.swift
//  MoneyMaker — conversion d'une app sur sa fiche : paywall, essais, téléchargement → payant,
//  valeur d'un client et évolution jour par jour.
//

import SwiftUI

// MARK: - Données

/// Compteurs du paywall envoyés par le SDK, par jour et par offre.
struct PaywallStats: Decodable, Hashable {
    struct Day: Decodable, Hashable {
        let day: String
        let counts: [String: [String: Int]]
    }
    let byDay: [Day]
}

extension MoneyMakerClient {
    func paywallStats(projectId: String) async throws -> PaywallStats {
        try await cached("projects/\(projectId)/paywall-stats?days=365", ttl: 120)
    }
}

/// Totaux du paywall (toutes offres, ou une seule).
private struct PaywallCounts {
    var impressions = 0, starts = 0, purchases = 0, cancels = 0

    mutating func add(_ c: [String: Int]) {
        impressions += c["impression"] ?? 0
        starts += c["purchase_start"] ?? 0
        purchases += c["purchase"] ?? 0
        cancels += c["cancel"] ?? 0
    }
    var rate: Double? { Self.ratio(purchases, impressions) }
    static func ratio(_ a: Int, _ b: Int) -> Double? { b > 0 ? Double(a) / Double(b) : nil }
}

// MARK: - Section

struct AppConversionSection: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var evo = EvolutionStore.shared
    @ObservedObject private var history = LongHistory.shared
    let project: ProjectSummary

    @ObservedObject private var conv = ConversionStore.shared
    @State private var range: ChartRange = .month
    /// Version choisie ; nil = toutes.
    @State private var version: String?
    @State private var paywall: PaywallStats?
    @State private var ltv: LTVPrediction?
    @State private var loaded = false

    private var pid: String { project.projectId }
    private var long: ProjectSummary? { history.overview?.projects.first { $0.projectId == pid } }
    private var currency: String { long?.currency ?? project.currency }

    /// Jours de la période, du plus ancien à aujourd'hui (même découpage que le serveur).
    private func dayKeys(_ n: Int) -> [String] {
        DayKeys.last(n).map(\.0)
    }

    var body: some View {
        let days = range.days, keys = dayKeys(days)
        let byDay = Dictionary((paywall?.byDay ?? []).map { ($0.day, $0.counts) }, uniquingKeysWith: { a, _ in a })
        let offers = offerCounts(byDay, keys)
        let all = offers.reduce(into: PaywallCounts()) { acc, o in
            acc.impressions += o.counts.impressions; acc.starts += o.counts.starts
            acc.purchases += o.counts.purchases; acc.cancels += o.counts.cancels
        }
        let downloads = long?.downloadsByDay.map { d in keys.map { Double(d[$0] ?? 0) } }
        let newPaying = evo.sum("new_paying", [pid], days: days)
        let started = evo.sum("trials_started", [pid], days: days), converted = evo.sum("trials_converted", [pid], days: days)
        let revenue = long.map { p in keys.reduce(0) { $0 + (p.revenueByDay[$1] ?? 0) - (p.refundsByDay?[$1] ?? 0) } }

        VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
            MMLabel(text: String(localized: "Conversion")).padding(.horizontal, 4).padding(.top, 8)
            MMSegmented(options: ChartRange.allCases.map { ($0, $0.label) }, selection: $range)
            if let c = conv.data[ConversionStore.key(pid, days)], let g = c.groups.first(where: { $0.version == version }) ?? c.groups.first {
                ConversionReport(conversion: c, group: g, applePaying: newPaying.map { Int($0.reduce(0, +)) }, version: $version)
                if offers.count > 1 { offerList(offers) }
                value(revenue: revenue, downloads: downloads, paywall: all, showPaywall: false)
                storeRows()
            } else if conv.waiting(pid, days) {
                ProgressView().frame(maxWidth: .infinity, minHeight: 220)
            } else {
            headline(all, downloads: downloads, newPaying: newPaying, started: started, converted: converted)
            if all.impressions > 0 {
                funnel(all)
                if let n = newPaying.map({ realPaying($0) }), n < all.purchases {
                    note(String(localized: "Le paywall a compté \(all.purchases) achats, tests compris. Clients qui ont vraiment payé : \(n)."))
                }
                if offers.count > 1 { offerList(offers) }
                if let first = paywall?.byDay.map(\.day).min(), let start = keys.first, first > start { coverage(first) }
            } else if loaded {
                note(paywall == nil ? String(localized: "Chiffres du paywall indisponibles pour le moment.")
                                    : String(localized: "Aucun paywall vu sur cette période. Ces chiffres viennent du SDK MoneyMaker installé dans l'app."))
            }
            value(revenue: revenue, downloads: downloads, paywall: all, showPaywall: true)
            rows(byDay, keys, downloads: downloads, newPaying: newPaying, started: started, converted: converted)
            }
        }
        .animation(.smooth(duration: 0.3), value: range)
        .task {
            async let p = try? store.client.paywallStats(projectId: pid)
            async let l = try? store.client.ltvPrediction(projectId: pid)
            async let e: Void = evo.load([pid], client: store.client)
            async let h: Void = history.load(store)
            paywall = await p
            loaded = true
            ltv = await l
            _ = await (e, h)
        }
        // En direct tant que la page est ouverte.
        .task(id: range) {
            while !Task.isCancelled {
                await conv.load(pid, range.days, client: store.client)
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    // MARK: Les taux qui comptent

    private struct Rate: Identifiable { let id: String, symbol: String, value: String, detail: String }

    private func headline(_ c: PaywallCounts, downloads: [Double]?, newPaying: [Double]?, started: [Double]?, converted: [Double]?) -> some View {
        var items: [Rate] = []
        // Vrais payants (ventes réelles, tests exclus) : le SDK, lui, compte aussi les achats de test.
        if let n = newPaying.map({ realPaying($0) }), let r = PaywallCounts.ratio(n, c.impressions) {
            items.append(Rate(id: String(localized: "Payants par affichage"), symbol: "creditcard.fill", value: percentText(r),
                              detail: String(localized: "\(n) payants / \(c.impressions) affichages")))
        }
        if let r = PaywallCounts.ratio(c.cancels, c.starts) {
            items.append(Rate(id: String(localized: "Achats annulés"), symbol: "xmark.circle.fill", value: percentText(r),
                              detail: String(localized: "\(c.cancels) sur \(c.starts) achats lancés")))
        }
        if let d = downloads?.reduce(0, +), d > 0, let n = newPaying?.reduce(0, +) {
            items.append(Rate(id: String(localized: "Téléchargement → payant"), symbol: "arrow.down.app.fill", value: percentText(n / d),
                              detail: String(localized: "\(Int(n)) payants / \(Int(d)) téléchargements")))
        }
        if let s = started?.reduce(0, +), s > 0, let k = converted?.reduce(0, +) {
            items.append(Rate(id: String(localized: "Essai → payant"), symbol: "hourglass", value: percentText(k / s),
                              detail: String(localized: "\(Int(k)) sur \(Int(s)) essais")))
        }
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: RecoveryTileTheme.gridSpacing), GridItem(.flexible())], spacing: RecoveryTileTheme.gridSpacing) {
            ForEach(items) { i in tile(i.symbol, i.id, i.value, i.detail) }
        }
    }

    /// Payants depuis que le paywall est compté.
    private func realPaying(_ v: [Double]) -> Int {
        let first = paywall?.byDay.map(\.day).min() ?? ""
        return Int(zip(dayKeys(v.count), v).reduce(0) { $0 + ($1.0 >= first ? $1.1 : 0) })
    }

    private func tile(_ symbol: String, _ title: String, _ value: String, _ detail: String) -> some View {
        RecoveryTileSurface(radius: 22, dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 8) {
                RecoveryTileHeader(symbol: symbol, title: title, size: 13)
                Text(value).mmNumeric().font(V2Font.system(size: 28, weight: .semibold)).foregroundStyle(RecoveryTileTheme.value)
                    .lineLimit(1).minimumScaleFactor(0.6)
                Text(detail).font(MMFont.system(11)).foregroundStyle(MMColor.ink3).lineLimit(2).minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
            .padding(14)
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: Paywall

    private func offerCounts(_ byDay: [String: [String: [String: Int]]], _ keys: [String]) -> [(name: String, counts: PaywallCounts)] {
        var out: [String: PaywallCounts] = [:]
        for k in keys { for (offer, c) in byDay[k] ?? [:] { out[offer, default: PaywallCounts()].add(c) } }
        return out.map { (name: $0.key, counts: $0.value) }.sorted { $0.counts.impressions > $1.counts.impressions }
    }

    private func funnel(_ c: PaywallCounts) -> some View {
        let steps: [(title: String, symbol: String, count: Int)] = [
            (String(localized: "Paywall affiché"), "rectangle.stack.badge.person.crop", c.impressions),
            (String(localized: "Achat lancé"), "hand.tap.fill", c.starts),
            (String(localized: "Achat réussi"), "checkmark.seal.fill", c.purchases),
        ]
        return RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 14) {
                RecoveryTileHeader(symbol: "line.3.horizontal.decrease", title: String(localized: "Du paywall à l'achat"))
                ForEach(Array(steps.enumerated()), id: \.element.title) { i, s in
                    let share = Double(s.count) / Double(max(c.impressions, 1))
                    VStack(alignment: .leading, spacing: 6) {
                        if i > 0, steps[i - 1].count > 0, s.count <= steps[i - 1].count {
                            Label("−\(percentText(1 - Double(s.count) / Double(steps[i - 1].count))) perdus", systemImage: "arrow.down.right")
                                .font(V2Font.system(size: 12)).foregroundStyle(RecoveryTileTheme.deltaDown.opacity(0.85))
                        }
                        HStack {
                            Label(s.title, systemImage: s.symbol).font(V2Font.system(size: 14, weight: .medium))
                            Spacer()
                            Text(s.count.formatted()).font(V2Font.system(size: 15, weight: .medium))
                            Text(percentText(share)).font(V2Font.system(size: 13)).foregroundStyle(RecoveryTileTheme.footer)
                                .frame(width: 52, alignment: .trailing)
                        }
                        .foregroundStyle(RecoveryTileTheme.value)
                        bar(share)
                    }
                }
            }
            .padding(18)
        }
    }

    private func bar(_ share: Double) -> some View {
        GeometryReader { g in
            Capsule().fill(RecoveryTileTheme.gaugeTrack.opacity(0.6))
                .overlay(alignment: .leading) {
                    Capsule().fill(LinearGradient(colors: [RecoveryTileTheme.violetDeep, RecoveryTileTheme.violetBright], startPoint: .leading, endPoint: .trailing))
                        .frame(width: max(6, g.size.width * min(max(share, 0), 1)))
                }
        }
        .frame(height: 8)
    }

    /// Une ligne par offre testée : celle qui vend le mieux se voit à la longueur de sa barre.
    private func offerList(_ offers: [(name: String, counts: PaywallCounts)]) -> some View {
        let best = max(offers.compactMap { $0.counts.rate }.max() ?? 0, 0.0001)
        return RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 16) {
                RecoveryTileHeader(symbol: "square.stack.3d.up.fill", title: String(localized: "Conversion par offre"))
                ForEach(offers, id: \.name) { o in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(o.name == "default" ? String(localized: "Offre principale") : o.name).font(V2Font.system(size: 14, weight: .medium)).lineLimit(1)
                            Spacer()
                            Text(percentText(o.counts.rate)).font(V2Font.system(size: 16, weight: .semibold))
                        }
                        .foregroundStyle(RecoveryTileTheme.value)
                        bar((o.counts.rate ?? 0) / best)
                        Text("\(o.counts.purchases) achats / \(o.counts.impressions) affichages").font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
                    }
                }
                if (offers.map(\.counts.impressions).min() ?? 0) < 200 || offers.reduce(0, { $0 + $1.counts.purchases }) < 20 {
                    Text("Encore peu d'achats : l'écart entre les offres peut venir du hasard.").font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
                }
            }
            .padding(18)
        }
    }

    private func coverage(_ first: String) -> some View {
        let d = (try? Date(first, strategy: .iso8601.year().month().day())) ?? Date()
        return note(String(localized: "Paywall compté depuis le \(d.formatted(.dateTime.day().month(.wide)))."))
    }

    private func note(_ text: String) -> some View {
        Text(text).font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
    }

    // MARK: Ce que ça rapporte

    @ViewBuilder
    private func value(revenue: Int?, downloads: [Double]?, paywall c: PaywallCounts, showPaywall: Bool) -> some View {
        let d = downloads?.reduce(0, +) ?? 0
        let items: [Rate] = {
            var out: [Rate] = []
            if let revenue, d > 0 {
                out.append(Rate(id: String(localized: "Revenu par téléchargement"), symbol: "arrow.down.circle.fill", value: Int(Double(revenue) / d).money(currency),
                                detail: String(localized: "\(revenue.money(currency)) sur la période")))
            }
            if let g = ltv?.groups.filter({ $0.ltv12 != nil && $0.confidence != "low" }), !g.isEmpty {
                let n = g.reduce(0) { $0 + $1.customers }
                if n > 0 {
                    out.append(Rate(id: String(localized: "Valeur d'un client"), symbol: "person.crop.circle.badge.checkmark",
                                    value: (g.reduce(0) { $0 + ($1.ltv12 ?? 0) * $1.customers } / n).money(ltv?.currency ?? currency),
                                    detail: String(localized: "Estimée sur 12 mois, \(n) clients")))
                }
            }
            if showPaywall, d > 0, c.impressions > 0, paywallCoversRange {
                out.append(Rate(id: String(localized: "Affichages du paywall"), symbol: "eye.fill", value: (Double(c.impressions) / d).formatted(.number.precision(.fractionLength(1))),
                                detail: String(localized: "Par téléchargement")))
            }
            if let churn = project.churnRate {
                out.append(Rate(id: String(localized: "Désabonnement"), symbol: "arrow.uturn.down", value: percentText(churn),
                                detail: String(localized: "Abonnés perdus")))
            }
            return out
        }()
        if !items.isEmpty {
            MMLabel(text: String(localized: "Valeur")).padding(.horizontal, 4).padding(.top, 8)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: RecoveryTileTheme.gridSpacing), GridItem(.flexible())], spacing: RecoveryTileTheme.gridSpacing) {
                ForEach(items) { i in tile(i.symbol, i.id, i.value, i.detail) }
            }
        }
    }

    /// Faux si le paywall n'a été compté que sur une partie de la période (taux sans objet).
    private var paywallCoversRange: Bool {
        guard let first = paywall?.byDay.map(\.day).min(), let start = dayKeys(range.days).first else { return false }
        return first <= start
    }

    // MARK: Évolution

    private func rows(_ byDay: [String: [String: [String: Int]]], _ keys: [String], downloads: [Double]?, newPaying: [Double]?, started: [Double]?, converted: [Double]?) -> some View {
        let daily = keys.map { k in (byDay[k] ?? [:]).values.reduce(into: PaywallCounts()) { $0.add($1) } }
        // Taux sur 7 jours glissants : un jour seul a trop peu d'affichages.
        let rolling = daily.indices.map { i -> Double in
            let w = daily[max(0, i - 6)...i]
            return PaywallCounts.ratio(w.reduce(0) { $0 + $1.purchases }, w.reduce(0) { $0 + $1.impressions }) ?? 0
        }
        func bars(_ title: String, _ symbol: String, _ v: [Double]?, always: Bool = false) -> Row? {
            guard let v, always || v.contains(where: { $0 > 0 }) else { return nil }
            return Row(id: title, symbol: symbol, value: Int(v.reduce(0, +)).formatted(), spark: .bars(v))
        }
        func series(_ name: String) -> [Double]? { evo.sum(name, [pid], days: range.days) }
        var items: [Row?] = [bars(String(localized: "Paywall affiché"), "rectangle.stack.badge.person.crop", daily.map { Double($0.impressions) })]
        if daily.contains(where: { $0.impressions > 0 }) {
            items.append(Row(id: String(localized: "Taux d'achat (7 jours)"), symbol: "percent", value: percentText(rolling.last), spark: .line(rolling)))
        }
        items += [
            bars(String(localized: "Téléchargements"), "arrow.down.app.fill", downloads),
            bars(String(localized: "Nouveaux payants"), "person.badge.plus", newPaying),
            bars(String(localized: "Essais démarrés"), "hourglass", started),
            bars(String(localized: "Essais convertis"), "checkmark.seal.fill", converted),
            bars(String(localized: "Renouvellements"), "arrow.clockwise", series("renewals")),
            bars(String(localized: "Annulations"), "xmark.circle", series("cancellations")),
            bars(String(localized: "Remboursements"), "arrow.uturn.backward", series("refunds")),
            bars(String(localized: "Problèmes de paiement"), "exclamationmark.triangle", series("billing_issues")),
        ]
        let shown = items.compactMap { $0 }
        return VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
            if !shown.isEmpty { MMLabel(text: String(localized: "Évolution")).padding(.horizontal, 4).padding(.top, 8) }
            ForEach(shown) { r in
                EvolutionRow(value: r.value, spark: r.spark) { RecoveryTileHeader(symbol: r.symbol, title: r.id) }
            }
        }
    }

    /// Après l'achat : ce qu'Apple et Stripe ont vraiment enregistré.
    private func storeRows() -> some View {
        let shown: [Row] = [
            ("trials_converted", String(localized: "Essais convertis"), "checkmark.seal.fill"),
            ("renewals", String(localized: "Renouvellements"), "arrow.clockwise"),
            ("cancellations", String(localized: "Annulations"), "xmark.circle"),
            ("refunds", String(localized: "Remboursements"), "arrow.uturn.backward"),
            ("billing_issues", String(localized: "Problèmes de paiement"), "exclamationmark.triangle"),
        ].compactMap { name, title, symbol in
            guard let v = evo.sum(name, [pid], days: range.days), v.contains(where: { $0 > 0 }) else { return nil }
            return Row(id: title, symbol: symbol, value: Int(v.reduce(0, +)).formatted(), spark: .bars(v))
        }
        return VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
            if !shown.isEmpty { MMLabel(text: String(localized: "Après l'achat")).padding(.horizontal, 4).padding(.top, 8) }
            ForEach(shown) { r in
                EvolutionRow(value: r.value, spark: r.spark) { RecoveryTileHeader(symbol: r.symbol, title: r.id) }
            }
        }
    }

    private struct Row: Identifiable { let id: String, symbol: String, value: String, spark: EvolutionSpark }
}
