//
//  HomeMetrics.swift
//  MoneyMaker — les chiffres de l'Accueil (une carte par chiffre) et leur page de détail.
//

import SwiftUI

enum HomeMetric: String, CaseIterable, Hashable, Identifiable {
    case today, mrr, revenue, subscriptions, paying, trials, downloads, newCustomers
    var id: String { rawValue }

    var theme: MetricTheme {
        switch self {
        case .today: .rose
        case .mrr: .mint
        case .revenue: .cobalt
        case .subscriptions: .violet
        case .paying: .teal
        case .trials: .amber
        case .downloads: .sky
        case .newCustomers: .ember
        }
    }

    func title(_ o: Overview) -> String {
        switch self {
        case .today: String(localized: "Aujourd'hui")
        case .mrr: "MRR"
        case .revenue: String(localized: "Revenu")
        case .subscriptions: String(localized: "Abonnés actifs")
        case .paying: String(localized: "Utilisateurs payants")
        case .trials: String(localized: "Essais en cours")
        case .downloads: String(localized: "Téléchargements")
        case .newCustomers: String(localized: "Nouveaux clients")
        }
    }

    /// Période couverte par le chiffre de la carte d'Accueil : « (28 jours) » ou « (décembre) ».
    func period(_ o: Overview) -> String? {
        switch self {
        case .revenue, .downloads:
            o.periodStart != nil ? "(\(CalendarMonth.name))" : String(localized: "(\(o.periodDays) jours)")
        default: nil
        }
    }

    /// Les cartes affichées pour ce périmètre (celles sans donnée sont masquées).
    static func visible(_ o: Overview, today: Today?) -> [HomeMetric] {
        allCases.filter { m in
            switch m {
            case .today: today != nil
            case .trials: o.hasTrials ?? (o.activeTrials > 0)
            // Inconnus (null) mais une app App Store est connectée : carte « — » avec l'explication.
            case .downloads: o.downloads != nil || o.expectsDownloads
            // Abonnés actifs : dans le détail du MRR ; nouveaux clients : dans le détail des clients.
            case .subscriptions, .newCustomers: false
            default: true
            }
        }
    }

    var isMoney: Bool { [.today, .mrr, .revenue].contains(self) }

    /// Valeur d'un business pour ce chiffre (micros pour l'argent).
    func value(_ p: ProjectSummary) -> Double {
        switch self {
        case .today, .revenue: Double(p.shownRevenueMicros)
        case .mrr: Double(p.mrrMicros)
        case .subscriptions: Double(p.activeSubscriptions)
        case .paying: Double(p.payingCustomers ?? p.activeSubscriptions)
        case .trials: Double(p.activeTrials)
        case .downloads: Double(p.downloads ?? 0)
        case .newCustomers: Double(p.newCustomers)
        }
    }

    func total(_ o: Overview, today: Today?) -> Double {
        switch self {
        case .today: Double(today?.shownMicros ?? 0)
        case .mrr: Double(o.mrrMicros)
        case .revenue: Double(o.shownRevenueMicros)
        case .subscriptions: Double(o.activeSubscriptions)
        case .paying: Double(o.payingCustomers ?? o.activeSubscriptions)
        case .trials: Double(o.activeTrials)
        case .downloads: Double(o.downloads ?? 0)
        case .newCustomers: Double(o.newCustomers)
        }
    }

    func format(_ v: Double, _ o: Overview, compact: Bool = false) -> String {
        isMoney ? Int(v).money(o.currency, compact: compact) : Int(v).formatted()
    }

    /// Valeur affichée : « — » pour des téléchargements pas encore connus (jamais un faux 0).
    func display(_ o: Overview, today: Today?) -> String {
        self == .downloads && o.downloads == nil ? "—" : format(total(o, today: today), o)
    }

    /// Explication courte quand les téléchargements ne sont pas encore disponibles.
    static var downloadsPending: String { String(localized: "Les téléchargements arrivent sous 48 h après la connexion App Store Connect.") }

    func caption(_ o: Overview, today: Today?) -> String? {
        switch self {
        case .today: today.map { t in
            let base = String(localized: "\(t.transactions) ventes · \(t.newSubscribers) nouveaux abonnés")
            guard let i = t.installs, i > 0 else { return base }
            return base + " · " + String(localized: "\(i) téléchargements")
        }
        case .mrr: "ARR \((o.mrrMicros * 12).money(o.currency, compact: true))"
        case .revenue: String(localized: "\(o.projects.count) business")
        case .subscriptions: String(localized: "\(o.activeTrials) essais en plus")
        case .paying: String(localized: "\(o.projects.count) business")
        case .trials: conversion(o).map { String(localized: "Conversion \(Int(($0 * 100).rounded()))%") }
        case .downloads: o.downloads == nil ? HomeMetric.downloadsPending
            : o.downloadsLive ? String(localized: "En direct · \(today?.installs ?? 0) aujourd'hui")
            : o.periodStart != nil ? String(localized: "Depuis le 1er \(CalendarMonth.name)") : String(localized: "\(o.periodDays) derniers jours")
        case .newCustomers: o.periodStart != nil ? String(localized: "Depuis le 1er \(CalendarMonth.name)") : String(localized: "\(o.periodDays) derniers jours")
        }
    }

    private func conversion(_ o: Overview) -> Double? {
        let rates = o.projects.compactMap(\.trialConversionRate)
        return rates.isEmpty ? nil : rates.reduce(0, +) / Double(rates.count)
    }

    func delta(_ o: Overview) -> Double? {
        switch self {
        case .mrr:
            // Évolution du MRR lui-même sur 30 jours, pas celle des ventes.
            o.mrrSeries(days: 30).flatMap { s in (s.first ?? 0) > 0 ? ((s.last ?? 0) - s[0]) / s[0] : nil }
        case .revenue: halfOverHalf(dailySeries(o.mergedRevenueByDay, days: 30))
        default: nil
        }
    }

    func decoration(_ o: Overview, today: Today?) -> MetricDecoration {
        let daily = dailySeries(o.mergedRevenueByDay, days: 30).map(\.value)
        let perProject = o.projects.map(value).sorted()
        switch self {
        case .today:
            let h = (today?.hourly ?? []).map(Double.init)
            return .sparkline(h.count > 1 ? h : [0, 0])
        case .mrr:
            return .sparkline(o.mrrSeries(days: 30) ?? daily)
        case .revenue: return .bars(Array(daily.suffix(16)))
        case .subscriptions:
            let paying = Double(o.payingCustomers ?? o.activeSubscriptions)
            return .gauge(paying > 0 ? Double(o.activeSubscriptions) / paying : 0)
        case .trials: return .arc(conversion(o) ?? 0)
        case .downloads:
            let d = Double(o.downloads ?? 0)
            return .gauge(d > 0 ? Double(o.appNewPaying) / d : 0)
        case .paying, .newCustomers:
            return .bars(perProject.count > 1 ? Array(perProject.suffix(16)) : [perProject.first ?? 0])
        }
    }
}

