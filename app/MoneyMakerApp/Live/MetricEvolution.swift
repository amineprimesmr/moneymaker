//
//  MetricEvolution.swift
//  MoneyMaker — évolution jour par jour des chiffres (vraies courbes du serveur), cartes des jours et lignes de données.
//

import SwiftUI

// MARK: - Données

/// Toutes les courbes d'un business, un point par jour UTC, du plus ancien à aujourd'hui.
struct EvolutionData: Decodable, Hashable {
    let currency: String
    let series: [String: [Double]]
}

@MainActor
final class EvolutionStore: ObservableObject {
    static let shared = EvolutionStore()
    @Published private(set) var data: [String: EvolutionData] = [:]
    private var loadedAt: [String: Date] = [:]
    private var currency: String?
    private var generation = 0

    /// Déconnexion : rien de l'ancien compte ne reste.
    func reset() { generation += 1; data = [:]; loadedAt = [:]; currency = nil }

    func load(_ ids: [String], client: MoneyMakerClient, maxAge: TimeInterval = 300) async {
        let cur = MoneyMakerClient.displayCurrency
        if cur != currency { reset(); currency = cur }
        let gen = generation
        let due = ids.filter { Date().timeIntervalSince(loadedAt[$0] ?? .distantPast) > maxAge }
        guard !due.isEmpty else { return }
        due.forEach { loadedAt[$0] = .now }
        var fresh: [String: EvolutionData] = [:]
        await withTaskGroup(of: (String, EvolutionData?).self) { group in
            for id in due {
                group.addTask {
                    (id, try? await client.get("projects/\(id)/evolution?days=365" + (cur.map { "&currency=\($0)" } ?? "")))
                }
            }
            for await (id, d) in group { if let d { fresh[id] = d } }
        }
        guard gen == generation else { return }
        // Un échec (réseau, page fermée) sera retenté à la prochaine ouverture.
        for id in due where fresh[id] == nil { loadedAt[id] = nil }
        if !fresh.isEmpty { data.merge(fresh) { $1 } }
    }

    /// Somme d'une courbe sur plusieurs business ; nil tant qu'un des business n'est pas chargé.
    func sum(_ name: String, _ ids: [String], days: Int) -> [Double]? {
        guard !ids.isEmpty else { return nil }
        var out = [Double](repeating: 0, count: days)
        for id in ids {
            guard let s = data[id]?.series[name] else { return nil }
            for (i, v) in s.suffix(days).enumerated() { out[days - min(days, s.count) + i] += v }
        }
        return out
    }

    /// Part a/b sur 28 jours glissants (désabonnement, conversion des essais).
    func rollingRatio(_ a: String, _ b: String, _ ids: [String], days: Int, averageBase: Bool = false) -> [Double]? {
        guard let top = sum(a, ids, days: days + 27), let base = sum(b, ids, days: days + 27) else { return nil }
        return (0..<days).map { i in
            let t = top[i...(i + 27)].reduce(0, +), d = base[i...(i + 27)].reduce(0, +) / (averageBase ? 28 : 1)
            return d > 0 ? t / d : 0
        }
    }
}

// MARK: - Petit graphique d'une ligne

enum EvolutionSpark: Hashable {
    /// Niveau qui évolue (MRR, abonnés).
    case line([Double], money: Bool = false)
    /// Quantité par jour (ventes, renouvellements).
    case bars([Double], money: Bool = false)
}

struct EvolutionSparkView: View {
    let spark: EvolutionSpark

