//
//  LiveScreens.swift
//  MoneyMaker — UI temps réel : carte « Aujourd'hui », flux des ventes,
//  réglages des notifications, de la Live Activity et des widgets.
//

import SwiftUI
import UserNotifications
import WidgetKit
import AVFoundation
import AudioToolbox
import StoreKit
import SafariServices

// MARK: - Carte « Revenu » (période au choix, 28 jours par défaut)

struct RevenueCard: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var live = LiveActivityManager.shared
    @State private var selected: Date?
    @State private var pulse = false

    private var periods: [(Int, String)] {
        [(0, String(localized: "AUJ.")), (7, String(localized: "7 J")), (28, store.calendarMonth ? String(localized: "MOIS") : String(localized: "28 J")), (90, String(localized: "90 J")), (365, String(localized: "1 AN"))]
    }

    var body: some View {
        let o = store.scoped
        let cur = o?.currency ?? store.today?.currency ?? "EUR"
        let isToday = store.period == 0
        let pts = isToday ? todayPoints(store.today) : dailySeries(o?.revenueByDay ?? [:], days: store.periodDays)
        let point = selected.flatMap { d in pts.min { abs($0.date.timeIntervalSince(d)) < abs($1.date.timeIntervalSince(d)) } }
        let total: Int? = isToday ? store.today?.shownMicros : o?.shownRevenueMicros
        MMCard(padding: 20, glow: MMColor.accent) {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    HStack(spacing: 7) {
                        Circle().fill(MMColor.accent).frame(width: 7, height: 7)
                            .opacity(pulse ? 1 : 0.35)
                            // Éclair à chaque vente en direct, sans toucher à la respiration continue.
                            .keyframeAnimator(initialValue: 1.0, trigger: store.liveTick) { v, k in v.scaleEffect(k) } keyframes: { _ in
                                SpringKeyframe(1.8, duration: 0.15, spring: .init(response: 0.3, dampingRatio: 0.5))
                                SpringKeyframe(1.0, duration: 0.45, spring: .init(response: 0.3, dampingRatio: 0.5))
                            }
                        Text(point == nil ? String(localized: "REVENU") : point!.date.formatted(isToday ? .dateTime.hour() : .dateTime.day().month(.abbreviated)).uppercased())
                            .font(MMFont.system(11, .medium)).tracking(2.2).foregroundStyle(MMColor.ink3)
                    }
                    Spacer()
                    Button {
                        Task { live.isRunning ? await live.stop() : await live.start() }
                    } label: {
                        Image(systemName: live.isRunning ? "dot.radiowaves.left.and.right" : "play.circle")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(live.isRunning ? .black : MMColor.ink)
                            .frame(width: 32, height: 32)
                            .background(live.isRunning ? AnyShapeStyle(MMColor.accent) : AnyShapeStyle(MMColor.fg(0.08)), in: Circle())
                    }
                    .buttonStyle(MMPressStyle(scale: 0.9))
                    .accessibilityLabel((live.isRunning ? "Arrêter le direct" : "Suivre en direct sur l'écran verrouillé") as LocalizedStringKey)
                }
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(point.map { Int($0.value * 1e6).money(cur) } ?? total.map { $0.money(cur) } ?? "—")
                        .font(MMFont.number(50, .light)).tracking(-1.6)
                        .lineLimit(1).minimumScaleFactor(0.5)
                        .contentTransition(.numericText(value: point?.value ?? Double(total ?? 0)))
                        .animation(.snappy(duration: 0.3), value: point?.value)
                    if point == nil && !isToday { MMDelta(value: halfOverHalf(pts)).transition(.opacity) }
                }
                Text(subtitle(isToday: isToday, o: o))
                    .font(MMFont.system(13)).foregroundStyle(MMColor.ink2)
                    .contentTransition(.numericText())
                MMGlowChart(points: pts, selection: $selected, showsAxis: !isToday)
                    .frame(height: 140)
                    .sensoryFeedback(.selection, trigger: point?.date)
                MMSegmented(options: periods, selection: Binding(get: { store.period }, set: { store.setPeriod($0) }))
                if isToday, let l = store.today?.last {
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .bold)).foregroundStyle(MMColor.accent)
                        Text("+\(l.amountMicros.money(l.currency)) · \(l.projectName)").lineLimit(1).mmNumeric()
                        Spacer()
                        Text(Date(timeIntervalSince1970: l.at / 1000), style: .relative).monospacedDigit()
                    }
                    .font(MMFont.system(12)).foregroundStyle(MMColor.ink2)
                    .transition(.opacity)
                }
            }
            .animation(.smooth(duration: 0.5), value: store.period)
        }
        .onAppear { withAnimation(.easeInOut(duration: 1.6).repeatForever()) { pulse = true } }
        .sensoryFeedback(.impact(weight: .medium), trigger: store.liveTick)
    }

    private func subtitle(isToday: Bool, o: Overview?) -> String {
        if isToday, let t = store.today {
            return String(localized: "\(t.sales) ventes · \(t.renewals) renouvellements · \(t.trials) essais")
        }
        guard let o else { return " " }
        var parts = [String(localized: "\(o.payingCustomers ?? o.activeSubscriptions) users payants"), String(localized: "\(o.newCustomers) nouveaux clients")]
        if let dl = o.downloads { parts.insert(String(localized: "\(dl.formatted()) téléchargements"), at: 0) }
        return parts.joined(separator: " · ")
    }

    private func todayPoints(_ t: Today?) -> [MMPoint] {
        guard let t else { return [] }
        let start = Date(timeIntervalSince1970: t.dayStart / 1000)
        let hour = max(2, min(24, Int(Date().timeIntervalSince(start) / 3600) + 1))
        return t.hourly.prefix(hour).enumerated().map { MMPoint(date: start.addingTimeInterval(Double($0.offset) * 3600), value: Double($0.element) / 1e6) }
    }
}

// MARK: - Invitation à activer les notifications

struct EnableAlertsCard: View {
    @ObservedObject private var push = PushManager.shared
    var body: some View {
        if push.status == .notDetermined {
            MMCard(padding: 18, radius: 24) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 14) {
                        Image(systemName: "bell.badge.fill").font(.system(size: 18)).foregroundStyle(MMColor.accent)
                            .frame(width: 42, height: 42).background(MMColor.accent.opacity(0.12), in: Circle())
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Sois prévenu à chaque vente").font(MMFont.system(15, .medium))
                            Text("Notification « cha-ching », revenus du jour sur l'écran verrouillé.").font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                        }
                        Spacer(minLength: 0)
                    }
                    Button("Activer") { NotificationPrompt.shared.show() }
                        .font(MMFont.system(14, .medium)).foregroundStyle(.black)
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                        .background(MMColor.accent, in: Capsule())
                        .buttonStyle(MMPressStyle())
                        .padding(.top, 12)
                }
            }
            .transition(.opacity.combined(with: .scale(scale: 0.96)))
        }
    }
}

// MARK: - Flux des ventes

struct LiveFeedSection: View {
    @EnvironmentObject var store: Store
    var limit = 6
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                MMLabel(text: String(localized: "Ventes en direct"))
                NavigationLink(value: Router.Destination.feed) {
                    Text("Tout voir").font(MMFont.system(12, .medium)).foregroundStyle(MMColor.ink2)
                }
            }
            .padding(.horizontal, 4).padding(.top, 8)
            if store.feed.isEmpty {
                MMCard { Text("Ta prochaine vente apparaîtra ici en direct.").font(MMFont.system(14)).foregroundStyle(MMColor.ink2) }
            } else {
                MMCard(padding: 0) {
                    VStack(spacing: 0) {
                        ForEach(Array(store.feed.prefix(limit).enumerated()), id: \.element.id) { i, e in
                            if i > 0 { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 56) }
                            FeedItemRow(e: e, project: store.project(for: e.projectId)).transition(.asymmetric(insertion: .move(edge: .top).combined(with: .opacity), removal: .opacity))
                        }
                    }
                    .animation(.spring(response: 0.45, dampingFraction: 0.85), value: store.feed.first?.id)
                }
            }
        }
    }
}

