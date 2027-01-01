//
//  ConversionReport.swift
//  MoneyMaker — de l'installation au paiement, personne par personne : le taux qui compte, l'entonnoir,
//  les écrans où les gens partent, chaque version de l'app comparée aux autres, et l'évolution.
//

import SwiftUI

// MARK: - Données

struct AppConversion: Codable, Hashable {
    struct Counts: Codable, Hashable {
        let installs, onboarding, paywall, start, subscribed, trial, paid: Int
        func rate(_ n: Int) -> Double? { installs > 0 ? Double(n) / Double(installs) : nil }
    }
    struct Daily: Codable, Hashable { let installs, paywall, subscribed, paid: [Double] }
    struct Screen: Codable, Hashable { let name, label: String; let seen, left: Int }
    struct Group: Codable, Hashable {
        /// nil : toutes les versions.
        let version: String?
        let counts: Counts
        let previous: Counts?
        let daily: Daily
        let screens: [Screen]
        let flags: [String: String]
    }
    let days: Int
    let since: String?
    let onboardingEndsAfterPaywall: Bool
    let tracked: [String]
    let groups: [Group]
    let updatedAt: Double
}

@MainActor
final class ConversionStore: ObservableObject {
    static let shared = ConversionStore()
    @Published private(set) var data: [String: AppConversion] = [:]
    /// Réponses reçues, même vides : sans elles, on attend encore.
    @Published private var answered: Set<String> = []
    private var generation = 0

    static func key(_ pid: String, _ days: Int) -> String { "\(pid)|\(days)" }
    func waiting(_ pid: String, _ days: Int) -> Bool { !answered.contains(Self.key(pid, days)) }
    func reset() { generation += 1; data = [:]; answered = [] }

    func load(_ pid: String, _ days: Int, client: MoneyMakerClient, force: Bool = false) async {
        struct R: Decodable { let conversion: AppConversion? }
        let gen = generation, k = Self.key(pid, days)
        let r: R? = try? await client.get("projects/\(pid)/conversion?days=\(days)\(force ? "&force=1" : "")" + MoneyMakerClient.tzQuery)
        guard gen == generation, !Task.isCancelled else { return }
        // Réseau coupé : les derniers chiffres restent affichés.
        if let r, data[k] != r.conversion { data[k] = r.conversion }
        if !answered.contains(k) { answered.insert(k) }
    }

    func refresh(client: MoneyMakerClient) async {
        for k in data.keys {
            let p = k.split(separator: "|")
            if p.count == 2, let d = Int(p[1]) { await load(String(p[0]), d, client: client, force: true) }
        }
    }
}

// MARK: - Rapport

struct ConversionReport: View {
    let conversion: AppConversion
    let group: AppConversion.Group
    /// Nouveaux payants enregistrés par Apple et Stripe sur la période.
    let applePaying: Int?
    @Binding var version: String?
    @State private var allScreens = false

    private var c: AppConversion.Counts { group.counts }
    /// Une version avec moins de 20 installations n'apprend rien.
    private var versions: [AppConversion.Group] { conversion.groups.filter { $0.version != nil && $0.counts.installs >= 20 } }