extension Overview {
    /// Au moins une app mobile dans la vue : ses téléchargements sont attendus même s'ils ne sont pas encore arrivés.
    /// Un SaaS web seul n'a pas de carte Téléchargements (il n'a que des clients payants).
    var expectsDownloads: Bool { projects.contains { $0.isApp } }
    /// Nouveaux payants des apps seulement : à comparer aux téléchargements (un client Stripe d'un SaaS n'a rien
    /// téléchargé, et un utilisateur vu pour la première fois n'a pas forcément payé).
    var appNewPaying: Int { projects.filter(\.isApp).reduce(0) { $0 + ($1.newPayingCustomers ?? 0) } }
    /// Revenu net des apps seulement (pour le revenu par téléchargement).
    var appRevenueMicros: Int { projects.filter(\.isApp).reduce(0) { $0 + $1.shownRevenueMicros } }
}

extension Overview {
    /// Revenu par jour, tous business du périmètre cumulés.
    var mergedRevenueByDay: [String: Int] {
        projects.reduce(into: [:]) { acc, p in p.revenueByDay.forEach { acc[$0, default: 0] += $1 } }
    }
}

// MARK: - Carte d'Accueil

struct HomeMetricCard: View {
    let metric: HomeMetric
    let o: Overview
    let today: Today?
    var index = 0

    var body: some View {
        MetricCard(
            title: metric.title(o),
            value: metric.display(o, today: today),
            delta: metric.delta(o),
            caption: metric.caption(o, today: today),
            theme: metric.theme,
            decoration: metric.decoration(o, today: today),
            index: index
        )
    }
}

// MARK: - Détail

/// Période du graphique en grand.
enum ChartRange: String, CaseIterable, Identifiable {
    case week, month, quarter, year
    var id: String { rawValue }
    var label: String {
        switch self {
        case .week: String(localized: "Semaine")
        case .month: String(localized: "Mois")
        case .quarter: String(localized: "3 mois")
        case .year: String(localized: "Année")
        }
    }
    var days: Int { switch self { case .week: 7; case .month: 30; case .quarter: 90; case .year: 365 } }
}

/// Historique long (365 j) chargé une fois pour les graphiques en grand ; l'Accueil reste sur sa période.
@MainActor
final class LongHistory: ObservableObject {
    static let shared = LongHistory()
    @Published private(set) var overview: Overview?
    @Published private(set) var feed: [FeedEvent] = []
    private var loadedAt = Date.distantPast

    /// Déconnexion : l'historique de l'ancien compte disparaît.
    func reset() { overview = nil; feed = []; loadedAt = .distantPast }

    func load(_ store: Store) async {
        guard Date().timeIntervalSince(loadedAt) > 300 else { return }
        loadedAt = .now
        async let o = try? store.client.overview(days: 365)
        async let f = try? store.client.feed(limit: 300, projectIds: store.scopeIds)
        let (no, nf) = await (o, f)
        if let no { overview = no }
        if let nf { feed = nf }
    }

    /// Revenu par jour des business affichés.
    func revenueByDay(_ ids: Set<String>) -> [String: Int]? {
        overview?.projects.filter { ids.contains($0.projectId) }
            .reduce(into: [:]) { acc, p in p.revenueByDay.forEach { acc[$0, default: 0] += $1 } }
    }
}