/// Ligne de vente façon RevenueCat : icône de l'app + drapeau, produit, heure · boutique,
/// montant (ou « Gratuit ») et badge du type de transaction.
struct FeedItemRow: View {
    let e: FeedEvent
    /// Résolu par le parent : la ligne n'observe pas tout le Store (sinon chaque publication
    /// du Store redessine les 100 lignes du flux).
    let project: ProjectSummary?
    /// Page Transactions : « il y a 2 h » et flèche vers la fiche.
    var detailed = false
    var body: some View {
        HStack(spacing: 12) {
            ZStack(alignment: .bottomTrailing) {
                Group {
                    if let project { ProjectIcon(project: project, size: 42) }
                    else { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(MMColor.fg(0.08)).frame(width: 42, height: 42) }
                }
                if let cc = e.country { FlagChip(country: cc, width: 18).offset(x: 1, y: 1) }
            }
            .frame(width: 46, height: 46)
            VStack(alignment: .leading, spacing: 3) {
                Text(e.productLabel ?? e.projectName ?? e.title).font(MMFont.system(15, .medium)).lineLimit(1).truncationMode(.head)
                Text([timeText, e.storeName, e.isSandbox == true ? String(localized: "Test (sandbox)") : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(MMFont.system(12)).foregroundStyle(MMColor.ink3).lineLimit(1)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 5) {
                HStack(spacing: 6) {
                    Text(e.amountText ?? (e.badge.free ? String(localized: "Gratuit") : ""))
                        .font(MMFont.number(15, .regular))
                        .foregroundStyle(e.isNegative ? MMColor.red : e.amountText == nil ? MMColor.ink3 : MMColor.ink)
                    if detailed { Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(MMColor.ink3) }
                }
                if detailed { BadgeImage(kind: e.badge, symbol: e.badgeSymbol) } else { TransactionBadge(kind: e.badge) }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    private var timeText: String {
        if detailed, Date().timeIntervalSince(e.date) < 86_400 {
            return min(e.date, Date()).formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated))
        }
        return clockText
    }

    private var clockText: String {
        Calendar.current.isDateInToday(e.date) || Date().timeIntervalSince(e.date) < 86_400 * 2
            ? e.date.mmFormatted(.dateTime.hour().minute())
            : e.date.mmFormatted(.dateTime.day().month(.abbreviated).hour().minute())
    }
}

extension Store {
    func project(for id: String) -> ProjectSummary? { overview?.projects.first { $0.projectId == id } }
}

extension FeedEvent {
    var storeName: String? { Self.storeLabel(store) }
}

struct FeedScreen: View {
    @EnvironmentObject var store: Store
    @State private var events: [FeedEvent] = []
    /// Groupes par jour précalculés (filtres + regroupement + totaux) : recalculés seulement
    /// quand le flux, un filtre ou la devise change, pas à chaque publication du Store.
    @State private var groups: [FeedDayGroup] = []
    /// Choix des filtres et texte de recherche, recalculés seulement quand le flux ou le business change.
    @State private var statusOptions: [(id: String, label: String)] = []
    @State private var countryOptions: [(id: String, label: String)] = []
    @State private var storeOptions: [(id: String, label: String)] = []
    @State private var searchTexts: [String: String] = [:]
    @State private var loaded = false
    @State private var picked: String?
    @State private var query = ""
    @State private var filter = FeedFilter()
    @FocusState private var searchFocused: Bool
    /// Recherche ouverte : la page se vide, la barre monte en haut et passe en verre, la barre d'onglets s'efface.
    @State private var searching = false
    @Binding var searchActive: Bool

    private var typed: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }
    private var allProjects: [ProjectSummary] { store.overview?.projects ?? [] }
    private var pickedProject: ProjectSummary? { picked.flatMap { id in allProjects.first { $0.projectId == id } } }

    var body: some View {
        let projects = Dictionary(allProjects.map { ($0.projectId, $0) }, uniquingKeysWith: { a, _ in a })
        let asCustomer = AppPrefs.openAsCustomer
        return ScrollView {
            // Chaque ligne est un élément paresseux : un jour chargé n'est plus construit d'un bloc pendant le défilement.
            LazyVStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 14) {
                    if !searching { header.transition(.opacity.combined(with: .move(edge: .top))) }
                    searchBar
                    if !searching || typed { chips.transition(.opacity) }
                }
                .padding(.top, 8)
                // Recherche ouverte sans rien de tapé : page vide.
                let shown = searching && !typed ? [] : groups
                if groups.isEmpty, loaded, !searching || typed { empty }
                ForEach(shown) { group in
                    HStack {
                        Text(group.title).font(MMFont.system(17, .semibold)).foregroundStyle(MMColor.ink)
                        Spacer()
                        Text(group.total).font(MMFont.number(17, .regular)).foregroundStyle(MMColor.ink2)
                    }
                    .padding(.horizontal, 6).padding(.top, 24).padding(.bottom, 10)
                    ForEach(group.lines) { line in
                        FeedLineView(line: line, project: projects[line.event.projectId], asCustomer: asCustomer).equatable()
                            .homeTutorialTarget(line.index == 0 && group.id == shown.first?.id ? .feedList : nil)
                    }
                }
            }
            // Une seule apparition pour la page : rejouée par jour, elle faisait clignoter la liste au défilement.
            .mmAppear(0)
            .padding(.horizontal, 16).padding(.bottom, 40)
        }
        .scrollIndicators(.hidden).igShrinksTabBar()
        .scrollDismissesKeyboard(.immediately)
        .islandRefreshable(.home) { await load(); return true }
        .onChange(of: searchFocused) { _, on in if on { setSearching(true) } }
        .onAppear { searchActive = searching }
        .onDisappear { searchActive = false }
        .navigationDestination(for: FeedEvent.self) { TransactionDetailView(e: $0) }
        .navigationDestination(for: CustomerRoute.self) { CustomerHistoryView(route: $0) }
        .navigationBarTitleDisplayMode(.inline)
        .mmPage()
        .task(id: picked) {
            if events.isEmpty { events = store.feed }
            index()
            regroup()
            await load()
        }
        .onChange(of: events) { _, _ in index(); regroup() }
        .onChange(of: query) { _, _ in regroup() }
        .onChange(of: filter) { _, _ in withAnimation(.snappy) { regroup() } }
        .onChange(of: store.overview?.currency) { _, _ in regroup() }
        .onReceive(NotificationCenter.default.publisher(for: .mmLiveEvent)) { _ in Task { await load() } }
        .onChange(of: store.viewIds) { _, _ in Task { await load() } }
    }

    // MARK: En-tête

    private var header: some View {
        HStack(spacing: 12) {
            Text("Transactions").font(MMFont.system(22, .bold)).tracking(-0.4)
                .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
            Spacer(minLength: 0)
            if allProjects.count > 1 { businessMenu }
        }
    }

    /// Même choix du business que sur la page Planète.
    private var businessMenu: some View {
        Menu {
            Picker(selection: Binding(get: { picked }, set: { v in withAnimation(.snappy) { picked = v } })) {
                Text("Tous les projets").tag(String?.none)
                ForEach(allProjects) { p in Text(p.name).tag(String?.some(p.projectId)) }
            } label: { EmptyView() }
        } label: {
            HStack(spacing: 6) {
                if let p = pickedProject { ProjectIcon(project: p, size: 22) }
                Text(pickedProject?.name ?? String(localized: "Tous")).font(MMFont.system(13, .medium)).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(MMColor.ink).padding(.horizontal, 12).frame(height: 44)
            .mmGlass(in: Capsule(), interactive: true)
        }
    }

    private var searchBar: some View {
        HStack(spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").font(.system(size: 15, weight: .medium)).foregroundStyle(MMColor.ink3)
                TextField("", text: $query, prompt: Text("Chercher un client, un produit, un pays").foregroundStyle(MMColor.ink3))
                    .font(MMFont.system(15)).focused($searchFocused).submitLabel(.search)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                if !query.isEmpty {
                    Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(MMColor.ink3) }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 13)
            // En fond : changer la vue du champ elle-même lui ferait perdre le clavier.
            .background {
                if searching { Capsule().fill(.clear).mmGlass(in: Capsule()) }
                else { Capsule().fill(MMColor.fg(0.09)) }
            }
            .contentShape(Capsule())
            .onTapGesture { searchFocused = true }
            if searching {
                Button { query = ""; searchFocused = false; setSearching(false) } label: {
                    Image(systemName: "xmark").font(.system(size: 16, weight: .semibold)).foregroundStyle(MMColor.ink)
                        .frame(width: 46, height: 46).mmGlass(in: Circle(), interactive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Annuler"))
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
        }
    }

    private func setSearching(_ on: Bool) {
        withAnimation(.smooth(duration: 0.32)) { searching = on; searchActive = on }
    }

    private var chips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip(String(localized: "Statut"), $filter.status, statusOptions)
                chip(String(localized: "Date"), $filter.date, FeedFilter.dates)
                chip(String(localized: "Pays"), $filter.country, countryOptions)
                chip(String(localized: "Boutique"), $filter.store, storeOptions)
                chip(String(localized: "Prix"), $filter.price, FeedFilter.prices)
            }
            .padding(.horizontal, 16)
        }
        .scrollIndicators(.hidden).scrollClipDisabled()
        .padding(.horizontal, -16)
    }

    private func unique(_ v: [String]) -> [String] { Set(v).sorted() }

    private func chip(_ title: String, _ selection: Binding<String?>, _ options: [(id: String, label: String)]) -> some View {
        let on = selection.wrappedValue != nil
        return Menu {
            Picker(selection: selection) {
                Text("Tous").tag(String?.none)
                ForEach(options, id: \.id) { o in Text(o.label).tag(String?.some(o.id)) }
            } label: { EmptyView() }
        } label: {
            HStack(spacing: 6) {
                Text(options.first { $0.id == selection.wrappedValue }?.label ?? selection.wrappedValue ?? title)
                    .font(MMFont.system(13, .medium)).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
            }
            .foregroundStyle(on ? MMColor.bg : MMColor.ink2)
            .padding(.horizontal, 14).frame(height: 36)
            .background { if on { Capsule().fill(MMColor.ink) } else { Capsule().fill(.clear).mmGlass(in: Capsule(), interactive: true) } }
            .contentShape(Capsule())
        }
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 22)).foregroundStyle(MMColor.ink3)
            Text("Aucune transaction").font(MMFont.system(15, .medium)).foregroundStyle(MMColor.ink2)
            if filter != FeedFilter() || !query.isEmpty {
                Button("Tout effacer") { query = ""; filter = FeedFilter() }
                    .font(MMFont.system(14, .medium)).foregroundStyle(MMColor.ink)
            }
        }
        .frame(maxWidth: .infinity).padding(.top, 60)
    }

    // MARK: Données

    private func index() {
        let pool = events.filter { picked == nil || $0.projectId == picked }
        statusOptions = unique(pool.map(\.badge.label)).map { ($0, $0) }
        countryOptions = unique(pool.compactMap(\.country)).map { ($0, flagEmoji($0) + " " + FeedFilter.countryName($0)) }
        storeOptions = unique(pool.compactMap(\.storeName)).map { ($0, $0) }
        searchTexts = Dictionary(events.map { ($0.id, FeedFilter.searchText($0)) }, uniquingKeysWith: { a, _ in a })
    }

    private func regroup() {
        let words = FeedFilter.fold(query).split(separator: " ")
        // Achats de test : masqués sauf si le réglage « Inclure les achats sandbox » est activé.
        let tests = PushManager.shared.prefs.sandbox
        let shown = events.filter { e in
            (tests || e.isSandbox != true) && (picked == nil || e.projectId == picked) && filter.matches(e)
                && (words.isEmpty || { let t = searchTexts[e.id] ?? FeedFilter.searchText(e); return words.allSatisfy { t.contains($0) } }())
        }
        groups = FeedDayGroup.build(shown, currency: store.overview?.currency)
    }

    private func load() async {
        let asked = picked
        let e = try? await store.client.feed(limit: 300, projectIds: asked.map { [$0] } ?? store.scopeIds, sandbox: PushManager.shared.prefs.sandbox)
        // Le business a changé pendant le chargement : sa propre demande est déjà partie.
        guard asked == picked, !Task.isCancelled else { return }
        if let e, e != events { withAnimation(.snappy) { events = e } }
        loaded = true
    }
}

/// Une ligne de la liste : redessinée seulement si sa vente ou son business change.
private struct FeedLineView: View, Equatable {
    let line: FeedLine
    let project: ProjectSummary?
    let asCustomer: Bool

    var body: some View {
        let e = line.event
        VStack(spacing: 0) {
            if line.index > 0 { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 74) }
            if asCustomer, let user = e.appUserId {
                NavigationLink(value: CustomerRoute(projectId: e.projectId, appUserId: user)) { row }.buttonStyle(.plain)
            } else {
                NavigationLink(value: e) { row }.buttonStyle(.plain)
            }
        }
        .background { FeedSlice(index: line.index, count: line.count) }
    }

    private var row: some View {
        FeedItemRow(e: line.event, project: project, detailed: true).contentShape(Rectangle())
    }
}