    var body: some View {
        switch spark {
        case .line(let v, let money):
            RecoveryVioletLine(values: Self.sample(v, 60), money: money).id(v.count)
        case .bars(let v, let money):
            let b = Self.group(v, 18), hi = max(b.max() ?? 0, 0.0001)
            let tint = money ? Color(red: 0.25, green: 0.92, blue: 0.52) : RecoveryTileTheme.violetBright
            GeometryReader { g in
                HStack(alignment: .bottom, spacing: 3) {
                    ForEach(Array(b.enumerated()), id: \.offset) { _, x in
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(x > 0 ? AnyShapeStyle(LinearGradient(colors: [tint, tint.opacity(0.45)], startPoint: .top, endPoint: .bottom))
                                        : AnyShapeStyle(RecoveryTileTheme.gaugeTrack))
                            .frame(maxWidth: .infinity)
                            .frame(height: max(3, g.size.height * x / hi))
                    }
                }
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            .padding(.vertical, 8)
        }
    }

    /// Garde le premier et le dernier point.
    private static func sample(_ v: [Double], _ n: Int) -> [Double] {
        guard v.count > n else { return v }
        return (0..<n).map { v[$0 * (v.count - 1) / (n - 1)] }
    }
    /// Additionne les jours pour tenir dans la largeur.
    private static func group(_ v: [Double], _ n: Int) -> [Double] {
        guard v.count > n else { return v }
        return (0..<n).map { i in v[(i * v.count / n)..<((i + 1) * v.count / n)].reduce(0, +) }
    }
}

/// Une donnée : nom et chiffre à gauche, évolution à droite.
struct EvolutionRow<Leading: View>: View {
    let value: String
    let spark: EvolutionSpark?
    @ViewBuilder var leading: Leading

    static var radius: CGFloat { 18 }

    var body: some View {
        RecoveryTileSurface(radius: Self.radius, dotsAnchor: .topTrailing, dotsReach: 0.6) {
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    leading
                    Text(value).mmNumeric()
                        .font(V2Font.system(size: 22, weight: .medium)).foregroundStyle(RecoveryTileTheme.value)
                        .lineLimit(1).minimumScaleFactor(0.6)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let spark {
                    EvolutionSparkView(spark: spark).frame(width: 132).accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .frame(maxWidth: .infinity).frame(height: 86)
            .accessibilityElement(children: .combine)
        }
    }
}

// MARK: - Carte d'un jour

/// Carte en relief : tranche sombre dessous, face en dégradé, arête éclairée en haut à gauche.
struct DayCard: View {
    let date: Date
    let value: String
    /// Variation du jour (« +68 € »), verte ou rouge ; nil quand rien n'a bougé.
    var change: (text: String, up: Bool)? = nil
    let selected: Bool
    @Environment(\.colorScheme) private var scheme

    static let size = CGSize(width: 104, height: 108)

    var body: some View {
        let today = Calendar.current.isDateInToday(date)
        VStack(alignment: .leading, spacing: 0) {
            Text(today ? String(localized: "Aujourd'hui") : date.formatted(.dateTime.weekday(.abbreviated)).capitalized)
                .font(MMFont.system(12, .semibold)).foregroundStyle(selected ? MMColor.inkInverse : MMColor.ink)
            Text(date.formatted(.dateTime.day().month(.abbreviated)))
                .font(MMFont.system(11)).foregroundStyle(selected ? MMColor.inkInverse.opacity(0.6) : MMColor.ink3)
                .padding(.top, 1)
            Spacer(minLength: 4)
            Text(value).mmNumeric()
                .font(V2Font.system(size: 20, weight: .semibold)).foregroundStyle(selected ? MMColor.inkInverse : MMColor.ink)
                .minimumScaleFactor(0.6)
            if let change {
                Text(change.text).mmNumeric()
                    .font(MMFont.system(11, .semibold))
                    .foregroundStyle(change.up ? RecoveryTileTheme.deltaUp : RecoveryTileTheme.deltaDown)
                    .padding(.top, 2)
            }
        }
        .lineLimit(1)
        .padding(12)
        .frame(width: Self.size.width, height: Self.size.height, alignment: .topLeading)
        .background { surface }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var surface: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        let light = scheme == .light
        return ZStack {
            // Tranche : donne l'épaisseur.
            shape.fill(light ? Color(white: 0.82) : Color(white: 0.015)).offset(y: 4)
                .shadow(color: .black.opacity(light ? 0.14 : 0.6), radius: 7, y: 5)
            if selected {
                shape.fill(MMColor.ink)
            } else {
                shape.fill(LinearGradient(colors: light ? [.white, Color(white: 0.965)] : [Color(white: 0.17), Color(white: 0.075)],
                                          startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            shape.strokeBorder(LinearGradient(colors: [.white.opacity(light ? 1 : 0.32), .white.opacity(light ? 0.2 : 0.04)],
                                              startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1)
        }
    }
}