/// Graphique d'une carte en plein écran : la carte s'agrandit (transition zoom), menu de période
/// en verre en haut, graphique en grand, et le détail des jours à faire défiler en bas.
struct HomeMetricDetail: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var history = LongHistory.shared
    @ObservedObject private var evo = EvolutionStore.shared
    let metric: HomeMetric
    @State private var range: ChartRange = .month
    @State private var selected: Date?
    @State private var chartWidth: CGFloat = 1
    @Namespace private var ns

    var body: some View {
        let o = store.scoped
        let cur = o?.currency ?? "EUR"
        let pts = points(o)
        let idx = selected.flatMap { d in pts.indices.min { abs(pts[$0].date.timeIntervalSince(d)) < abs(pts[$1].date.timeIntervalSince(d)) } }
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                hero(o, pts: pts, idx: idx, cur: cur)
                if metric != .today { dayStrip(pts: pts, cur: cur).padding(.horizontal, -16) }
                if let o {
                    stats(o, pts: pts)
                    perBusiness(o)
                }
            }
            .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        // Barre du haut dessinée ici plutôt que la barre système : l'Accueil masque la sienne, et la faire
        // réapparaître pendant le zoom décalait toute la page vers le bas une fois l'animation finie.
        .safeAreaInset(edge: .top, spacing: 8) { topBar }
        .toolbar(.hidden, for: .navigationBar)
        // Petits carrés de toute la page : jusqu'au bord haut de l'écran (heure et menu compris), fondus vers le bas.
        .background(alignment: .top) {
            HeroDots()
                .frame(maxWidth: .infinity).frame(height: 400)
                .ignoresSafeArea(edges: .top)
        }
        .mmPage()
        .task { await history.load(store) }
        .task(id: store.viewIds) { await evo.load(Array(store.viewIds), client: store.client) }
        .sensoryFeedback(.selection, trigger: range)
        .sensoryFeedback(.selection, trigger: idx)
    }

    // MARK: Barre du haut

    @Environment(\.dismiss) private var dismiss

    private var topBar: some View {
        HStack(spacing: 18) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(MMColor.ink)
                    .frame(width: 44, height: 44)
                    .mmGlass(in: Circle(), interactive: true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Retour"))
            if metric != .today { rangePicker.frame(maxWidth: 310) }
            Spacer(minLength: 0)
            if store.allProjects.count > 1 { businessMenu }
        }
        .padding(.horizontal, 16)
    }

    /// Choix du business, comme sur les pages Planète et Transactions. Il change la sélection de l'Accueil :
    /// toute la page (courbe, jours, chiffres, détail par business) lit ce même périmètre.
    private var businessMenu: some View {
        let single = store.isAll ? nil : store.selectedProject
        return Menu {
            Picker(selection: Binding(get: { store.isAll ? String?.none : single?.projectId },
                                      set: { v in withAnimation(.snappy) { selected = nil; store.selectedIds = v.map { [$0] } ?? [] } })) {
                Text("Tous les projets").tag(String?.none)
                ForEach(store.allProjects) { p in Text(p.name).tag(String?.some(p.projectId)) }
            } label: { EmptyView() }
        } label: {
            HStack(spacing: 6) {
                if let p = single { ProjectIcon(project: p, size: 22) }
                else if !store.isAll { Text(verbatim: "\(store.viewProjects.count)").font(MMFont.system(13, .semibold)).monospacedDigit() }
                else { Text("Tous").font(MMFont.system(13, .medium)) }
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(MMColor.ink).padding(.horizontal, 12).frame(height: 44)
            .mmGlass(in: Capsule(), interactive: true)
        }
        .accessibilityLabel(Text("Business affiché"))
        .accessibilityValue(Text(single?.name ?? String(localized: "Tous les projets")))
    }

    // MARK: Période

    private var rangePicker: some View {
        HStack(spacing: 2) {
            ForEach(ChartRange.allCases) { r in
                Button { withAnimation(.snappy) { range = r; selected = nil } } label: {
                    Text(r.label).font(MMFont.system(13, .medium))
                        .foregroundStyle(range == r ? MMColor.inkInverse : MMColor.ink)
                        .lineLimit(1).fixedSize()
                        .padding(.horizontal, 10)
                        .frame(maxWidth: .infinity).frame(height: 38)
                        .background { if range == r { Capsule().fill(MMColor.ink).matchedGeometryEffect(id: "range", in: ns) } }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .mmGlass(in: Capsule(), interactive: true)
    }

    // MARK: En-tête et graphique néon (posé à même le fond, pleine largeur)

    private func hero(_ o: Overview?, pts: [MMPoint], idx: Int?, cur: String) -> some View {
        let point = idx.map { pts[$0] }
        let shownValue: String = {
            guard let point else { return headline(o, pts: pts) }
            return pointText(point.value, cur)
        }()
        let values = pts.map(\.value)
        return VStack(alignment: .leading, spacing: 4) {
            RecoveryTileHeader(symbol: metric.symbol, title: o.map { metric.title($0) } ?? "")
            Text(shownValue)
                .font(V2Font.system(size: 40, weight: .semibold)).foregroundStyle(MMColor.ink)
                .contentTransition(.numericText()).lineLimit(1).minimumScaleFactor(0.6)
                .padding(.top, 6)
            Text(point.map { $0.date.formatted(.dateTime.weekday(.wide).day().month(.wide)) } ?? subtitle(o, pts: pts))
                .font(MMFont.system(12)).foregroundStyle(MMColor.ink3).lineLimit(1)
            ZStack {
                NeonLine(values: values, money: metric.isMoney).equatable().id(range)
                NeonSelection(values: values, selected: idx, money: metric.isMoney)
            }
            .frame(height: 220)
            .padding(.top, 14)
            .padding(.horizontal, -16)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                // Ne met à jour l'état que si le point visé change : la page ne se réévalue pas à chaque image.
                guard pts.count > 1 else { return }
                let w = max(chartWidth, 1)
                let i = Int((g.location.x / w * CGFloat(pts.count - 1)).rounded())
                let d = pts[min(max(i, 0), pts.count - 1)].date
                if selected != d { selected = d }
            })
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { chartWidth = $0 }
            HStack {
                Text(pts.first.map { $0.date.formatted(metric == .today ? .dateTime.hour() : .dateTime.day().month(.abbreviated)) } ?? "")
                Spacer()
                metric == .today ? Text("Maintenant") : Text("Aujourd'hui")
            }
            .font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
        }
    }

    // MARK: Chiffres propres à chaque donnée

    private func stats(_ o: Overview, pts: [MMPoint]) -> some View {
        let items = detailStats(o, pts: pts)
        // Une ligne pleine largeur par donnée, avec son évolution sur la période choisie.
        return VStack(spacing: RecoveryTileTheme.gridSpacing) {
            ForEach(Array(items.enumerated()), id: \.element.title) { i, item in
                EvolutionRow(value: item.value, spark: item.spark) {
                    RecoveryTileHeader(symbol: item.symbol, title: item.title)
                }
                .environment(\.recoveryDotSeed, 60 + i)
            }
        }
    }

    private struct StatItem {
        let title: String, value: String, symbol: String
        var spark: EvolutionSpark? = nil
        init(_ title: String, _ value: String, _ symbol: String, _ spark: EvolutionSpark? = nil) {
            self.title = title; self.value = value; self.symbol = symbol; self.spark = spark
        }
    }

    /// Cumul d'une série jour par jour.
    private func running(_ v: [Double]) -> [Double] { var r = 0.0; return v.map { r += $0; return r } }

    private func detailStats(_ o: Overview, pts: [MMPoint]) -> [StatItem] {
        let cur = o.currency, days = range.days
        let ids = o.projects.map(\.projectId), appIds = o.projects.filter(\.isApp).map(\.projectId)
        let daily = revenueDaily(o)
        let sum = daily.reduce(0, +)
        let active = daily.filter { $0 > 0 }
        let best = daily.max()
        let paying = o.payingCustomers ?? o.activeSubscriptions
        let rates = o.projects.compactMap(\.trialConversionRate)
        let churns = o.projects.compactMap(\.churnRate)
        let pct = { (v: Double) in "\(Int((v * 100).rounded()))%" }
        // Courbes du serveur sur la période ; rien n'est dessiné tant qu'elles ne sont pas arrivées.
        let line = { (n: String) -> EvolutionSpark? in evo.sum(n, ids, days: days).map { .line($0) } }
        let bars = { (n: String) -> EvolutionSpark? in evo.sum(n, ids, days: days).map { .bars($0) } }
        let total = { (n: String) -> String in evo.sum(n, ids, days: days).map { Int($0.reduce(0, +)).formatted() } ?? "—" }
        let mrr = mrrSeries(o, days: days)
        switch metric {
        case .today:
            guard let t = store.today else { return [] }
            let start = Date(timeIntervalSince1970: t.dayStart / 1000)
            let hours = max(1, min(24, Int(Date().timeIntervalSince(start) / 3600) + 1))
            let events = store.feed.filter { store.viewIds.contains($0.projectId) && $0.date >= start && $0.isSandbox != true }
            let perHour = { (pick: (FeedEvent) -> Bool) -> EvolutionSpark in
                var v = [Double](repeating: 0, count: hours)
                for e in events where pick(e) { v[min(hours - 1, max(0, Int(e.date.timeIntervalSince(start) / 3600)))] += 1 }
                return .bars(v)
            }
            return [StatItem(String(localized: "Ventes"), t.sales.formatted(), "cart.fill", perHour { $0.isRevenue && $0.type != "RENEWAL" }),
                    StatItem(String(localized: "Renouvellements"), t.renewals.formatted(), "arrow.clockwise", perHour { $0.type == "RENEWAL" }),
                    StatItem(String(localized: "Nouveaux abonnés"), t.newSubscribers.formatted(), "person.badge.plus", perHour { $0.isRevenue && ["INITIAL_PURCHASE", "TRIAL_CONVERTED"].contains($0.type) }),
                    StatItem(String(localized: "Essais démarrés"), t.trials.formatted(), "hourglass", perHour { $0.type == "TRIAL_STARTED" }),
                    StatItem(String(localized: "Remboursements"), t.refundsMicros.money(t.currency), "arrow.uturn.backward", perHour { $0.type == "REFUND" }),
                    StatItem(String(localized: "Transactions"), t.transactions.formatted(), "list.bullet", perHour { $0.isRevenue })]
        case .mrr, .subscriptions:
            var out = [StatItem(String(localized: "Abonnés actifs"), o.activeSubscriptions.formatted(), "person.2.fill", line("active_subscriptions")),
                       StatItem("ARR", (o.mrrMicros * 12).money(cur, compact: true), "calendar", mrr.map { .line($0.map { $0 * 12 }, money: true) }),
                       StatItem(String(localized: "Revenu par abonné"), o.revenuePerSubscriberMicros?.money(cur) ?? "—", "person.crop.circle.badge.checkmark",
                                revenuePerSubscriber(mrr, ids, days).map { .line($0, money: true) }),
                       StatItem(String(localized: "Essais en cours"), o.activeTrials.formatted(), "hourglass", line("active_trials")),
                       StatItem(String(localized: "Renouvellements"), total("renewals"), "arrow.clockwise", bars("renewals")),
                       StatItem(String(localized: "Annulations"), total("cancellations"), "xmark.circle", bars("cancellations"))]
            if !churns.isEmpty {
                out.append(StatItem(String(localized: "Désabonnement"), pct(churns.reduce(0, +) / Double(churns.count)), "arrow.uturn.down",
                                    evo.rollingRatio("churned", "active_at_start", ids, days: days, averageBase: true).map { .line($0) }))
            }
            if !rates.isEmpty {
                out.append(StatItem(String(localized: "Conversion essais"), pct(rates.reduce(0, +) / Double(rates.count)), "checkmark.seal.fill",
                                    evo.rollingRatio("trials_converted", "trials_started", ids, days: days).map { .line($0) }))
            }
            return out
        case .revenue:
            let cum = running(daily)
            return [StatItem(String(localized: "Total"), Int(sum * 1e6).money(cur), "eurosign.circle.fill", .line(cum, money: true)),
                    StatItem(String(localized: "Moyenne / jour"), Int(sum / Double(max(daily.count, 1)) * 1e6).money(cur), "divide",
                             .line(cum.enumerated().map { $1 / Double($0 + 1) }, money: true)),
                    StatItem(String(localized: "Meilleur jour"), best.map { Int($0 * 1e6).money(cur) } ?? "—", "trophy.fill", .bars(daily, money: true)),
                    StatItem(String(localized: "Jours avec vente"), "\(active.count)/\(daily.count)", "calendar", .bars(daily.map { $0 > 0 ? 1 : 0 })),
                    StatItem(String(localized: "Ventes"), total("sales"), "cart.fill", bars("sales")),
                    StatItem(String(localized: "Remboursements"), total("refunds"), "arrow.uturn.backward", bars("refunds"))]
        case .paying, .newCustomers:
            return [StatItem(String(localized: "Utilisateurs payants"), paying.formatted(), "creditcard.fill", line("paying")),
                    StatItem(String(localized: "Abonnés actifs"), o.activeSubscriptions.formatted(), "person.2.fill", line("active_subscriptions")),
                    StatItem(String(localized: "Achats uniques"), max(paying - o.activeSubscriptions, 0).formatted(), "bag.fill", line("one_time")),
                    StatItem(String(localized: "Nouveaux clients"), o.newCustomers.formatted(), "sparkles", bars("new_paying")),
                    StatItem(String(localized: "Problèmes de paiement"), o.projects.reduce(0) { $0 + $1.billingIssues }.formatted(), "exclamationmark.triangle.fill", bars("billing_issues")),
                    StatItem(String(localized: "Revenu par client"), Int(sum * 1e6 / Double(max(paying, 1))).money(cur), "person.crop.circle", .bars(daily, money: true))]
        case .trials:
            var out = [StatItem(String(localized: "Essais en cours"), o.activeTrials.formatted(), "hourglass", line("active_trials")),
                       StatItem(String(localized: "Essais démarrés"), total("trials_started"), "play.circle", bars("trials_started")),
                       StatItem(String(localized: "Essais convertis"), total("trials_converted"), "checkmark.circle", bars("trials_converted"))]
            if !rates.isEmpty {
                out.append(StatItem(String(localized: "Conversion"), pct(rates.reduce(0, +) / Double(rates.count)), "checkmark.seal.fill",
                                    evo.rollingRatio("trials_converted", "trials_started", ids, days: days).map { .line($0) }))
            }
            return out
        case .downloads:
            let d = o.downloads ?? 0
            let downloads = pts.map(\.value)
            let newPaying = evo.sum("new_paying", appIds, days: days)
            let appDaily = dailySeries(o.projects.filter(\.isApp).reduce(into: [:]) { acc, p in p.revenueByDay.forEach { acc[$0, default: 0] += $1 } }, days: days).map(\.value)
            // Rapports cumulés depuis le début de la période : un jour sans téléchargement ne casse pas la courbe.
            let cumD = running(downloads)
            let over = { (v: [Double]) -> [Double] in zip(running(v), cumD).map { $1 > 0 ? $0 / $1 : 0 } }
            return [StatItem(String(localized: "Téléchargements"), o.downloads.map { $0.formatted() } ?? "—", "arrow.down.app.fill", .bars(downloads)),
                    StatItem(String(localized: "Nouveaux payants"), o.appNewPaying.formatted(), "sparkles", newPaying.map { .bars($0) }),
                    StatItem(String(localized: "Téléchargement → payant"), d > 0 ? pct(Double(o.appNewPaying) / Double(d)) : "—", "arrow.right.circle", newPaying.map { .line(over($0)) }),
                    StatItem(String(localized: "Revenu par téléchargement"), d > 0 ? (o.appRevenueMicros / d).money(cur) : "—", "eurosign", .line(over(appDaily), money: true))]
        }
    }

    // MARK: Détail par business

    @ViewBuilder
    private func perBusiness(_ o: Overview) -> some View {
        // Téléchargements : uniquement les apps (un SaaS web n'en a pas, il n'apparaît pas avec « — »).
        let rows: [(ProjectSummary, Double)] = o.projects.filter { metric != .downloads || $0.isApp }
            .map { ($0, metric.value($0)) }.sorted { $0.1 > $1.1 }
        if !rows.isEmpty && metric != .today && AppPrefs.perBusiness {
            VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
                MMLabel(text: String(localized: "Par business"), trailing: "\(rows.count)").padding(.horizontal, 4).padding(.top, 6)
                ForEach(Array(rows.enumerated()), id: \.element.0.id) { i, row in
                    NavigationLink(value: row.0) {
                        EvolutionRow(value: metric.format(row.1, o), spark: businessSpark(row.0)) {
                            HStack(spacing: 8) {
                                ProjectIcon(project: row.0, size: 22)
                                Text(row.0.name).font(V2Font.system(size: 15)).foregroundStyle(RecoveryTileTheme.title).lineLimit(1)
                            }
                        }
                        .environment(\.recoveryDotSeed, 80 + i)
                    }
                    .buttonStyle(MMPressStyle(scale: 0.98))
                }
            }
        }
    }

    /// Évolution du chiffre de la page pour un seul business.
    private func businessSpark(_ p: ProjectSummary) -> EvolutionSpark? {
        let days = range.days
        let one = { (n: String) in evo.sum(n, [p.projectId], days: days) }
        switch metric {
        case .mrr:
            guard var v = one("mrr") else { return nil }
            v[v.count - 1] = Double(p.mrrMicros)
            return .line(v, money: true)
        case .subscriptions: return one("active_subscriptions").map { .line($0) }
        case .paying: return one("paying").map { .line($0) }
        case .newCustomers: return one("new_paying").map { .bars($0) }
        case .trials: return one("active_trials").map { .line($0) }
        case .downloads: return .bars(dailySeries((p.downloadsByDay ?? [:]).mapValues { $0 * 1_000_000 }, days: days).map(\.value))
        case .revenue, .today:
            let byDay = history.revenueByDay([p.projectId]) ?? p.revenueByDay
            return .bars(dailySeries(byDay, days: days).map(\.value), money: true)
        }
    }

    // MARK: Données

    private func points(_ o: Overview?) -> [MMPoint] {
        if metric == .today {
            guard let t = store.today, t.hourly.count > 1 else { return [] }
            let start = Date(timeIntervalSince1970: t.dayStart / 1000)
            return t.hourly.enumerated().map { MMPoint(date: start.addingTimeInterval(Double($0.offset) * 3600), value: Double($0.element) / 1e6) }
        }
        if metric == .downloads {
            // Nombre de téléchargements par jour (pas un montant).
            return dailySeries((o?.mergedDownloadsByDay ?? [:]).mapValues { $0 * 1_000_000 }, days: range.days)
        }
        // La courbe montre le chiffre de la page lui-même, jamais les ventes à sa place.
        if let o, let values = metricSeries(o) {
            return zip(DayKeys.last(range.days), values).map { MMPoint(date: $0.1, value: $1) }
        }
        return []
    }

    /// Valeur de la page pour chaque jour (argent en unités, le reste en nombre) ; nil tant qu'elle n'est pas chargée.
    private func metricSeries(_ o: Overview) -> [Double]? {
        let days = range.days, ids = o.projects.map(\.projectId)
        switch metric {
        case .mrr: return mrrSeries(o, days: days)
        case .subscriptions: return evo.sum("active_subscriptions", ids, days: days)
        case .trials: return evo.sum("active_trials", ids, days: days)
        case .paying, .newCustomers: return evo.sum("new_paying", ids, days: days)
        default: return revenueDaily(o)
        }
    }

    /// MRR de chaque jour ; le dernier point est le MRR en direct.
    private func mrrSeries(_ o: Overview, days: Int) -> [Double]? {
        guard var v = evo.sum("mrr", o.projects.map(\.projectId), days: days)?.map({ $0 / 1e6 }), !v.isEmpty else { return nil }
        v[v.count - 1] = Double(o.mrrMicros) / 1e6
        return v
    }

    private func revenuePerSubscriber(_ mrr: [Double]?, _ ids: [String], _ days: Int) -> [Double]? {
        guard let mrr, let subs = evo.sum("monthly_subscriptions", ids, days: days) else { return nil }
        return zip(mrr, subs).map { $1 > 0 ? $0 / $1 : 0 }
    }

    private func revenueDaily(_ o: Overview) -> [Double] {
        dailySeries(history.revenueByDay(store.viewIds) ?? o.mergedRevenueByDay, days: range.days).map(\.value)
    }

    /// Niveau (MRR, abonnés, essais) : chaque jour montre le total et ce qui a changé. Sinon : la quantité du jour.
    private var isLevel: Bool { [.mrr, .subscriptions, .trials].contains(metric) }

    private func pointText(_ v: Double, _ cur: String, compact: Bool = false) -> String {
        metric.isMoney ? Int((v * 1e6).rounded()).money(cur, compact: compact) : Int(v.rounded()).formatted()
    }

    private func headline(_ o: Overview?, pts: [MMPoint]) -> String {
        guard let o else { return "" }
        switch metric {
        case .today, .mrr, .subscriptions, .paying, .trials: return metric.format(metric.total(o, today: store.today), o)
        case .downloads where o.downloads == nil: return "—"
        case .downloads: return Int(pts.reduce(0) { $0 + $1.value }.rounded()).formatted()
        default: return Int(pts.reduce(0) { $0 + $1.value } * 1e6).money(o.currency)
        }
    }

    private func subtitle(_ o: Overview?, pts: [MMPoint]) -> String {
        guard let o else { return "" }
        switch metric {
        case .today: return String(localized: "Cumul depuis minuit")
        case .mrr: return String(localized: "\(o.activeSubscriptions) abonnés actifs · ARR \((o.mrrMicros * 12).money(o.currency, compact: true))")
        case .paying:
            return String(localized: "\(Int(pts.reduce(0) { $0 + $1.value })) nouveaux sur \(range.days) jours")
        case .subscriptions, .trials:
            let d = Int((pts.last?.value ?? 0) - (pts.first?.value ?? 0))
            return String(localized: "\(d >= 0 ? "+" : "")\(d) sur \(range.days) jours")
        default:
            let mid = pts.count / 2
            let a = pts[..<mid].reduce(0) { $0 + $1.value }, b = pts[mid...].reduce(0) { $0 + $1.value }
            guard a > 0 else { return String(localized: "Sur \(range.days) jours") }
            let d = Int(((b - a) / a * 100).rounded())
            let sign = d >= 0 ? "+" : ""
            return String(localized: "\(sign)\(d) % sur la seconde moitié · \(range.days) jours")
        }
    }

    // MARK: Détail des jours

    /// Cartes des jours, du plus ancien (à gauche) au plus récent (à droite), bord à bord.
    /// Les cartes des bords pivotent légèrement vers l'intérieur ; on arrive calé sur aujourd'hui.
    private func dayStrip(pts: [MMPoint], cur: String) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                LazyHStack(spacing: 10) {
                    ForEach(Array(pts.enumerated()), id: \.element.date) { i, p in
                        let on = selected.map { Calendar.current.isDate($0, inSameDayAs: p.date) } ?? false
                        Button { withAnimation(.snappy) { selected = on ? nil : p.date } } label: {
                            DayCard(date: p.date, value: pointText(p.value, cur, compact: true),
                                    change: isLevel && i > 0 ? change(p.value - pts[i - 1].value, cur) : nil, selected: on)
                        }
                        .buttonStyle(MMPressStyle(scale: 0.95))
                        .scrollTransition(.interactive, axis: .horizontal) { content, phase in
                            content
                                .rotation3DEffect(.degrees(phase.value * -24), axis: (x: 0, y: 1, z: 0), perspective: 0.6)
                                .scaleEffect(1 - abs(phase.value) * 0.06)
                                .opacity(1 - abs(phase.value) * 0.35)
                        }
                        .id(p.date)
                    }
                }
                .padding(.horizontal, 16)
                .frame(maxHeight: .infinity)
            }
            .scrollIndicators(.hidden)
            .scrollClipDisabled()
            .mmRail()
            .defaultScrollAnchor(.trailing)
            .frame(height: DayCard.size.height + 24)
            .onAppear { if let last = pts.last { proxy.scrollTo(last.date, anchor: .trailing) } }
            .onChange(of: pts.last?.date) { _, d in if let d { proxy.scrollTo(d, anchor: .trailing) } }
            .onChange(of: selected) { _, d in
                guard let d, let p = pts.min(by: { abs($0.date.timeIntervalSince(d)) < abs($1.date.timeIntervalSince(d)) }) else { return }
                withAnimation(.snappy) { proxy.scrollTo(p.date, anchor: .center) }
            }
        }
    }

    private func change(_ d: Double, _ cur: String) -> (text: String, up: Bool)? {
        let shown = metric.isMoney ? (d * 100).rounded() / 100 : d.rounded()
        guard shown != 0 else { return nil }
        return ((shown > 0 ? "+" : "−") + pointText(abs(shown), cur, compact: true), shown > 0)
    }
}