/// Tranche du fond noir en relief d'une journée : mises bout à bout, les lignes forment la carte.
/// Aplats et dégradés simples seulement ; les points viennent d'une image partagée.
private struct FeedSlice: View {
    let index: Int
    let count: Int
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let first = index == 0, last = index == count - 1
        let r = RecoveryTileTheme.cardRadius
        let shape = UnevenRoundedRectangle(topLeadingRadius: first ? r : 0, bottomLeadingRadius: last ? r : 0,
                                           bottomTrailingRadius: last ? r : 0, topTrailingRadius: first ? r : 0, style: .continuous)
        let light = scheme == .light
        // Dégradé continu d'une tranche à l'autre.
        let start = UnitPoint(x: 0, y: -Double(index)), end = UnitPoint(x: 1, y: Double(count - index))
        ZStack {
            LinearGradient(colors: [RecoveryTileTheme.cardTop, RecoveryTileTheme.cardBottom], startPoint: start, endPoint: end)
            if index < 3 {
                GeometryReader { g in
                    ZStack(alignment: .topLeading) {
                        if !light {
                            RadialGradient(colors: [.white.opacity(0.09), .clear], center: UnitPoint(x: 0, y: -Double(index)), startRadius: 0, endRadius: 140)
                                .frame(width: g.size.width, height: g.size.height)
                        }
                        if g.size.width > 1 {
                            Image(uiImage: RecoveryDotImage.image(width: g.size.width, height: 200, reach: 0.7))
                                .foregroundStyle(MMColor.ink)
                                .offset(y: -g.size.height * CGFloat(index))
                        }
                    }
                    .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
                }
            }
        }
        .clipShape(shape)
        .overlay {
            // Liseré de la carte entière, dont on ne garde que la tranche.
            SliceBorder(first: first, last: last).stroke(RecoveryTileTheme.bevelLight, lineWidth: 1)
        }
        .overlay {
            if index < 2, !light {
                SliceBorder(first: first, last: last).stroke(.white.opacity(0.6), lineWidth: 1.5)
                    .mask { RadialGradient(stops: [.init(color: .white, location: 0), .init(color: .white.opacity(0.37), location: 0.45), .init(color: .clear, location: 1)],
                                           center: UnitPoint(x: 0, y: -Double(index)), startRadius: 0, endRadius: 110) }
            }
        }
        .allowsHitTesting(false)
    }
}

/// Bords gauche et droit, plus l'arrondi du haut ou du bas pour la première et la dernière ligne.
private struct SliceBorder: Shape {
    let first: Bool, last: Bool
    func path(in rect: CGRect) -> Path {
        let b = rect.insetBy(dx: 0.5, dy: 0)
        let r = min(RecoveryTileTheme.cardRadius - 0.5, b.height / (first && last ? 2 : 1))
        let top = first ? b.minY + 0.5 : b.minY, bottom = last ? b.maxY - 0.5 : b.maxY
        var p = Path()
        p.move(to: CGPoint(x: b.minX, y: last ? bottom - r : bottom))
        if first {
            p.addArc(tangent1End: CGPoint(x: b.minX, y: top), tangent2End: CGPoint(x: b.midX, y: top), radius: r)
            p.addArc(tangent1End: CGPoint(x: b.maxX, y: top), tangent2End: CGPoint(x: b.maxX, y: bottom), radius: r)
        } else {
            p.addLine(to: CGPoint(x: b.minX, y: top))
            p.move(to: CGPoint(x: b.maxX, y: top))
        }
        if last {
            p.addArc(tangent1End: CGPoint(x: b.maxX, y: bottom), tangent2End: CGPoint(x: b.midX, y: bottom), radius: r)
            p.addArc(tangent1End: CGPoint(x: b.minX, y: bottom), tangent2End: CGPoint(x: b.minX, y: top), radius: r)
        } else {
            p.addLine(to: CGPoint(x: b.maxX, y: bottom))
        }
        return p
    }
}

/// Badge en relief dessiné une seule fois par type, puis affiché comme une image :
/// ses ombres et ses dégradés coûtaient cher sur chaque ligne, à chaque image du défilement.
private struct BadgeImage: View {
    let kind: FeedEvent.Badge
    let symbol: String?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.displayScale) private var scale
    private static let margin: CGFloat = 10
    @MainActor private static var cache: [String: UIImage] = [:]

    var body: some View {
        if let img = rendered {
            Image(uiImage: img).padding(-Self.margin).accessibilityLabel(Text(kind.label))
        } else {
            TransactionBadge(kind: kind, symbol: symbol)
        }
    }

    @MainActor private var rendered: UIImage? {
        let key = "\(kind.label)|\(symbol ?? "")|\(scheme)"
        if let hit = Self.cache[key] { return hit }
        let renderer = ImageRenderer(content: TransactionBadge(kind: kind, symbol: symbol).padding(Self.margin).environment(\.colorScheme, scheme))
        renderer.scale = scale
        let img = renderer.uiImage
        Self.cache[key] = img
        return img
    }
}

/// Filtres de la page Transactions.
struct FeedFilter: Equatable {
    var status: String?
    var date: String?
    var country: String?
    var store: String?
    var price: String?

    static var dates: [(id: String, label: String)] {
        [("today", String(localized: "Aujourd'hui")), ("yesterday", String(localized: "Hier")),
         ("7", String(localized: "7 derniers jours")), ("28", String(localized: "28 derniers jours"))]
    }
    static var prices: [(id: String, label: String)] { [("paid", String(localized: "Payant")), ("free", String(localized: "Gratuit"))] }

    func matches(_ e: FeedEvent) -> Bool {
        if let status, e.badge.label != status { return false }
        if let country, e.country != country { return false }
        if let store, e.storeName != store { return false }
        if let price, (e.amountText != nil) != (price == "paid") { return false }
        let cal = Calendar.current
        switch date {
        case "today": return cal.isDateInToday(e.date)
        case "yesterday": return cal.isDateInYesterday(e.date)
        case .some(let d):
            let start = cal.date(byAdding: .day, value: 1 - (Int(d) ?? 7), to: cal.startOfDay(for: Date()))
            return start.map { e.date >= $0 } ?? true
        case .none: return true
        }
    }

    static func countryName(_ code: String) -> String { Locale.current.localizedString(forRegionCode: code) ?? code }
    /// Recherche sans tenir compte des accents ni des majuscules.
    static func fold(_ s: String) -> String { s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil) }
    static func searchText(_ e: FeedEvent) -> String {
        fold([e.productLabel, e.productId, e.projectName, e.appUserId, e.purchaseId, e.storeName, e.title, e.badge.label,
              e.amountText, e.country, e.country.map(countryName)].compactMap { $0 }.joined(separator: " "))
    }
}

/// Une vente et sa place dans la carte du jour.
struct FeedLine: Identifiable, Equatable {
    let event: FeedEvent
    let index: Int
    let count: Int
    var id: String { event.id }
}

/// Un jour du flux des ventes, avec son titre et son total déjà formatés.
struct FeedDayGroup: Identifiable {
    let id: Date
    let title: String
    let total: String
    let lines: [FeedLine]

    static func build(_ events: [FeedEvent], currency: String?) -> [FeedDayGroup] {
        let cal = Calendar.current
        let byDay = Dictionary(grouping: events) { cal.startOfDay(for: $0.date) }
        return byDay.keys.sorted(by: >).map { d in
            let items = byDay[d]!.sorted { $0.at > $1.at }
            let title = cal.isDateInToday(d) ? String(localized: "Aujourd'hui") : cal.isDateInYesterday(d) ? String(localized: "Hier") : d.formatted(.dateTime.weekday(.wide).day().month(.wide))
            return FeedDayGroup(id: d, title: title, total: dayTotal(items, currency: currency),
                                lines: items.enumerated().map { FeedLine(event: $1, index: $0, count: items.count) })
        }
    }

    /// Ventes du jour, dans la devise de l'Accueil (jamais négatif : les remboursements ont leur propre ligne).
    private static func dayTotal(_ items: [FeedEvent], currency: String?) -> String {
        let cur = currency ?? items.first?.shownCurrency ?? "EUR"
        let total = items.reduce(0) { acc, e in
            guard let m = e.shownMicros, e.isTrial != true, e.isSandbox != true, e.shownCurrency == cur else { return acc }
            return e.isRevenue ? acc + m : acc
        }
        return total.money(cur)
    }
}

// MARK: - Réglages (ouverts depuis le menu latéral)

/// Sons proposés pour les ventes. Le fichier `<id>.caf` est embarqué dans l'app (APNs le joue).
struct SaleSound: Identifiable, Hashable {
    let id: String, title: String, icon: String
    static let all: [SaleSound] = [
        .init(id: "cash", title: String(localized: "Cha-ching"), icon: "dollarsign.circle.fill"),
        .init(id: "levelup", title: String(localized: "Level up"), icon: "arrow.up.forward.circle.fill"),
        .init(id: "none", title: String(localized: "Silencieux"), icon: "speaker.slash.fill"),
    ]
}

@MainActor
private enum SoundPreview {
    static var player: AVAudioPlayer?
    static func play(_ id: String) {
        switch id {
        case "none": return
        case "default": AudioServicesPlayAlertSound(1007)
        default:
            guard let url = Bundle.main.url(forResource: id, withExtension: "caf") else { return }
            try? AVAudioSession.sharedInstance().setCategory(.ambient)
            player = try? AVAudioPlayer(contentsOf: url)
            player?.play()
        }
    }
}