    var body: some View {
        VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
            if versions.count > 1 { versionPicker }
            hero
            funnel
            if group.screens.contains(where: { $0.left > 0 }) { exits }
            if versions.count > 1 { comparison }
            evolution
        }
    }

    // MARK: Version

    private var versionPicker: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip(String(localized: "Toutes les versions"), nil)
                ForEach(versions, id: \.version) { g in chip(g.version ?? "", g.version) }
            }
            .padding(.horizontal, 2)
        }
        .scrollIndicators(.hidden)
        .sensoryFeedback(.selection, trigger: version)
    }

    private func chip(_ label: String, _ v: String?) -> some View {
        let on = group.version == v
        return Button { withAnimation(.smooth(duration: 0.3)) { version = v } } label: {
            Text(label).font(MMFont.system(13, on ? .medium : .regular)).monospacedDigit()
                .foregroundStyle(on ? MMColor.ink : MMColor.ink3)
                .padding(.horizontal, 14).frame(height: 34)
                .mmGlass(in: Capsule(), interactive: true)
                .overlay { if on { Capsule().strokeBorder(MMColor.fg(0.35), lineWidth: 1) } }
                .contentShape(Capsule())
        }
        .buttonStyle(MMPressStyle(scale: 0.95))
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: Le chiffre qui compte

    private var hero: some View {
        let rate = c.rate(c.paid)
        let delta: Double? = group.previous.flatMap { p in
            guard let now = rate, let old = p.rate(p.paid) else { return nil }
            return (now - old) * 100
        }
        return RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 10) {
                RecoveryTileHeader(symbol: "creditcard.fill", title: String(localized: "Installation → payant"))
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(percentText(rate)).mmNumeric().font(V2Font.system(size: 46, weight: .semibold)).foregroundStyle(RecoveryTileTheme.value)
                    if let delta, abs(delta) >= 0.05 {
                        Text("\(delta > 0 ? "+" : "−")\(abs(delta).formatted(.number.precision(.fractionLength(1)))) pt")
                            .font(V2Font.system(size: 14, weight: .medium)).monospacedDigit()
                            .foregroundStyle(delta > 0 ? RecoveryTileTheme.deltaUp : RecoveryTileTheme.deltaDown)
                    }
                }
                Text("\(c.paid) payants sur \(c.installs) installations").font(V2Font.system(size: 15)).foregroundStyle(RecoveryTileTheme.value)
                if c.trial > 0 { small(String(localized: "+ \(c.trial) essais gratuits, comptés à part")) }
                if delta != nil { small(String(localized: "Comparé à la période d'avant")) }
                if group.version == nil, let applePaying { small(String(localized: "Ventes enregistrées par les stores : \(applePaying) nouveaux payants")) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .accessibilityElement(children: .combine)
        }
    }

    private func small(_ t: String) -> some View { Text(t).font(MMFont.system(12)).foregroundStyle(MMColor.ink3) }

    // MARK: Entonnoir

    private struct Step: Identifiable { let id: String, symbol: String, count: Int }

    private var steps: [Step] {
        let on = Set(conversion.tracked)
        var out = [Step(id: String(localized: "Installation"), symbol: "arrow.down.app.fill", count: c.installs)]
        if on.contains("onboarding"), !conversion.onboardingEndsAfterPaywall {
            out.append(Step(id: String(localized: "Onboarding terminé"), symbol: "list.bullet.clipboard", count: c.onboarding))
        }
        if on.contains("paywall") {
            out.append(Step(id: conversion.onboardingEndsAfterPaywall ? String(localized: "Onboarding fini, paywall vu") : String(localized: "Paywall vu"),
                            symbol: "rectangle.stack.badge.person.crop", count: c.paywall))
        }
        if on.contains("start") { out.append(Step(id: String(localized: "Achat lancé"), symbol: "hand.tap.fill", count: c.start)) }
        if c.trial > 0 { out.append(Step(id: String(localized: "Essai ou achat"), symbol: "hourglass", count: c.subscribed)) }
        out.append(Step(id: String(localized: "Payant"), symbol: "checkmark.seal.fill", count: c.paid))
        return out
    }

    private var funnel: some View {
        let list = steps
        return RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 14) {
                RecoveryTileHeader(symbol: "line.3.horizontal.decrease", title: String(localized: "Sur 100 installations"))
                ForEach(Array(list.enumerated()), id: \.element.id) { i, s in
                    VStack(alignment: .leading, spacing: 6) {
                        if i > 0, list[i - 1].count > s.count {
                            let lost = list[i - 1].count - s.count
                            Label("−\(percentText(Double(lost) / Double(list[i - 1].count))) · \(lost) personnes", systemImage: "arrow.down.right")
                                .font(V2Font.system(size: 12)).foregroundStyle(RecoveryTileTheme.deltaDown.opacity(0.85))
                        }
                        HStack {
                            Label(s.id, systemImage: s.symbol).font(V2Font.system(size: 14, weight: .medium)).lineLimit(1).minimumScaleFactor(0.8)
                            Spacer()
                            Text(s.count.formatted()).font(V2Font.system(size: 13)).foregroundStyle(RecoveryTileTheme.footer)
                            Text(percentText(c.rate(s.count))).font(V2Font.system(size: 16, weight: .semibold)).frame(minWidth: 54, alignment: .trailing)
                        }
                        .foregroundStyle(RecoveryTileTheme.value)
                        bar(c.rate(s.count) ?? 0)
                    }
                    .accessibilityElement(children: .combine)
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

    // MARK: Où les gens partent

    private var exits: some View {
        let top = group.screens.filter { $0.left > 0 }.sorted { $0.left > $1.left }.prefix(5)
        // Un écran vu par une poignée de personnes (retour en arrière, connexion) n'est pas une étape.
        let shown = allScreens ? group.screens.filter { Double($0.seen) >= Double(c.installs) * 0.02 || $0.left > 0 } : Array(top)
        return RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 14) {
                RecoveryTileHeader(symbol: "rectangle.portrait.and.arrow.right", title: String(localized: "Où les gens partent"))
                small(allScreens ? String(localized: "Tous les écrans, dans l'ordre de l'onboarding") : String(localized: "Dernier écran vu avant de quitter, sans voir le paywall"))
                ForEach(shown, id: \.name) { s in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.label).font(V2Font.system(size: 14, weight: .medium)).foregroundStyle(RecoveryTileTheme.value).lineLimit(1)
                            Text("Vu par \(s.seen) personnes").font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
                        }
                        Spacer()
                        if s.left > 0 {
                            Text("−\(s.left)").font(V2Font.system(size: 16, weight: .semibold)).monospacedDigit().foregroundStyle(RecoveryTileTheme.value)
                            Text(percentText(c.rate(s.left))).font(V2Font.system(size: 13)).foregroundStyle(RecoveryTileTheme.deltaDown.opacity(0.85))
                                .frame(minWidth: 44, alignment: .trailing)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                Button { withAnimation(.smooth(duration: 0.3)) { allScreens.toggle() } } label: {
                    Text(allScreens ? "Afficher moins" : "Voir tous les écrans").font(V2Font.system(size: 13, weight: .medium)).foregroundStyle(MMColor.ink)
                        .padding(.horizontal, 14).frame(height: 32).mmGlass(in: Capsule(), interactive: true)
                }
                .buttonStyle(MMPressStyle(scale: 0.96)).frame(maxWidth: .infinity)
            }
            .padding(18)
        }
    }

    // MARK: Versions

    private var comparison: some View {
        RecoveryTileSurface(dotsAnchor: .topTrailing, dotsReach: 0.6) {
            VStack(alignment: .leading, spacing: 14) {
                RecoveryTileHeader(symbol: "square.stack.3d.up.fill", title: String(localized: "Version par version"))
                Grid(alignment: .trailing, horizontalSpacing: 8, verticalSpacing: 14) {
                    GridRow {
                        head("Version").gridColumnAlignment(.leading)
                        head("Installations"); head("Paywall vu"); head("Achat lancé"); head("Payants")
                    }
                    ForEach(versions, id: \.version) { g in
                        GridRow {
                            Text(g.version ?? "").font(V2Font.system(size: 15, weight: .semibold)).foregroundStyle(RecoveryTileTheme.value)
                            Text(g.counts.installs.formatted()).font(V2Font.system(size: 14)).foregroundStyle(RecoveryTileTheme.footer)
                            cell(g, g.counts.paywall, "paywall")
                            cell(g, g.counts.start, "start")
                            cell(g, g.counts.paid, "paid")
                        }
                    }
                }
                .monospacedDigit()
                small(String(localized: "Vert : meilleure que les autres versions. Rouge : moins bonne. Sans couleur : écart trop petit pour conclure."))
            }
            .padding(18)
        }
    }

    private func head(_ t: LocalizedStringKey) -> some View {
        Text(t).font(MMFont.system(11)).foregroundStyle(MMColor.ink3).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, alignment: t == "Version" ? .leading : .trailing)
    }

    private func cell(_ g: AppConversion.Group, _ n: Int, _ flag: String) -> some View {
        let f = g.flags[flag]
        return Text(percentText(g.counts.rate(n))).font(V2Font.system(size: 15, weight: .medium))
            .foregroundStyle(f == "better" ? RecoveryTileTheme.deltaUp : f == "worse" ? RecoveryTileTheme.deltaDown : RecoveryTileTheme.value)
    }

    // MARK: Évolution

    /// Taux sur 7 jours glissants : un jour seul a trop peu d'installations. Un jour sans installation garde le taux d'avant.
    private func rolling(_ v: [Double]) -> [Double] {
        let n = group.daily.installs
        guard let first = n.firstIndex(where: { $0 > 0 }) else { return [] }
        var last = 0.0
        return n.indices.dropFirst(first).map { i in
            let w = max(0, i - 6)...i, base = w.reduce(0) { $0 + n[$1] }
            if base > 0 { last = w.reduce(0) { $0 + v[$1] } / base }
            return last
        }
    }

    @ViewBuilder private var evolution: some View {
        let d = group.daily, seen = rolling(d.paywall), paid = rolling(d.paid)
        if c.installs > 0 {
            MMLabel(text: String(localized: "Évolution")).padding(.horizontal, 4).padding(.top, 8)
            EvolutionRow(value: c.installs.formatted(), spark: .bars(d.installs)) { RecoveryTileHeader(symbol: "arrow.down.app.fill", title: String(localized: "Installations")) }
            EvolutionRow(value: percentText(seen.last), spark: seen.count > 1 ? .line(seen) : nil) {
                RecoveryTileHeader(symbol: "rectangle.stack.badge.person.crop", title: String(localized: "Paywall vu"), period: String(localized: "(7 jours)"))
            }
            EvolutionRow(value: percentText(paid.last), spark: paid.count > 1 ? .line(paid) : nil) {
                RecoveryTileHeader(symbol: "creditcard.fill", title: String(localized: "Payants"), period: String(localized: "(7 jours)"))
            }
        }
    }
}