// MARK: - Graphique néon

/// Géométrie partagée entre la courbe et la sélection.
private enum NeonGeometry {
    static func points(_ values: [Double], in size: CGSize) -> [CGPoint] {
        let v = values.count > 1 ? values : [values.first ?? 0, values.first ?? 0]
        let lo = v.min() ?? 0, hi = v.max() ?? 1, span = hi - lo
        return v.enumerated().map { i, x in
            CGPoint(x: size.width * CGFloat(i) / CGFloat(v.count - 1),
                    y: span > 0 ? size.height * (1 - CGFloat((x - lo) / span)) * 0.86 + size.height * 0.07 : size.height * 0.5)
        }
    }
    static func curve(_ p: [CGPoint]) -> Path {
        var path = Path()
        guard let first = p.first else { return path }
        path.move(to: first)
        for i in 1..<p.count {
            let a = p[i - 1], b = p[i], mx = (a.x + b.x) / 2
            path.addCurve(to: b, control1: CGPoint(x: mx, y: a.y), control2: CGPoint(x: mx, y: b.y))
        }
        return path
    }
    static func colors(money: Bool) -> (bright: Color, deep: Color) {
        money ? (Color(red: 0.25, green: 0.92, blue: 0.52), Color(red: 0.06, green: 0.62, blue: 0.32))
              : (RecoveryTileTheme.violetBright, RecoveryTileTheme.violetDeep)
    }
}