/// Notifications, son des ventes, Live Activity et objectif (sous-page des Réglages).
struct NotificationSettingsPage: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var push = PushManager.shared
    @ObservedObject private var live = LiveActivityManager.shared
    @State private var goal = MMShared.mrrGoal.map(String.init) ?? ""
    @State private var dailyGoal = MMShared.dailyGoal.map(String.init) ?? ""

    private var denied: Bool { push.status == .denied }

    var body: some View {
        ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    statusCard.mmAppear(0)
                    section("Me notifier pour", footer: "Toutes les notifications sont groupées par business.") {
                        toggle("Ventes", "eurosign.circle.fill", MMColor.accent,
                               get: { $0.sales }, set: { $0.sales = $1 })
                        divider
                        toggle("Renouvellements", "arrow.clockwise.circle.fill", MMColor.accent,
                               get: { $0.renewals }, set: { $0.renewals = $1 })
                        divider
                        toggle("Essais", "sparkles", MMColor.blue,
                               get: { $0.trials }, set: { $0.trials = $1 })
                        divider
                        toggle("Résiliations et expirations", "xmark.circle.fill", MMColor.red,
                               get: { $0.churn }, set: { $0.churn = $1 })
                        divider
                        toggle("Problèmes de paiement", "exclamationmark.triangle.fill", .orange,
                               get: { $0.billing }, set: { $0.billing = $1 })
                        divider
                        toggle("Remboursements et demandes de remboursement", "arrow.uturn.backward.circle.fill", MMColor.red,
                               get: { $0.refunds }, set: { $0.refunds = $1 })
                        divider
                        toggle("Classements App Store", "trophy.fill", .yellow,
                               get: { $0.rankings }, set: { $0.rankings = $1 })
                        divider
                        toggle("Notes et avis App Store", "star.fill", .yellow,
                               get: { $0.ratings }, set: { $0.ratings = $1 })
                        if let projects = store.overview?.projects, projects.count > 1 {
                            divider
                            NavigationLink { MutedProjectsView(projects: projects) } label: {
                                row("Business notifiés", "square.stack.3d.up.fill", MMColor.ink2,
                                    value: "\(projects.count - projects.filter { push.prefs.mutedProjects.contains($0.projectId) }.count)/\(projects.count)")
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .disabled(denied).opacity(denied ? 0.5 : 1)
                    .mmAppear(1)

                    soundSection.disabled(denied).opacity(denied ? 0.5 : 1).mmAppear(2)

                    section("Live Activity et widgets") {
                        toggle("Live Activity à la 1re vente du jour", "dot.radiowaves.left.and.right", .red,
                               get: { $0.liveActivityAuto }, set: { $0.liveActivityAuto = $1 })
                        divider
                        Button { Task { live.isRunning ? await live.stop() : await live.start() } } label: {
                            row(live.isRunning ? "Arrêter le direct" : "Lancer le direct maintenant", "play.circle.fill", MMColor.ink2)
                        }
                        .buttonStyle(.plain)
                        divider
                        HStack(spacing: 14) {
                            icon("target", MMColor.accent)
                            Text("Objectif de MRR").font(MMFont.system(15))
                            Spacer()
                            TextField("10000", text: $goal).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                                .font(MMFont.number(16, .regular)).frame(width: 90)
                                .onChange(of: goal) { _, v in
                                    MMShared.mrrGoal = Int(v.filter(\.isNumber))
                                    WidgetCenter.shared.reloadTimelines(ofKind: "MoneyMakerOverview")
                                }
                            Text(store.overview?.currency ?? "EUR").font(MMFont.system(13)).foregroundStyle(MMColor.ink3)
                        }
                        .padding(.horizontal, 16).padding(.vertical, 11)
                        divider
                        HStack(spacing: 14) {
                            icon("circle.dashed", MMColor.accent)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Objectif du jour").font(MMFont.system(15))
                                Text(dailyGoal.isEmpty ? String(localized: "Auto : moyenne 30 j + 20 %") : String(localized: "Anneau des widgets et du direct"))
                                    .font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
                            }
                            Spacer()
                            TextField(MMShared.autoDailyGoal(MMShared.history).map(String.init) ?? "100", text: $dailyGoal).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                                .font(MMFont.number(16, .regular)).frame(width: 80)
                                .onChange(of: dailyGoal) { _, v in
                                    MMShared.dailyGoal = Int(v.filter(\.isNumber)).flatMap { $0 > 0 ? $0 : nil }
                                    WidgetCenter.shared.reloadAllTimelines()
                                }
                            Text(store.overview?.currency ?? "EUR").font(MMFont.system(13)).foregroundStyle(MMColor.ink3)
                        }
                        .padding(.horizontal, 16).padding(.vertical, 11)
                    }
                    .mmAppear(3)

                    if let e = push.lastError {
                        Text(e).font(MMFont.system(12)).foregroundStyle(MMColor.red).padding(.horizontal, 4)
                    }
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 40)
                .tint(MMColor.accent)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(MMColor.bg.ignoresSafeArea())
            .navigationTitle("Notifications")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .task { await push.refreshAuthorization() }
    }

    // MARK: Carte d'état

    private var statusCard: some View {
        let on = push.status == .authorized
        return MMCard(padding: 18, radius: 24, glow: on ? MMColor.accent : nil) {
            HStack(spacing: 14) {
                Image(systemName: on ? "bell.badge.fill" : "bell.slash.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(on ? MMColor.accent : MMColor.ink3)
                    .frame(width: 44, height: 44).background(MMColor.fg(0.06), in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text((on ? "Notifications actives" : denied ? "Notifications bloquées" : "Notifications éteintes") as LocalizedStringKey)
                        .font(MMFont.system(16, .semibold))
                    Text((on ? "Chaque vente, en direct." : denied ? "À réactiver dans Réglages." : "Active-les pour chaque vente.") as LocalizedStringKey)
                        .font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                }
                Spacer(minLength: 8)
                Button {
                    if denied { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
                    else if !on { NotificationPrompt.shared.show() }
                    else { Task { await push.sendTest() } }
                } label: {
                    Text((denied ? "Ouvrir" : !on ? "Activer" : push.testing ? "Envoi…" : "Tester") as LocalizedStringKey)
                        .font(MMFont.system(13, .semibold)).foregroundStyle(.black)
                        .padding(.horizontal, 16).padding(.vertical, 9)
                        .background(MMColor.accent, in: Capsule())
                }
                .buttonStyle(MMPressStyle())
            }
        }
    }

    // MARK: Son des ventes

    private var soundSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            MMLabel(text: String(localized: "Son des ventes")).padding(.horizontal, 4)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 3), spacing: 10) {
                ForEach(SaleSound.all) { s in
                    let selected = push.prefs.saleSound == s.id
                    Button {
                        SoundPreview.play(s.id)
                        guard !selected else { return }
                        push.update { $0.saleSound = s.id }
                    } label: {
                        VStack(spacing: 8) {
                            Image(systemName: s.icon).font(.system(size: 20, weight: .semibold))
                                .foregroundStyle(selected ? .black : MMColor.ink2)
                                .symbolEffect(.bounce, value: selected)
                            Text(s.title).font(MMFont.system(12, .medium))
                                .foregroundStyle(selected ? .black : MMColor.ink)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 14)
                        .background(selected ? AnyShapeStyle(MMColor.accent) : AnyShapeStyle(MMColor.fg(0.06)),
                                    in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(MMColor.fg(selected ? 0 : 0.08), lineWidth: 1))
                    }
                    .buttonStyle(MMPressStyle())
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .sensoryFeedback(.selection, trigger: push.prefs.saleSound)
            Text("Touche un son pour l'écouter. Les alertes de paiement gardent le son du système.")
                .font(MMFont.system(12)).foregroundStyle(MMColor.ink3).padding(.horizontal, 4)
        }
    }

    // MARK: Briques

    private var divider: some View {
        Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 58)
    }

    private func section<C: View>(_ title: LocalizedStringResource, footer: LocalizedStringResource? = nil, @ViewBuilder _ rows: () -> C) -> some View {
        let content = rows()
        return VStack(alignment: .leading, spacing: 10) {
            MMLabel(text: String(localized: title)).padding(.horizontal, 4)
            MMCard(padding: 0) { VStack(spacing: 0) { content } }
            if let footer { Text(footer).font(MMFont.system(12)).foregroundStyle(MMColor.ink3).padding(.horizontal, 4) }
        }
    }

    private func icon(_ name: String, _ color: Color) -> some View {
        Image(systemName: name).font(.system(size: 13, weight: .semibold)).foregroundStyle(color)
            .frame(width: 30, height: 30).background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private func row(_ title: LocalizedStringResource, _ name: String, _ color: Color, value: String? = nil) -> some View {
        HStack(spacing: 14) {
            icon(name, color)
            Text(title).font(MMFont.system(15)).foregroundStyle(MMColor.ink)
            Spacer()
            if let value { Text(value).font(MMFont.system(14)).foregroundStyle(MMColor.ink3) }
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(MMColor.ink3)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .contentShape(.rect)
    }

    private func link(_ title: LocalizedStringResource, _ name: String, _ url: String) -> some View {
        Link(destination: URL(string: url)!) {
            HStack(spacing: 14) {
                icon(name, MMColor.ink2)
                Text(title).font(MMFont.system(15)).foregroundStyle(MMColor.ink)
                Spacer()
                Image(systemName: "arrow.up.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(MMColor.ink3)
            }
            .padding(.horizontal, 16).padding(.vertical, 11)
        }
    }

    private func toggle(_ title: LocalizedStringResource, _ name: String, _ color: Color,
                        get: @escaping (PushPrefs) -> Bool, set: @escaping (inout PushPrefs, Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { get(push.prefs) }, set: { v in push.update { set(&$0, v) } })) {
            HStack(spacing: 14) {
                icon(name, color)
                Text(title).font(MMFont.system(15)).lineLimit(2)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 9)
        .sensoryFeedback(.selection, trigger: get(push.prefs))
    }
}

/// Choix des business qui envoient des notifications.
private struct MutedProjectsView: View {
    let projects: [ProjectSummary]
    @ObservedObject private var push = PushManager.shared

    var body: some View {
        ScrollView {
            MMCard(padding: 0) {
                VStack(spacing: 0) {
                    ForEach(Array(projects.enumerated()), id: \.element.id) { i, p in
                        if i > 0 { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 62) }
                        Toggle(isOn: Binding(get: { !push.prefs.mutedProjects.contains(p.projectId) },
                                             set: { on in push.update { $0.mutedProjects.removeAll { $0 == p.projectId }; if !on { $0.mutedProjects.append(p.projectId) } } })) {
                            HStack(spacing: 14) {
                                ProjectIcon(project: p, size: 32)
                                Text(p.name).font(MMFont.system(15))
                            }
                        }
                        .padding(.horizontal, 16).padding(.vertical, 10)
                    }
                }
            }
            .padding(16)
            .tint(MMColor.accent)
        }
        .background(MMColor.bg.ignoresSafeArea())
        .navigationTitle("Business notifiés")
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Fiche transaction (façon RevenueCat)

/// Détail d'une transaction : en-tête aux couleurs du pays, produit, revenu, client,
/// date, pays, boutique, type, identifiants ; toucher le client ouvre tout son historique.
struct TransactionDetailView: View {
    let e: FeedEvent
    @EnvironmentObject var store: Store
    @State private var showClient = false
    @State private var copied = false

    var body: some View {
        let project = store.overview?.projects.first { $0.projectId == e.projectId }
        ScrollView {
            VStack(spacing: 16) {
                header(project)
                if let user = e.appUserId { client(user) }
                section {
                    row("calendar.badge.clock", "Date", dateText)
                    divider
                    row("globe.europe.africa.fill", "Pays", e.country.map { GlobeData.name($0) } ?? String(localized: "Inconnu"))
                    divider
                    row("storefront", "Boutique", e.storeName ?? "—")
                    if let exp = e.expiresAt {
                        divider
                        row("clock.arrow.circlepath", exp > Date().timeIntervalSince1970 * 1000 ? "Expire le" : "Expiré le",
                            Date(timeIntervalSince1970: exp / 1000).formatted(.dateTime.day().month(.abbreviated).year()))
                    }
                    if let m = e.periodMonths, m > 0 {
                        divider
                        row("repeat", "Période", m < 1 ? String(localized: "Semaine") : m == 1 ? String(localized: "Mois") : m == 12 ? String(localized: "Année") : String(localized: "\(Int(m)) mois"))
                    }
                    if e.isSandbox == true { divider; row("hammer", "Environnement", String(localized: "Test (sandbox)")) }
                }
                section {
                    row("number.circle", "Transaction", e.purchaseId ?? e.id, mono: true)
                    divider
                    row("square.grid.3x3", "Projet", e.projectName ?? project?.name ?? "—")
                }
            }
            .padding(.horizontal, 12).padding(.bottom, 110)
        }
        .scrollIndicators(.hidden)
        .background {
            ZStack(alignment: .top) { MMColor.bg; FlagGlow(country: e.country ?? "").equatable() }.ignoresSafeArea()
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    UIPasteboard.general.string = e.purchaseId ?? e.id
                    withAnimation(.snappy) { copied = true }
                    Task { try? await Task.sleep(for: .seconds(1.5)); withAnimation(.snappy) { copied = false } }
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc").contentTransition(.symbolEffect(.replace))
                }
                .tint(MMColor.ink)
                .accessibilityLabel(Text("Copier le numéro de transaction"))
                .sensoryFeedback(.success, trigger: copied) { _, now in now }
            }
        }
        .mmPage()
    }

    // MARK: En-tête

    /// Sous le logo : abonnement, identifiant du produit, montant puis badge.
    private func header(_ project: ProjectSummary?) -> some View {
        VStack(spacing: 8) {
            Group {
                if let project { ProjectIcon(project: project, size: 96) }
                else { RoundedRectangle(cornerRadius: 23, style: .continuous).fill(MMColor.fg(0.1)).frame(width: 96, height: 96) }
            }
            .overlay(alignment: .bottomTrailing) {
                if let cc = e.country { FlagChip(country: cc, width: 44).rotationEffect(.degrees(2)).offset(x: 5, y: 3) }
            }
            .padding(.bottom, 12)
            Text(planName).font(MMFont.system(21, .semibold)).foregroundStyle(MMColor.ink)
                .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.7)
            if let id = productCaption {
                Text(id).font(MMFont.system(15)).foregroundStyle(MMColor.ink3).lineLimit(1).truncationMode(.middle)
            }
            if let amount = e.amountText ?? (e.badge.free ? String(localized: "Gratuit") : nil) {
                Text(amount).font(MMFont.system(23, .semibold))
                    .foregroundStyle(e.isNegative ? MMColor.red : MMColor.ink2)
            }
            TransactionBadge(kind: e.badge, size: 14, symbol: e.badgeSymbol).padding(.top, 2)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 14)
    }

    /// Nom lisible de l'abonnement ; sans nom connu, sa durée.
    private var planName: String {
        if let n = e.productName, !n.isEmpty { return n }
        if e.type == "NON_RENEWING_PURCHASE" { return String(localized: "Achat unique") }
        if let m = e.periodMonths, m > 0 {
            if m < 1 { return String(localized: "Hebdomadaire") }
            if m == 1 { return String(localized: "Mensuel") }
            if m == 12 { return String(localized: "Annuel") }
        }
        return e.productId ?? e.projectName ?? e.title
    }

    private var productCaption: String? {
        guard let id = e.productId, id != planName, !id.hasPrefix("price_"), !id.hasPrefix("prod_") else { return nil }
        return id
    }

    private var dateText: String {
        let cal = Calendar.current
        let hour = e.date.mmFormatted(.dateTime.hour().minute()) + (AppPrefs.utc ? " UTC" : "")
        if !AppPrefs.utc {
            if cal.isDateInToday(e.date) { return String(localized: "Aujourd'hui à \(hour)") }
            if cal.isDateInYesterday(e.date) { return String(localized: "Hier à \(hour)") }
        }
        return e.date.mmFormatted(.dateTime.day().month(.abbreviated).year().hour().minute()) + (AppPrefs.utc ? " UTC" : "")
    }

    private func client(_ user: String) -> some View {
        section {
            HStack(spacing: 4) {
                NavigationLink(value: CustomerRoute(projectId: e.projectId, appUserId: user)) {
                    HStack(spacing: 14) {
                        icon("person")
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Client").font(MMFont.system(16))
                            Text(showClient ? user : masked(user)).font(MMFont.system(14)).foregroundStyle(MMColor.ink3)
                                .lineLimit(1).truncationMode(.middle).contentTransition(.opacity)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(MMColor.ink3)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Button { withAnimation(.snappy) { showClient.toggle() } } label: {
                    Image(systemName: showClient ? "eye.slash.fill" : "eye.fill").font(.system(size: 16)).foregroundStyle(MMColor.ink2)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Afficher le client"))
            }
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 11)
        }
    }
}

/// Drapeau rectangulaire (l'emoji ondulé est rogné) cerclé de sombre.
struct FlagChip: View {
    let country: String
    let width: CGFloat
    var body: some View {
        Text(flagEmoji(country)).font(.system(size: width * 1.25)).fixedSize()
            .frame(width: width, height: width * 0.72)
            .clipShape(RoundedRectangle(cornerRadius: width * 0.08, style: .continuous))
            .padding(width * 0.07)
            .background(MMColor.bg.opacity(0.85), in: RoundedRectangle(cornerRadius: width * 0.14, style: .continuous))
    }
}

/// Fond aux couleurs du drapeau. Vue à part et Equatable : le gros flou n'est redessiné que si le pays change,
/// pas à chaque publication du Store qui invalide la fiche.
private struct FlagGlow: View, Equatable {
    let country: String
    var body: some View {
        if let image = FlagPalette.image(country) {
            Image(uiImage: image).resizable().interpolation(.high)
                .frame(maxWidth: .infinity).frame(height: 440)
                .scaleEffect(x: 1.25, y: 1.3)
                .blur(radius: 40)
                .frame(height: 430).clipped()
                .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.3),
                                             .init(color: .black.opacity(0.35), location: 0.68), .init(color: .clear, location: 0.95)],
                                     startPoint: .top, endPoint: .bottom))
                .allowsHitTesting(false)
        }
    }
}