/// Courbe néon : tracé progressif (trim 0→1) une seule fois, puis image figée.
/// `Equatable` + `drawingGroup` : la sélection et le reste de la page ne la redessinent pas.
private struct NeonLine: View, Equatable {
    let values: [Double]
    let money: Bool
    @State private var shown: CGFloat = 0
    /// Intensité du néon : allumé pendant le tracé, puis s'éteint pour laisser un trait net.
    @State private var glow: Double = 1
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static func == (a: Self, b: Self) -> Bool { a.values == b.values && a.money == b.money }

    var body: some View {
        let (bright, deep) = NeonGeometry.colors(money: money)
        let light = scheme == .light
        GeometryReader { g in
            let pts = NeonGeometry.points(values, in: g.size)
            let line = NeonGeometry.curve(pts)
            ZStack {
                var area = line
                let _ = {
                    if let f = pts.first, let l = pts.last {
                        area.addLine(to: CGPoint(x: l.x, y: g.size.height)); area.addLine(to: CGPoint(x: f.x, y: g.size.height)); area.closeSubpath()
                    }
                }()
                area.fill(LinearGradient(colors: [bright.opacity(light ? 0.16 : 0.24), .clear], startPoint: .top, endPoint: .bottom))
                    .opacity(Double(shown))
                // Forme animable : `trim` est interpolé image par image (un Path calculé dans body ne l'est pas,
                // le tracé sautait directement à la fin).
                let trimmed = NeonCurve(values: values).trim(from: 0, to: shown)
                // Halo large, halo moyen, trait coloré, cœur brillant.
                trimmed.stroke(bright.opacity(light ? 0.35 : 0.55), style: StrokeStyle(lineWidth: 12, lineCap: .round, lineJoin: .round)).blur(radius: 12).opacity(glow)
                trimmed.stroke(bright.opacity(light ? 0.5 : 0.75), style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round)).blur(radius: 4).opacity(glow)
                trimmed.stroke(LinearGradient(colors: [deep.opacity(0.5), deep, bright], startPoint: .leading, endPoint: .trailing),
                               style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                trimmed.stroke(light ? bright.opacity(0.9) : Color.white.opacity(0.85), style: StrokeStyle(lineWidth: 1.1, lineCap: .round, lineJoin: .round)).opacity(glow)
                if let last = pts.last, shown >= 1 {
                    Circle().fill(bright).frame(width: 14, height: 14).blur(radius: 5).opacity(glow).position(last)
                    Circle().fill(light ? deep : .white).frame(width: 7, height: 7).position(last)
                }
            }
            .padding(30).drawingGroup().padding(-30)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear {
            guard shown == 0 else { return }
            if reduceMotion { shown = 1; glow = 0; return }
            withAnimation(.easeOut(duration: 1.1).delay(0.3)) { shown = 1 } completion: {
                withAnimation(.easeInOut(duration: 0.6)) { glow = 0 }
            }
        }
    }
}

/// Courbe néon en `Shape` pour que le tracé progressif s'anime vraiment.
private struct NeonCurve: Shape {
    let values: [Double]
    func path(in rect: CGRect) -> Path { NeonGeometry.curve(NeonGeometry.points(values, in: rect.size)) }
}

/// Seule couche redessinée pendant la sélection : trait pointillé + point.
private struct NeonSelection: View {
    let values: [Double]
    let selected: Int?
    let money: Bool