/// Réduit un drapeau à une grille de ses couleurs franches. Flouter l'emoji entier mélange ses couleurs
/// (le Royaume-Uni devenait mauve) : ici chaque case garde la couleur dominante de sa zone.
@MainActor private enum FlagPalette {
    private static var cache: [String: UIImage] = [:]
    private static let cols = 5, rows = 3

    static func image(_ country: String) -> UIImage? {
        guard country.count == 2 else { return nil }
        if let hit = cache[country] { return hit }
        let side = 96
        var px = [UInt8](repeating: 0, count: side * side * 4)
        let space = CGColorSpaceCreateDeviceRGB()
        let info = CGImageAlphaInfo.premultipliedLast.rawValue
        let drawn = px.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: space, bitmapInfo: info) else { return false }
            ctx.translateBy(x: 0, y: CGFloat(side)); ctx.scaleBy(x: 1, y: -1)
            UIGraphicsPushContext(ctx)
            (flagEmoji(country) as NSString).draw(at: CGPoint(x: 8, y: 4), withAttributes: [.font: UIFont.systemFont(ofSize: 72)])
            UIGraphicsPopContext()
            return true
        }
        guard drawn else { return nil }
        // Cadre opaque du drapeau.
        var x0 = side, x1 = -1, y0 = side, y1 = -1
        for y in 0..<side { for x in 0..<side where px[(y * side + x) * 4 + 3] > 240 {
            x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
        } }
        guard x1 > x0 + cols, y1 > y0 + rows else { return nil }
        var out = [UInt8]()
        for r in 0..<rows { for c in 0..<cols {
            let ax = x0 + (x1 - x0) * c / cols, bx = x0 + (x1 - x0) * (c + 1) / cols
            let ay = y0 + (y1 - y0) * r / rows, by = y0 + (y1 - y0) * (r + 1) / rows
            // Cases de teinte (0…11), puis 12 = clair, 13 = noir.
            var n = [Double](repeating: 0, count: 14), sum = [SIMD3<Double>](repeating: .zero, count: 14), count = 0.0
            for y in ay..<max(by, ay + 1) { for x in ax..<max(bx, ax + 1) {
                let k = (y * side + x) * 4
                guard px[k + 3] > 240 else { continue }
                let v = SIMD3(Double(px[k]), Double(px[k + 1]), Double(px[k + 2])) / 255
                let hi = v.max(), lo = v.min(), d = hi - lo
                var b = 12
                if hi < 0.2 { b = 13 } else if d / hi > 0.4 {
                    let h = hi == v.x ? (v.y - v.z) / d : hi == v.y ? 2 + (v.z - v.x) / d : 4 + (v.x - v.y) / d
                    b = Int(((h + 6.25).truncatingRemainder(dividingBy: 6)) * 2) % 12
                }
                n[b] += 1; sum[b] += v; count += 1
            } }
            guard count > 0 else { out += [0, 0, 0, 0]; continue }
            let hue = (0..<12).max { n[$0] < n[$1] }!
            let pick = n[hue] > count * 0.25 ? hue : n[13] > n[12] ? 13 : 12
            var v = sum[pick] / max(n[pick], 1)
            // Couleur plus franche ; le blanc reste discret pour ne pas griser la page.
            if pick < 12 { let m = v.max(), l = v.min(); v = (v - SIMD3(repeating: l * 0.8)) * (m / max(m - l * 0.8, 0.01)) }
            let a = pick < 12 ? 0.58 : pick == 12 ? 0.3 : 0.5
            out += [v.x, v.y, v.z].map { UInt8(max(0, min(1, $0)) * a * 255) } + [UInt8(a * 255)]
        } }
        let cg = out.withUnsafeMutableBytes { buf in
            CGContext(data: buf.baseAddress, width: cols, height: rows, bitsPerComponent: 8, bytesPerRow: cols * 4, space: space, bitmapInfo: info)?.makeImage()
        }
        guard let cg else { return nil }
        let image = UIImage(cgImage: cg)
        cache[country] = image
        return image
    }
}