    var body: some View {
        if let i = selected {
            GeometryReader { g in
                let pts = NeonGeometry.points(values, in: g.size)
                if pts.indices.contains(i) {
                    let bright = NeonGeometry.colors(money: money).bright
                    Path { $0.move(to: CGPoint(x: pts[i].x, y: 0)); $0.addLine(to: CGPoint(x: pts[i].x, y: g.size.height)) }
                        .stroke(MMColor.fg(0.35), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    Circle().fill(MMColor.ink).frame(width: 12, height: 12)
                        .shadow(color: bright, radius: 6)
                        .position(pts[i])
                }
            }
            .allowsHitTesting(false)
        }
    }
}

/// Petits carrés animés en haut à droite : phase calculée à 10 images/s, en pause hors écran.
private struct HeroDots: View {
    @State private var visible = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 0.1, paused: !visible || reduceMotion)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            RecoveryDotMatrix(anchor: .topTrailing, reach: 0.95, maxOpacity: 0.32, animated: false,
                              pulse: reduceMotion ? 0 : (sin(t * .pi / 1.6) + 1) / 2)
        }
        .mask(LinearGradient(colors: [.black, .clear], startPoint: .topTrailing, endPoint: .bottomLeading))
        .allowsHitTesting(false)
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .modifier(DotsVisibility(visible: $visible))
    }
}

private struct DotsVisibility: ViewModifier {
    @Binding var visible: Bool
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollVisibilityChange(threshold: 0.05) { visible = $0 }
        } else {
            content
        }
    }
}

// MARK: - Tuiles de l'Accueil (même grille que la page Effort de V2)

/// Ouvre la page entonnoir PostHog.
struct PosthogRoute: Hashable {}

struct HomeTiles: View {
    @ObservedObject private var ph = PosthogStore.shared
    @ObservedObject private var evo = EvolutionStore.shared
    let o: Overview
    let today: Today?

    private let columns = [GridItem(.flexible(), spacing: RecoveryTileTheme.gridSpacing), GridItem(.flexible())]
    /// Sur un écran large, toutes les cartes tiennent dans une seule grille à deux colonnes, sans trou.
    private let wideColumns = [GridItem(.flexible(), spacing: RecoveryTileTheme.gridSpacing), GridItem(.flexible())]
    @State private var isWide = false