extension TransactionDetailView {
    // MARK: Briques

    private func section<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        VStack(spacing: 0, content: c)
            .background(MMColor.fg(0.11), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .background(MMColor.bg, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
    }

    private var divider: some View { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 58).padding(.trailing, 18) }

    private func icon(_ s: String) -> some View {
        Image(systemName: s).font(.system(size: 18)).foregroundStyle(Color(red: 0.48, green: 0.57, blue: 1)).frame(width: 26)
    }

    private func row(_ symbol: String, _ title: LocalizedStringResource, _ value: String, stacked: Bool = false, mono: Bool = false) -> some View {
        HStack(alignment: stacked ? .top : .center, spacing: 14) {
            icon(symbol)
            if stacked {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(MMFont.system(16))
                    Text(value).font(mono ? .system(size: 14, design: .monospaced) : MMFont.system(14)).foregroundStyle(MMColor.ink3)
                        .textSelection(.enabled).lineLimit(2)
                }
                Spacer(minLength: 0)
            } else {
                Text(title).font(MMFont.system(16))
                Spacer(minLength: 12)
                Text(value).font(mono ? .system(size: 15, design: .monospaced) : MMFont.system(16)).foregroundStyle(MMColor.ink2).lineLimit(1).truncationMode(.middle)
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 15)
    }

    private func masked(_ id: String) -> String {
        id.count > 10 ? "\(id.prefix(4))••••\(id.suffix(4))" : id
    }
}

struct CustomerRoute: Hashable { let projectId: String; let appUserId: String }

// MARK: - Historique d'un abonné

/// Toute la vie d'un client, du plus récent au plus ancien : achats, renouvellements, essais,
/// annulations, problèmes de paiement… plus « vu pour la première / dernière fois ».
struct CustomerHistoryView: View {
    let route: CustomerRoute
    @EnvironmentObject var store: Store
    @State private var detail: CustomerDetail?
    @State private var failed = false
    /// Frise et achats triés une seule fois au chargement (pas à chaque publication du Store).
    @State private var items: [Item] = []
    @State private var sortedPurchases: [CustomerDetail.Purchase] = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let d = detail {
                    summary(d)
                    if !d.purchases.isEmpty { purchases(d) }
                    MMLabel(text: String(localized: "Historique"), trailing: String(localized: "\(d.events.count) événements")).padding(.horizontal, 4)
                    timeline(d)
                } else if failed {
                    MMCard { Text("Impossible de charger ce client.").font(MMFont.system(14)).foregroundStyle(MMColor.ink2) }
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(40)
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .navigationTitle("Client")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .mmPage()
        .task {
            // Retour depuis le détail d'une transaction : déjà chargé, pas de nouveau réseau.
            guard detail == nil else { return }
            do {
                let d = try await store.client.customer(projectId: route.projectId, appUserId: route.appUserId)
                sortedPurchases = d.purchases.sorted { ($0.purchasedAt ?? 0) > ($1.purchasedAt ?? 0) }
                items = Self.timelineItems(d)
                detail = d
            }
            catch { failed = true }
        }
    }

    private func summary(_ d: CustomerDetail) -> some View {
        let cur = d.currency ?? "EUR"
        let active = d.purchases.contains { $0.active == true && $0.isTrial != true }
        let trial = d.purchases.contains { $0.active == true && $0.isTrial == true }
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Text(flagEmoji(d.country ?? "")).font(.system(size: 34))
                VStack(alignment: .leading, spacing: 3) {
                    Text(d.appUserId).font(.system(size: 14, design: .monospaced)).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                    Text(d.country.map(GlobeData.name) ?? String(localized: "Pays inconnu")).font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                }
                Spacer()
                TransactionBadge(kind: active ? .init(label: String(localized: "ACTIF"), color: FeedEvent.Palette.green)
                                 : trial ? .init(label: String(localized: "ESSAI"), color: FeedEvent.Palette.teal)
                                 : .init(label: String(localized: "INACTIF"), color: FeedEvent.Palette.grey))
            }
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                stat("Total dépensé", (d.totalSpentMicros ?? 0).money(cur))
                stat("Achats", d.purchases.filter { $0.isSandbox != true }.count.formatted())
                stat("Vu la 1re fois", d.firstSeenAt.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.dateTime.day().month(.abbreviated).year()) } ?? "—")
                stat("Vu la dernière fois", d.lastSeenAt.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.relative(presentation: .named)) } ?? "—")
            }
            if let ents = d.activeEntitlements, !ents.isEmpty {
                Text("Accès actifs : \(ents.joined(separator: ", "))").font(MMFont.system(12)).foregroundStyle(MMColor.ink2)
            }
        }
        .padding(16)
        .background(MMColor.fg(0.07), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private func stat(_ t: LocalizedStringResource, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(t).font(MMFont.system(11)).foregroundStyle(MMColor.ink3)
            Text(v).font(MMFont.number(17, .regular)).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(MMColor.fg(0.05), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func purchases(_ d: CustomerDetail) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            MMLabel(text: String(localized: "Abonnements et achats"), trailing: "\(d.purchases.count)").padding(.horizontal, 4)
            VStack(spacing: 0) {
                ForEach(Array(sortedPurchases.enumerated()), id: \.element.id) { i, p in
                    if i > 0 { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 16) }
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(p.productId ?? p.id).font(MMFont.system(15, .medium)).lineLimit(1)
                            Text(purchaseCaption(p)).font(MMFont.system(12)).foregroundStyle(MMColor.ink3).lineLimit(1)
                        }
                        Spacer()
                        TransactionBadge(kind: purchaseBadge(p))
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                }
            }
            .background(MMColor.fg(0.07), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
    }

    private func purchaseCaption(_ p: CustomerDetail.Purchase) -> String {
        let store = FeedEvent.storeLabel(p.store)
        guard let exp = p.expiresAt else { return [store, String(localized: "Sans expiration")].compactMap { $0 }.joined(separator: " · ") }
        let d = Date(timeIntervalSince1970: exp / 1000).formatted(.dateTime.day().month(.abbreviated).year())
        let when = p.active == true ? (p.willRenew == true ? String(localized: "Se renouvelle le \(d)") : String(localized: "Expire le \(d)")) : String(localized: "Expiré le \(d)")
        return [store, when].compactMap { $0 }.joined(separator: " · ")
    }

    private func purchaseBadge(_ p: CustomerDetail.Purchase) -> FeedEvent.Badge {
        if p.billingIssue == true { return .init(label: String(localized: "BILLING ISSUE"), color: FeedEvent.Palette.orange) }
        if p.status == "refunded" || p.status == "revoked" { return .init(label: String(localized: "REFUND"), color: FeedEvent.Palette.red) }
        if p.active == true && p.isTrial == true { return .init(label: String(localized: "TRIAL"), color: FeedEvent.Palette.teal) }
        if p.active == true { return .init(label: p.willRenew == false && p.expiresAt != nil ? String(localized: "CANCELLED") : String(localized: "ACTIVE"),
                                           color: p.willRenew == false && p.expiresAt != nil ? FeedEvent.Palette.orange : FeedEvent.Palette.green) }
        return .init(label: String(localized: "EXPIRED"), color: FeedEvent.Palette.grey)
    }

    // MARK: Frise

    private enum Item: Identifiable {
        case event(FeedEvent), seen(String, Date, String)
        var id: String { switch self { case .event(let e): e.id; case .seen(let t, _, _): t } }
        var date: Date { switch self { case .event(let e): e.date; case .seen(_, let d, _): d } }
    }

    private static func timelineItems(_ d: CustomerDetail) -> [Item] {
        var items = d.events.filter { $0.type != "TEST" }.map(Item.event)
        if let f = d.firstSeenAt { items.append(.seen(String(localized: "Vu pour la première fois"), Date(timeIntervalSince1970: f / 1000), "star.fill")) }
        if let l = d.lastSeenAt, l != d.firstSeenAt { items.append(.seen(String(localized: "Vu pour la dernière fois dans l'app"), Date(timeIntervalSince1970: l / 1000), "arrow.up.right.square.fill")) }
        return items.sorted { $0.date > $1.date }
    }

    private func timeline(_ d: CustomerDetail) -> some View {
        let sorted = items
        return VStack(spacing: 0) {
            ForEach(Array(sorted.enumerated()), id: \.element.id) { i, item in
                HStack(alignment: .top, spacing: 14) {
                    VStack(spacing: 0) {
                        Rectangle().fill(i == 0 ? .clear : MMColor.fg(0.15)).frame(width: 1.5, height: 14)
                        dot(item)
                        Rectangle().fill(i == sorted.count - 1 ? .clear : MMColor.fg(0.15)).frame(width: 1.5).frame(maxHeight: .infinity)
                    }
                    .frame(width: 30)
                    content(item).padding(.vertical, 12)
                    Spacer(minLength: 0)
                }
                .overlay(alignment: .bottom) { if i < sorted.count - 1 { Rectangle().fill(MMColor.hairline).frame(height: 1).padding(.leading, 44) } }
            }
        }
        .padding(.horizontal, 12)
        .background(MMColor.fg(0.07), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    @ViewBuilder private func dot(_ item: Item) -> some View {
        switch item {
        case .event(let e):
            Image(systemName: e.timelineSymbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(e.badge.color).frame(height: 24)
        case .seen(_, _, let s):
            Image(systemName: s).font(.system(size: 13, weight: .bold)).foregroundStyle(.white)
                .frame(width: 22, height: 22).background(Color(red: 0.4, green: 0.45, blue: 1), in: RoundedRectangle(cornerRadius: 6))
        }
    }

    @ViewBuilder private func content(_ item: Item) -> some View {
        switch item {
        case .event(let e):
            NavigationLink(value: e) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(e.timelineTitle).font(MMFont.system(15, .medium)).multilineTextAlignment(.leading)
                        Text([e.date.formatted(.dateTime.day().month(.abbreviated).year().hour().minute()), e.storeName].compactMap { $0 }.joined(separator: " · "))
                            .font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                    }
                    Spacer(minLength: 6)
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(MMColor.ink3)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        case .seen(let t, let d, _):
            VStack(alignment: .leading, spacing: 3) {
                Text(t).font(MMFont.system(15, .medium))
                Text(d.formatted(.dateTime.day().month(.abbreviated).year())).font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
            }
        }
    }
}

extension FeedEvent {
    static func storeLabel(_ s: String?) -> String? {
        switch s {
        case "app_store": "App Store"
        case "stripe": "Stripe"
        case "play_store": String(localized: "Autre store")
        case "amazon": "Amazon"
        case "promotional": String(localized: "Promo")
        case .some(let s): s.capitalized
        case .none: nil
        }
    }

    /// Phrase de la frise, comme RevenueCat (« Renouvelé Weekly », « Abonnement démarré à … pour 2,99€ »).
    var timelineTitle: String {
        let product = productLabel ?? String(localized: "le produit")
        let price = amountText.map { String(localized: " pour \($0)") } ?? ""
        switch type {
        case "INITIAL_PURCHASE": return isTrial == true ? String(localized: "Essai démarré : \(product)") : String(localized: "Abonnement démarré : \(product)\(price)")
        case "TRIAL_STARTED": return String(localized: "Essai démarré : \(product)")
        case "TRIAL_CONVERTED": return String(localized: "Essai converti : \(product)\(price)")
        case "RENEWAL": return String(localized: "Renouvelé : \(product)\(price)")
        case "NON_RENEWING_PURCHASE": return String(localized: "Achat unique : \(product)\(price)")
        case "CANCELLATION": return isTrial == true ? String(localized: "Essai annulé : \(product)") : String(localized: "Renouvellement automatique désactivé : \(product)")
        case "UNCANCELLATION": return String(localized: "Réabonné : \(product)")
        case "REFUND_REQUESTED": return String(localized: "Demande de remboursement : \(product)")
        case "REFUND_DECLINED": return String(localized: "Remboursement refusé par Apple : \(product)")
        case "REFUND_REVERSED": return String(localized: "Remboursement annulé : \(product)")
        case "EXPIRATION": return String(localized: "Expiré : \(product)")
        case "BILLING_ISSUE": return String(localized: "Problème de paiement : \(product)")
        case "BILLING_RECOVERED": return String(localized: "Paiement récupéré : \(product)")
        case "REFUND": return String(localized: "Remboursé : \(product)\(price)")
        case "REVOKED": return String(localized: "Accès révoqué : \(product)")
        case "PRODUCT_CHANGE": return String(localized: "Changement d'offre : \(product)")
        case "PAUSED": return String(localized: "Abonnement en pause : \(product)")
        case "GRANT": return String(localized: "Accès offert : \(product)")
        default: return String(localized: "\(title) : \(product)")
        }
    }

    /// Symbole du badge plein : un simple « + » pour un nouvel achat.
    var badgeSymbol: String { ["INITIAL_PURCHASE", "NON_RENEWING_PURCHASE"].contains(type) && isTrial != true ? "plus.circle" : timelineSymbol }
    var timelineSymbol: String {
        switch type {
        case "INITIAL_PURCHASE", "NON_RENEWING_PURCHASE": return "cart.fill.badge.plus"
        case "RENEWAL", "UNCANCELLATION", "BILLING_RECOVERED": return "arrow.clockwise"
        case "TRIAL_STARTED": return "hourglass"
        case "TRIAL_CONVERTED": return "checkmark.seal.fill"
        case "CANCELLATION": return "xmark.circle"
        case "EXPIRATION": return "clock.badge.xmark"
        case "BILLING_ISSUE": return "exclamationmark.triangle.fill"
        case "REFUND", "REVOKED": return "arrow.uturn.backward.circle.fill"
        case "REFUND_REQUESTED": return "exclamationmark.bubble.fill"
        case "REFUND_DECLINED", "REFUND_REVERSED": return "checkmark.shield.fill"
        case "PRODUCT_CHANGE": return "arrow.left.arrow.right"
        case "PAUSED": return "pause.circle"
        case "GRANT": return "gift.fill"
        default: return "circle.fill"
        }
    }
}

// MARK: - Réglages (design de V2)

/// Hub des Réglages, même design que V2 : compte, récompenses, notifications, date et région,
/// transactions, données, finances, assistance, déconnexion et version.
struct LiveSettingsView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.requestReview) private var requestReview
    @ObservedObject private var push = PushManager.shared
    @AppStorage(AppPrefs.currencyKey) private var currency = ""
    @AppStorage(AppPrefs.netKey) private var net = false
    @AppStorage(AppPrefs.utcKey) private var utc = false
    @AppStorage(AppPrefs.openAsKey) private var openAs = "transaction"
    @AppStorage(AppPrefs.perBusinessKey) private var perBusiness = true
    @AppStorage(AppPrefs.hapticsKey) private var haptics = true
    @AppStorage(AppTheme.storageKey) private var themeRaw = AppTheme.system.rawValue
    @State private var language = AppLanguage.current
    @State private var languageChanged = false
    @State private var showFeedback = false
    @State private var confirmDelete = false
    @State private var deleting = false
    @State private var deleteError: String?
    @State private var showDemoInfo = false

    var body: some View {
        NavigationStack {
            let trophies = Rewards.trophies(store)
            let fresh = Rewards.newlyUnlocked(trophies).count
            let lvl = Rewards.level(trophies)
            SettingsScrollPage(title: String(localized: "Réglages")) {
                account(lvl)
                    .padding(.top, 8)

                ProSettingsSection()

                SettingsSectionTitle(title: String(localized: "Apparence"))
                SettingsCard {
                    ThemePicker(value: Binding(get: { AppTheme(rawValue: themeRaw) ?? .system }, set: { themeRaw = $0.rawValue }))
                        .padding(14)
                }

                SettingsSectionTitle(title: String(localized: "Récompenses"))
                SettingsCard {
                    NavigationLink { RewardsView() } label: {
                        SettingsRow(icon: "trophy.fill", title: String(localized: "Trophées"),
                                    trailing: fresh > 0 ? .badge(fresh > 1 ? String(localized: "\(fresh) NOUVEAUX") : String(localized: "\(fresh) NOUVEAU"), Color(red: 1, green: 0.8, blue: 0.3))
                                                        : .status("\(trophies.filter(\.unlocked).count)/\(trophies.count)"))
                    }.settingsRowButton()
                    SettingsRowDivider()
                    NavigationLink { AppIconPickerView() } label: {
                        SettingsRow(icon: "app.badge.fill", title: String(localized: "Icône de l'app"), trailing: .status(currentIconTitle))
                    }.settingsRowButton()
                }

                SettingsSectionTitle(title: String(localized: "Alertes"))
                SettingsCard {
                    NavigationLink { NotificationSettingsPage() } label: {
                        SettingsRow(icon: "bell.badge.fill", title: String(localized: "Notifications et sons"),
                                    trailing: .status(push.status == .authorized ? String(localized: "Activées") : String(localized: "Désactivées")))
                    }.settingsRowButton()
                }

                SettingsSectionTitle(title: String(localized: "Date et région"))
                SettingsCard {
                    SettingsMenuRow(icon: "globe", title: String(localized: "Langue"), options: AppLanguage.options, selection: $language)
                        .onChange(of: language) { _, v in AppLanguage.set(v); languageChanged = true }
                    SettingsRowDivider()
                    SettingsMenuRow(icon: "eurosign.circle", title: String(localized: "Devise d'affichage"), options: AppPrefs.currencies, selection: $currency)
                    SettingsRowDivider()
                    SettingsMenuRow(icon: "clock", title: String(localized: "Heures en"), options: [(false, String(localized: "Heure locale"), nil), (true, "UTC", nil)], selection: $utc)
                    SettingsRowDivider()
                    SettingsMenuRow(icon: "calendar", title: String(localized: "Période du mois"),
                                    options: [(false, String(localized: "28 derniers jours"), nil), (true, String(localized: "Mois calendaire"), nil)],
                                    selection: Binding(get: { store.calendarMonth }, set: { store.calendarMonth = $0 }))
                }
                SettingsFootnote(text: String(localized: "La devise sert à afficher tous les montants. Les heures en UTC correspondent au dashboard web ; les jours restent groupés dans ton fuseau.") + " " + (store.calendarMonth ? String(localized: "Mois calendaire : l'onglet MOIS compte depuis le 1er du mois, comparé au mois précédent à la même date.") : String(localized: "28 derniers jours : la période glisse chaque jour.")))

                SettingsSectionTitle(title: String(localized: "Transactions"))
                SettingsCard {
                    SettingsMenuRow(icon: "arrow.left.arrow.right", title: String(localized: "Ouvrir une vente"), options: [("transaction", String(localized: "Transaction"), nil), ("customer", String(localized: "Client"), nil)], selection: $openAs)
                }
                SettingsFootnote(text: openAs == "customer" ? String(localized: "Toucher une vente ouvre tout l'historique du client.") : String(localized: "Toucher une vente affiche le détail de la transaction."))

                SettingsSectionTitle(title: String(localized: "Données"))
                SettingsCard {
                    SettingsToggleRow(icon: "hammer.fill", title: String(localized: "Inclure les achats sandbox"),
                                      isOn: Binding(get: { push.prefs.sandbox }, set: { v in push.update { $0.sandbox = v } }))
                    SettingsRowDivider()
                    SettingsToggleRow(icon: "chart.bar.fill", title: String(localized: "Détail par business"), isOn: $perBusiness)
                    SettingsRowDivider()
                    SettingsToggleRow(icon: "iphone.radiowaves.left.and.right", title: String(localized: "Retours haptiques"), isOn: $haptics)
                }
                SettingsFootnote(text: String(localized: "Le détail par business s'affiche sous chaque graphique quand plusieurs business sont suivis."))

                SettingsSectionTitle(title: String(localized: "Finances"))
                SettingsCard {
                    SettingsToggleRow(icon: "percent", title: String(localized: "Retirer les frais Apple et Stripe"), isOn: $net)
                    SettingsRowDivider()
                    NavigationLink {
                        ScrollView { FeesPage().padding(16) }
                            .background(MMColor.bg.ignoresSafeArea())
                            .navigationTitle("Frais et virements").navigationBarTitleDisplayMode(.inline)
                            .toolbar(.visible, for: .navigationBar)
                    } label: {
                        SettingsRow(icon: "building.columns.fill", title: String(localized: "Frais et virements"))
                    }.settingsRowButton()
                }
                SettingsFootnote(text: net ? String(localized: "Toute l'app affiche ce qui te revient, une fois retiré ce que gardent Apple et Stripe.")
                                          : String(localized: "Toute l'app affiche ce que tes clients ont payé."))

                SettingsSectionTitle(title: String(localized: "Assistance"))
                SettingsCard {
                    if HomeTutorial.shared.isAvailable {
                        Button { dismiss(); HomeTutorial.shared.requestReplay() } label: { SettingsRow(icon: "hand.tap.fill", title: String(localized: "Revoir le tutoriel")) }.settingsRowButton()
                        SettingsRowDivider()
                    }
                    Button { showFeedback = true } label: { SettingsRow(icon: "bubble.left.and.text.bubble.right.fill", title: String(localized: "Donner mon avis")) }.settingsRowButton()
                    SettingsRowDivider()
                    Button { requestReview() } label: { SettingsRow(icon: "star.fill", title: String(localized: "Noter l'app"), trailing: .external) }.settingsRowButton()
                }
                .padding(.bottom, 14)
                SettingsCard {
                    link("Aide et contact", "lifepreserver.fill", "https://usemoneymaker.com/support")
                    SettingsRowDivider()
                    link("Conditions d'utilisation", "doc.text.fill", "https://usemoneymaker.com/terms")
                    SettingsRowDivider()
                    link("Confidentialité", "hand.raised.fill", "https://usemoneymaker.com/privacy")
                }

                VStack(spacing: 14) {
                    SettingsDestructiveButton(title: String(localized: "Se déconnecter"), icon: "rectangle.portrait.and.arrow.right") {
                        dismiss(); store.signOut()
                    }
                    Button { if store.isDemo { showDemoInfo = true } else { confirmDelete = true } } label: {
                        Text((deleting ? "Suppression…" : store.isDemo ? "Quitter la démo" : "Supprimer mon compte") as LocalizedStringKey).font(V2Font.system(size: 14)).foregroundStyle(SettingsTheme.valueTint)
                    }
                    .disabled(deleting)
                }
                .padding(.top, 28)

                SettingsVersionFooter(suffix: "")
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Fermer")
                }
            }
            .sheet(isPresented: $showFeedback) { FeedbackSheet(client: store.client) }
            .alert("Langue modifiée", isPresented: $languageChanged) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("La langue sera appliquée au prochain lancement de l'app.")
            }
            .task { await push.refreshAuthorization() }
            .onChange(of: currency) { _, _ in store.currencyChanged() }
            .onChange(of: net) { _, _ in store.feesChanged() }
            .mmSettingFeedback(currency)
            .mmSettingFeedback(utc)
            .mmSettingFeedback(openAs)
            .mmSettingFeedback(perBusiness)
            .mmSettingFeedback(themeRaw)
            .animation(MMMotion.snappy, value: currency)
            .animation(MMMotion.snappy, value: utc)
            .animation(MMMotion.snappy, value: openAs)
            .animation(MMMotion.snappy, value: perBusiness)
            .onChange(of: push.prefs.sandbox) { _, _ in Task { await store.refresh() } }
        }
        .presentationBackground(MMColor.bg)
        .presentationDragIndicator(.visible)
        .alert("Supprimer ton compte ?", isPresented: $confirmDelete) {
            Button("Supprimer définitivement", role: .destructive) {
                deleting = true
                Task {
                    struct R: Decodable { let ok: Bool }
                    do {
                        let r: R = try await store.client.send("DELETE", "account", body: ["confirm": "SUPPRIMER"])
                        deleting = false
                        if r.ok { dismiss(); store.signOut() } else { deleteError = String(localized: "La suppression a échoué, réessaie.") }
                    } catch {
                        deleting = false
                        // Message du serveur (démo en lecture seule, rôle…) ou motif réseau (hors ligne).
                        deleteError = error.localizedDescription
                    }
                }
            }
            Button("Annuler", role: .cancel) {}
        } message: {
            Text("Ton compte, tes jetons et les business dont tu es le seul membre (données de ventes, clés, réglages) seront supprimés. C'est irréversible.")
        }
        .alert("Suppression impossible", isPresented: Binding(get: { deleteError != nil }, set: { if !$0 { deleteError = nil } })) {
            Button("OK", role: .cancel) { deleteError = nil }
        } message: {
            Text(deleteError ?? "")
        }
        .alert("Mode démo", isPresented: $showDemoInfo) {
            Button("Se déconnecter de la démo", role: .destructive) { dismiss(); store.signOut() }
            Button("Annuler", role: .cancel) {}
        } message: {
            Text("La démo n'a pas de compte à supprimer. Pour en sortir, déconnecte-toi simplement de la démo.")
        }
    }

    /// Carte de compte : icône actuelle, niveau de maker et business suivis.
    private func account(_ lvl: (level: Int, points: Int, into: Int, next: Int)) -> some View {
        SettingsCard {
            NavigationLink { RewardsView() } label: {
                HStack(spacing: 14) {
                    Image("IconPreview-\(Rewards.icons.first { $0.alternateName == UIApplication.shared.alternateIconName }?.id ?? "Classic")")
                        .resizable().frame(width: 56, height: 56)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(Rewards.title(for: lvl.level)) · niveau \(lvl.level)").font(V2Font.system(size: 18, weight: .semibold)).foregroundStyle(MMColor.ink)
                        Text("\(store.overview?.projects.count ?? 0) business suivis · \(lvl.points) points")
                            .font(V2Font.system(size: 14)).foregroundStyle(SettingsTheme.valueTint)
                        GeometryReader { g in
                            Capsule().fill(MMColor.fg(0.08))
                                .overlay(alignment: .leading) {
                                    Capsule().fill(LinearGradient(colors: [RecoveryTileTheme.violetDeep, RecoveryTileTheme.violetBright], startPoint: .leading, endPoint: .trailing))
                                        .frame(width: max(4, g.size.width * Double(lvl.into) / Double(max(lvl.next, 1))))
                                }
                        }
                        .frame(height: 5).padding(.top, 2)
                    }
                    Image(systemName: "chevron.right").font(V2Font.system(size: 13, weight: .semibold)).foregroundStyle(SettingsTheme.chevronTint)
                }
                .padding(.horizontal, 16).padding(.vertical, 14)
                .contentShape(Rectangle())
            }
            .settingsRowButton()
        }
    }

    private var currentIconTitle: String {
        Rewards.icons.first { $0.alternateName == UIApplication.shared.alternateIconName }?.title ?? String(localized: "Classique")
    }

    private func link(_ title: LocalizedStringResource, _ icon: String, _ url: String) -> some View {
        Link(destination: URL(string: url)!) { SettingsRow(icon: icon, title: String(localized: title), trailing: .external) }
            .buttonStyle(SettingsRowPressStyle())
    }
}