    var body: some View {
        let metrics = HomeMetric.visible(o, today: today)
        let big = metrics.filter(\.isBigTile)
        let mini = metrics.filter { !$0.isBigTile }
        VStack(spacing: RecoveryTileTheme.gridSpacing) {
            if isWide {
                LazyVGrid(columns: wideColumns, spacing: RecoveryTileTheme.gridSpacing) {
                    ForEach(Array(metrics.enumerated()), id: \.element) { i, m in
                        NavigationLink(value: m) { HomeTile(metric: m, o: o, today: today, mrr: m == .mrr ? mrrSeries : nil).equatable().modifier(ZoomSource(id: m)) }
                            .buttonStyle(MMPressStyle(scale: 0.97))
                            .recoveryTileEntrance(i)
                    }
                }
            } else {
                VStack(spacing: RecoveryTileTheme.gridSpacing) {
                    ForEach(Array(big.enumerated()), id: \.element) { i, m in
                        NavigationLink(value: m) { HomeTile(metric: m, o: o, today: today, mrr: m == .mrr ? mrrSeries : nil).equatable().modifier(ZoomSource(id: m)) }
                            .buttonStyle(MMPressStyle(scale: 0.97))
                            .recoveryTileEntrance(i)
                            .homeTutorialTarget(i == 0 ? .firstTile : nil)
                    }
                }
                .homeTutorialTarget(.revenue)
                VStack(spacing: RecoveryTileTheme.gridSpacing) {
                    ForEach(Array(mini.enumerated()), id: \.element) { i, m in
                        NavigationLink(value: m) { HomeTile(metric: m, o: o, today: today, mrr: m == .mrr ? mrrSeries : nil).equatable().modifier(ZoomSource(id: m)) }
                            .buttonStyle(MMPressStyle(scale: 0.97))
                            .recoveryTileEntrance(big.count + i)
                    }
                }
                .id(HomeTutorialAnchor.more)
                .homeTutorialTarget(mini.isEmpty ? nil : .moreTiles)
            }
            // PostHog : conversion du paywall et installation → payant, juste sous les cartes principales.
            if let p = posthog {
                ForEach(Array(PosthogTiles.headline(p).enumerated()), id: \.element.title) { i, e in
                    NavigationLink(value: PosthogRoute()) { e.tile }
                        .buttonStyle(MMPressStyle(scale: 0.97))
                        .environment(\.recoveryDotSeed, 40 + i)
                }
            }
            if showMore {
                if let p = posthog {
                    ForEach(Array(PosthogTiles.extras(p).enumerated()), id: \.element.title) { i, e in
                        NavigationLink(value: PosthogRoute()) { e.tile }
                            .buttonStyle(MMPressStyle(scale: 0.97))
                            .environment(\.recoveryDotSeed, 50 + i)
                            .transition(.cascade(i))
                    }
                }

                ForEach(Array(extras.enumerated()), id: \.element.title) { i, e in
                    Group {
                        if let m = e.metric {
                            NavigationLink(value: m) { e.tile.modifier(ZoomSource(id: m)) }.buttonStyle(MMPressStyle(scale: 0.97))
                        } else {
                            e.tile
                        }
                    }
                    .environment(\.recoveryDotSeed, 20 + i)
                    .transition(.cascade(i + 2))
                }
            }
            Button {
                withAnimation(.spring(response: 0.42, dampingFraction: 0.9)) { showMore.toggle() }
            } label: {
                HStack(spacing: 6) {
                    showMore ? Text("Afficher moins") : Text("Afficher plus de données")
                    Image(systemName: "chevron.down").rotationEffect(.degrees(showMore ? 180 : 0))
                }
                .font(V2Font.system(size: 13, weight: .medium))
                .foregroundStyle(MMColor.ink.opacity(0.9))
                .padding(.horizontal, 14).frame(height: 32)
                .mmGlass(in: Capsule(), interactive: true)
            }
            .buttonStyle(MMPressStyle(scale: 0.96))
            .padding(.top, 4)
            .sensoryFeedback(.selection, trigger: showMore)
        }
        .onGeometryChange(for: Bool.self) { $0.size.width >= 600 } action: { isWide = $0 }
    }

    /// Vrai MRR jour par jour, dernier point en direct.
    private var mrrSeries: [Double]? {
        guard var v = evo.sum("mrr", o.projects.map(\.projectId), days: 30) else { return nil }
        v[v.count - 1] = Double(o.mrrMicros)
        return v
    }

    @State private var showMore = false

    private var posthog: PosthogSummary? { ph.combined(o.projects.map(\.projectId)) }

    /// Toutes les autres données disponibles, chacune dans sa carte.
    private var extras: [ExtraStat] {
        let paying = Double(max(o.payingCustomers ?? o.activeSubscriptions, 1))
        let shown = Set(HomeMetric.visible(o, today: today))
        var out: [ExtraStat] = HomeMetric.allCases.filter { !shown.contains($0) && $0 != .newCustomers && $0.isAvailable(o) }.map { m in
            ExtraStat(symbol: m.symbol, title: m.title(o), value: m.display(o, today: today), ratio: m.ratio(o), metric: m)
        }
        out.append(ExtraStat(symbol: "calendar", title: "ARR", value: (o.mrrMicros * 12).money(o.currency), ratio: 0.5))
        if let perSubscriber = o.revenuePerSubscriberMicros {
            out.append(ExtraStat(symbol: "person.crop.circle.badge.checkmark", title: String(localized: "Revenu par abonné"), value: perSubscriber.money(o.currency), ratio: 0.5))
        }
        let churns = o.projects.compactMap(\.churnRate)
        if !churns.isEmpty {
            let c = churns.reduce(0, +) / Double(churns.count)
            out.append(ExtraStat(symbol: "arrow.uturn.down", title: String(localized: "Désabonnement"), value: c.formatted(.percent.precision(.fractionLength(1))), ratio: c))
        }
        let conv = o.projects.compactMap(\.trialConversionRate)
        if !conv.isEmpty {
            let c = conv.reduce(0, +) / Double(conv.count)
            out.append(ExtraStat(symbol: "checkmark.seal.fill", title: String(localized: "Conversion des essais"), value: c.formatted(.percent.precision(.fractionLength(0))), ratio: c))
        }
        let issues = o.projects.reduce(0) { $0 + $1.billingIssues }
        out.append(ExtraStat(symbol: "exclamationmark.triangle.fill", title: String(localized: "Problèmes de paiement"), value: issues.formatted(), ratio: Double(issues) / paying))
        if let t = today {
            out.append(ExtraStat(symbol: "arrow.clockwise", title: String(localized: "Renouvellements aujourd'hui"), value: t.renewals.formatted(), ratio: 0.5))
            out.append(ExtraStat(symbol: "hourglass.bottomhalf.filled", title: String(localized: "Essais démarrés aujourd'hui"), value: t.trials.formatted(), ratio: 0.5))
            out.append(ExtraStat(symbol: "person.badge.plus", title: String(localized: "Nouveaux abonnés aujourd'hui"), value: t.newSubscribers.formatted(), ratio: 0.5))
            if t.refundsMicros > 0 {
                out.append(ExtraStat(symbol: "arrow.uturn.backward.circle", title: String(localized: "Remboursements aujourd'hui"), value: t.refundsMicros.money(t.currency), ratio: Double(t.refundsMicros) / Double(max(t.revenueMicros, 1))))
            }
        }
        return out
    }
}

/// Une donnée secondaire, dans la même carte que les autres.
struct ExtraStat {
    let symbol: String
    let title: String
    let value: String
    let ratio: Double
    var metric: HomeMetric? = nil

    var tile: some View {
        RecoveryWideTile(symbol: symbol, title: title, value: value, footerLead: "", footerStrong: "") {
            RecoverySliderTrack(fraction: min(max(ratio, 0.04), 1)).frame(height: 18)
        }
    }
}