// MARK: - MoneyMaker Pro (29 €, une fois, achat intégré)

struct BillingStatus: Codable, Equatable {
    var pro: Bool
    let ownedProjects: Int
    let freeProjects: Int
    let available: Bool
    var tester: Bool?
    /// Où Pro a été acheté (« stripe » pour le web, « app_store » pour l'iPhone) : le même compte est Pro partout.
    var sources: [String]?
    /// Identifiant passé à StoreKit : relie l'achat Apple à ce compte MoneyMaker.
    var appAccountToken: String?
}

extension MoneyMakerClient {
    func billing() async throws -> BillingStatus { try await get("billing") }
    /// Testeurs seulement : bascule son propre compte en Pro ou en gratuit.
    func setTesterPro(_ pro: Bool) async throws -> BillingStatus { try await send("POST", "billing/tester-pro", body: ["pro": pro]) }
}

/// Licence Pro dans les Réglages : statut (en cache, affiché tout de suite) et paywall.
struct ProSettingsSection: View {
    @EnvironmentObject var store: Store
    @Environment(\.scenePhase) private var phase
    @ObservedObject private var paywall = ProPaywall.shared
    /// Les Réglages sont déjà en plein écran : le paywall de la racine ne peut pas s'ouvrir par-dessus.
    @State private var showPaywall = false

    var body: some View {
        if ProPaywall.freeLaunch {
            SettingsSectionTitle(title: "MoneyMaker")
            SettingsCard {
                SettingsRow(icon: "gift.fill", title: String(localized: "Gratuit pendant le lancement : business illimités"), trailing: .none)
            }
            SettingsFootnote(text: String(localized: "Pendant le lancement, tout MoneyMaker est gratuit : business illimités et toutes les fonctions."))
        } else {
            proSections
        }
    }

    @ViewBuilder private var proSections: some View {
        if let status = paywall.status, status.tester == true {
            SettingsSectionTitle(title: String(localized: "Mode test"))
            SettingsCard {
                Toggle(isOn: Binding(get: { status.pro }, set: { v in paywall.setTesterPro(v, client: store.client) })) {
                    HStack(spacing: 14) {
                        Image(systemName: "crown.fill").foregroundStyle(ProPaywallTheme.violetBright).frame(width: 22)
                        Text(status.pro ? "Compte en Pro" : "Compte en gratuit").font(MMFont.system(15))
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 9)
                .sensoryFeedback(.selection, trigger: status.pro)
            }
            SettingsFootnote(text: String(localized: "Visible seulement pour les testeurs : passe ton compte en gratuit pour voir le paywall et la limite d'un business."))
        }
        if let status = paywall.status, status.pro || status.available {
            SettingsSectionTitle(title: "MoneyMaker Pro")
            SettingsCard {
                if status.pro {
                    SettingsRow(icon: "checkmark.seal.fill", title: String(localized: "Pro à vie"), trailing: .status(String(localized: "Actif")))
                } else {
                    Button { showPaywall = true } label: {
                        SettingsRow(icon: "crown.fill", title: String(localized: "Business illimités"),
                                    trailing: .badge(String(localized: "\(paywall.priceText) À VIE"), ProPaywallTheme.violetBright))
                    }.settingsRowButton()
                }
            }
            SettingsFootnote(text: status.pro
                ? String(localized: "Pro est lié à ton compte MoneyMaker : tous tes business sont débloqués, pour toujours, dans l'app comme sur le web.")
                : String(localized: "Le plan gratuit inclut \(status.freeProjects) business. Paiement unique, sans abonnement."))
        }
        Color.clear.frame(height: 0)
            .fullScreenCover(isPresented: $showPaywall) { ProPaywallView().environmentObject(store) }
            // Lien moneymaker://pro reçu pendant que les Réglages sont ouverts : c'est eux qui l'affichent.
            .onChange(of: paywall.isPresented) { _, v in if v { paywall.isPresented = false; showPaywall = true } }
            .task { await paywall.refresh(client: store.client) }
            .onChange(of: phase) { _, p in if p == .active { Task { await paywall.refresh(client: store.client) } } }
    }
}

struct IdentifiableURL: Identifiable { let url: URL; var id: String { url.absoluteString } }

/// Page web (conditions, confidentialité) affichée dans l'app.
struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ vc: SFSafariViewController, context: Context) {}
}