extension HomeMetric {
    /// La donnée existe pour ce périmètre.
    func isAvailable(_ o: Overview) -> Bool {
        switch self {
        case .downloads: o.downloads != nil || o.expectsDownloads
        case .trials: o.hasTrials ?? (o.activeTrials > 0)
        case .today: false
        default: true
        }
    }
}

extension HomeMetric {
    /// Part affichée par le curseur des petites tuiles.
    func ratio(_ o: Overview) -> Double {
        let paying = Double(max(o.payingCustomers ?? o.activeSubscriptions, 1))
        let r: Double = switch self {
        case .paying: Double(o.activeSubscriptions) / paying
        case .trials: o.projects.compactMap(\.trialConversionRate).max() ?? Double(o.activeTrials) / (Double(o.activeTrials) + paying)
        case .downloads: o.downloads.map { $0 > 0 ? Double(o.appNewPaying) / Double($0) : 0 } ?? 0
        case .newCustomers: Double(o.newCustomers) / paying
        default: 0.5
        }
        return min(max(r, 0.04), 1)
    }

    var isBigTile: Bool { [.today, .mrr, .revenue, .subscriptions].contains(self) }

    var symbol: String {
        switch self {
        case .today: "bolt.fill"
        case .mrr: "arrow.triangle.2.circlepath"
        case .revenue: "eurosign.circle.fill"
        case .subscriptions: "person.2.fill"
        case .paying: "creditcard.fill"
        case .trials: "hourglass"
        case .downloads: "arrow.down.app.fill"
        case .newCustomers: "sparkles"
        }
    }

    /// Variation affichée sous la valeur des petites tuiles (« +12 % »).
    func deltaText(_ o: Overview) -> String? {
        switch self {
        case .trials:
            let rates = o.projects.compactMap(\.trialConversionRate)
            guard !rates.isEmpty else { return nil }
            let pct = Int((rates.reduce(0, +) / Double(rates.count) * 100).rounded())
            return String(localized: "+\(pct) % conv.")
        case .downloads:
            guard let d = o.downloads, d > 0 else { return nil }
            let pct = Int((Double(o.appNewPaying) / Double(d) * 100).rounded())
            return String(localized: "+\(pct) % clients")
        default:
            guard let d = halfOverHalf(dailySeries(o.mergedRevenueByDay, days: 30)), [.paying, .newCustomers].contains(self) else { return nil }
            return String(localized: "\(d >= 0 ? "+" : "")\(Int((d * 100).rounded())) %")
        }
    }
}

/// `Equatable` sans Store observé : une tuile ne se recalcule (séries, cumuls, formatage)
/// que si sa donnée change, pas à chaque publication du Store (flux en direct, focus…).
struct HomeTile: View, Equatable {
    let metric: HomeMetric
    let o: Overview
    let today: Today?
    /// MRR de chaque jour (30 jours) ; nil tant qu'il n'est pas chargé.
    var mrr: [Double]? = nil

    var body: some View {
        tile.environment(\.recoveryDotSeed, HomeMetric.allCases.firstIndex(of: metric) ?? 0)
    }

    @ViewBuilder
    private var tile: some View {
        let title = metric.title(o)
        let value = metric.display(o, today: today)
        switch metric {
        case .today:
            // Ventes par tranche de 3 h (le cumul horaire est différencié).
            let h = today?.hourly ?? []
            let perHour = h.enumerated().map { i, v in Double(v - (i > 0 ? h[i - 1] : 0)) }
            let buckets = stride(from: 0, to: perHour.count, by: 3).map { perHour[$0..<min($0 + 3, perHour.count)].reduce(0, +) }
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: value,
                             footerLead: String(localized: "Ventes"), footerStrong: String(localized: "\(today?.transactions ?? 0) aujourd'hui")) {
                RecoveryVioletLine(values: h.map(Double.init), money: true)
            }
        case .mrr:
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: o.mrrMicros.money(o.currency, compact: true),
                             footerLead: "ARR", footerStrong: (o.mrrMicros * 12).money(o.currency, compact: true), dotsAnchor: .bottomTrailing) {
                RecoveryVioletLine(values: mrr ?? [], money: true).id(mrr == nil)
            }
        case .revenue:
            let daily = dailySeries(o.mergedRevenueByDay, days: 14).map(\.value)
            let yesterday = daily.dropLast().last ?? 0
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: o.shownRevenueMicros.money(o.currency, compact: true),
                             footerLead: String(localized: "Hier"), footerStrong: Int(yesterday * 1e6).money(o.currency, compact: true), dotsAnchor: .topTrailing) {
                RecoveryVioletLine(values: daily, money: true)
            }
        case .subscriptions:
            let paying = max(o.payingCustomers ?? o.activeSubscriptions, 1)
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: o.activeSubscriptions.formatted(),
                             footerLead: String(localized: "Sur"), footerStrong: String(localized: "\(paying) clients payants"), dotsAnchor: .bottomTrailing) {
                RecoverySliderTrack(fraction: min(Double(o.activeSubscriptions) / Double(paying), 1)).frame(height: 18)
            }
        case .paying:
            // Pas d'historique du nombre de payants : la courbe montre les paiements des 30 derniers jours.
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: value, footerLead: "", footerStrong: "") {
                RecoveryVioletLine(values: dailySeries(o.mergedRevenueByDay, days: 30).map(\.value))
            }
        default:
            // Même taille que les grandes cartes.
            RecoveryWideTile(symbol: metric.symbol, title: title, period: metric.period(o), value: value, footerLead: "", footerStrong: "",
                             note: metric == .downloads && o.downloads == nil ? HomeMetric.downloadsPending : nil) {
                RecoverySliderTrack(fraction: metric.ratio(o)).frame(height: 18)
            }
        }
    }
}

private extension Array where Element == Double {
    var nonEmpty: [Double] { isEmpty ? [0] : self }
}


// MARK: - Animations

extension AnyTransition {
    /// Apparition en cascade des cartes supplémentaires : fondu, légère montée et mise à l'échelle,
    /// décalées de 35 ms ; la disparition est un simple fondu rapide, sans cascade.
    static func cascade(_ i: Int) -> AnyTransition {
        .asymmetric(
            insertion: .opacity.combined(with: .offset(y: 14)).combined(with: .scale(scale: 0.97, anchor: .top))
                .animation(.spring(response: 0.46, dampingFraction: 0.88).delay(Double(min(i, 10)) * 0.035)),
            removal: .opacity.animation(.easeOut(duration: 0.16))
        )
    }
}

// MARK: - Zoom carte → graphique plein écran

private struct HomeZoomKey: EnvironmentKey { static let defaultValue: Namespace.ID? = nil }
extension EnvironmentValues {
    var homeZoom: Namespace.ID? {
        get { self[HomeZoomKey.self] }
        set { self[HomeZoomKey.self] = newValue }
    }
}

/// La carte est la source du zoom : en la touchant, elle s'agrandit jusqu'au plein écran.
struct ZoomSource: ViewModifier {
    let id: HomeMetric
    @Environment(\.homeZoom) private var ns
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *), let ns { content.matchedTransitionSource(id: id, in: ns) } else { content }
    }
}

struct ZoomDestination: ViewModifier {
    let id: HomeMetric
    let ns: Namespace.ID
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) { content.navigationTransition(.zoom(sourceID: id, in: ns)) } else { content }
    }
}
