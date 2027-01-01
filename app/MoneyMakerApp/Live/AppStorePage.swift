//
//  AppStorePage.swift
//  MoneyMaker — page App Store d'une app, reproduite d'après la maquette vidéo d'Amine (1er janv. 2027).
//
//  Planète bleu-gris qui se dévoile quand on tire la page, classements du moment, meilleures places sur
//  30 jours (iOS et Mac), score, note relue en direct chez Apple, alertes. Cotes relevées sur la vidéo
//  (iPhone 16 Pro Max, 440 pt de large). Toujours sombre, comme la maquette.
//

import SwiftUI
import Charts

// MARK: - Cotes et couleurs de la maquette

private enum Sheet {
    static let blue = Color(red: 0.43, green: 0.60, blue: 0.68)
    static let card = Color.white.opacity(0.113)
    static let border = Color.white.opacity(0.055)
    static let line = Color.white.opacity(0.075)
    static let pill = Color.white.opacity(0.065)
    static let grey = Color(white: 0.56)
    static let dim = Color(white: 0.44)
    static let green = Color(red: 0.314, green: 0.71, blue: 0.283)
    static let bar = Color(red: 0.208, green: 0.204, blue: 0.224)
    static let star = Color(red: 0.898, green: 0.663, blue: 0.216)
    static let skeleton = Color(red: 0.227, green: 0.224, blue: 0.235)
    static let skeleton2 = Color(red: 0.184, green: 0.18, blue: 0.192)
    static let gap: CGFloat = 27
    static let row: CGFloat = 60.3
    static let cut: CGFloat = 52   // début du texte et des filets, depuis le bord intérieur de la carte

    static func font(_ size: CGFloat, _ weight: Font.Weight = .medium) -> Font { .system(size: size, weight: weight) }
}

private struct SheetCard<Content: View>: View {
    var radius: CGFloat = 30
    @ViewBuilder var content: () -> Content
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        VStack(alignment: .leading, spacing: 0, content: content)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Sheet.card, in: shape)
            .overlay { shape.strokeBorder(Sheet.border, lineWidth: 1) }
    }
}

private struct ProBadge: View {
    var body: some View {
        Text(verbatim: "PRO").font(Sheet.font(11, .bold)).tracking(0.5)
            .foregroundStyle(Color(red: 0.08, green: 0.72, blue: 0.29))
            .padding(.horizontal, 7).padding(.vertical, 3.5)
            .background(Color(red: 0.08, green: 0.72, blue: 0.29).opacity(0.14), in: Capsule())
    }
}

// MARK: - Données de la page

/// Une place dans un pays : actuelle (avec son mouvement) ou meilleure des 30 derniers jours (avec sa date).
private struct RankLine: Identifiable, Hashable {
    let cc: String
    let rank: Int
    var delta: Int? = nil
    var at: Date? = nil
    var id: String { cc }
}

private struct SheetData {
    var now: [RankLine] = []
    var nowIsMac = false
    var iosBest: [RankLine] = []
    var macBest: [RankLine] = []
    var countries30 = 0
    var score = 0.0
    var timeline: [(day: Date, count: Int)] = []

    init(_ ranks: [AppRank], rating: Double?, ratingCount: Int) {
        let ios = Self.current(ranks.filter { $0.platform == nil }), mac = Self.current(ranks.filter { $0.platform == "mac" })
        nowIsMac = ios.isEmpty && !mac.isEmpty
        now = nowIsMac ? mac : ios
        iosBest = Self.best(ranks.filter { $0.platform == nil })
        macBest = Self.best(ranks.filter { $0.platform == "mac" })
        countries30 = Set((iosBest + macBest).map(\.cc)).count
        var days: [Date: Set<String>] = [:]
        for r in ranks { for p in r.daily ?? r.history ?? [] where p.r != nil {
            days[Calendar.current.startOfDay(for: Date(timeIntervalSince1970: p.t / 1000)), default: []].insert(r.cc)
        } }
        timeline = days.map { (day: $0.key, count: $0.value.count) }.sorted { $0.day < $1.day }

        // Score sur 100 : présence actuelle (80), régularité sur 30 jours (12), confiance des notes (8).
        let presence = (Dictionary(grouping: ios + mac, by: \.cc).values.compactMap { $0.map(\.rank).min() }).reduce(0.0) { $0 + Double(101 - min(100, $1)) / 100 }
        let trust = (rating ?? 0) / 5 * min(1, log10(1 + Double(ratingCount)) / 4)
        score = 80 * (1 - exp(-presence * 3 / 80)) + 12 * (1 - exp(-Double(countries30) / 10)) + 8 * trust
    }

    private static func current(_ ranks: [AppRank]) -> [RankLine] {
        Dictionary(grouping: ranks.filter { $0.rank != nil }, by: \.cc).values.compactMap { list in
            guard let r = list.min(by: { $0.rank! < $1.rank! }), let now = r.rank else { return nil }
            // Mouvement : dernière place différente, si le changement date de moins de 48 h.
            let limit = (Date().timeIntervalSince1970 - 172_800) * 1000
            var delta: Int?
            if let pts = r.history, let i = pts.lastIndex(where: { $0.r != now }), let old = pts[i].r, i + 1 < pts.count, pts[i + 1].t > limit { delta = now - old }
            return RankLine(cc: r.cc, rank: now, delta: delta)
        }.sorted { ($0.rank, $0.cc) < ($1.rank, $1.cc) }
    }

    private static func best(_ ranks: [AppRank]) -> [RankLine] {
        let limit = (Date().timeIntervalSince1970 - 30 * 86_400) * 1000
        return Dictionary(grouping: ranks, by: \.cc).compactMap { cc, list in
            let pts = list.flatMap { $0.daily ?? $0.history ?? [] }.filter { $0.r != nil && $0.t >= limit }
            guard let top = pts.compactMap(\.r).min(), let last = pts.filter({ $0.r == top }).map(\.t).max() else { return nil }
            return RankLine(cc: cc, rank: top, at: Date(timeIntervalSince1970: last / 1000))
        }.sorted { ($0.rank, $0.cc) < ($1.rank, $1.cc) }
    }
}

// MARK: - Page

struct AppStorePage: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let item: OwnedApp
    @State private var sheet: AppSheet?
    @State private var data: SheetData?
    /// Note relue chez Apple : la carte s'allume.
    @State private var fresh = false
    @State private var aboutScore = false
    @State private var confirmRemove = false
    @State private var removing = false
    @State private var error: String?
    @State private var order = RankOrder.up
    @State private var pinning = false
    @State private var pins: [String] = []
    @ObservedObject private var paywall = ProPaywall.shared
    @ObservedObject private var push = PushManager.shared

    /// Dernière fiche lue, pour revenir sur la page sans recharger.
    private static var cache: [String: AppSheet] = [:]

    private var locked: Bool { paywall.locksContent }
    private var name: String { item.store?.trackName ?? item.name }
    private var rating: Double? { sheet?.app?.rating ?? item.rating }
    private var ratingCount: Int { max(sheet?.app?.ratingCount ?? 0, sheet?.app == nil ? item.ratingCount : 0) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                hero
                storeLine.padding(.bottom, 9)
                header
                rankingTitle.padding(.top, 24).padding(.bottom, 14)
                ranking
                if let data, data.countries30 > 0 { history(data).padding(.top, Sheet.gap) }
                if let data, data.countries30 > 0 { scoreCard(data).padding(.top, Sheet.gap) }
                ratingCard.padding(.top, Sheet.gap)
                notifications.padding(.top, 27)
                if let at = sheet?.app?.rankedAt ?? item.app.rankedAt { updated(at).padding(.top, 18) }
                extras.padding(.top, 20)
            }
            .padding(.horizontal, 16).padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .ignoresSafeArea(edges: .top)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let url = item.link {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.disabled(data == nil)
                }
            }
        }
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .contentMargins(.bottom, MMTabBarMetrics.clearance, for: .scrollContent)
        .background { Self.backdrop.ignoresSafeArea() }
        .environment(\.colorScheme, .dark)
        .sheet(isPresented: $aboutScore) { AboutScore().preferredColorScheme(.dark) }
        .confirmationDialog("Retirer \(name) de tes apps ?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Retirer", role: .destructive) { Task { await remove() } }
            Button("Annuler", role: .cancel) {}
        } message: { Text("Ses classements, ses notes et ses alertes ne seront plus suivis. Tes ventes restent.") }
        .task { await load() }
        .onAppear { pins = UserDefaults.standard.stringArray(forKey: pinKey) ?? [] }
    }

    static var backdrop: some View {
        LinearGradient(stops: [.init(color: Color(red: 0.078, green: 0.110, blue: 0.125), location: 0), .init(color: Color(red: 0.034, green: 0.040, blue: 0.048), location: 0.2),
                               .init(color: .black, location: 0.46)], startPoint: .top, endPoint: .bottom)
            .background(.black)
    }

    // MARK: Planète

    /// Au repos, seul le bas de la planète dépasse du haut de l'écran. En tirant la page, elle descend, rétrécit
    /// et se montre en entier, étoiles comprises.
    private var hero: some View {
        Color.clear.frame(height: 222)
            .overlay(alignment: .top) {
                ZStack {
                    Stars3D().visualEffect { c, p in c.opacity(min(1, max(0, p.frame(in: .scrollView).minY + 253) / 160)) }
                    Circle().fill(RadialGradient(stops: [.init(color: Sheet.blue.opacity(0.20), location: 0.70), .init(color: Sheet.blue.opacity(0.05), location: 0.82), .init(color: .clear, location: 1)],
                                                 center: .center, startRadius: 0, endRadius: 300))
                        .frame(width: 600, height: 600)
                    GlobeView(spots: [], style: .app).frame(width: 506, height: 506)
                }
                .frame(width: 506, height: 506)
                .offset(y: 28 - 253)
                .opacity(data == nil ? 0.2 : 1).animation(.easeInOut(duration: 1.1), value: data == nil)
                .visualEffect { content, proxy in
                    let pull = max(0, proxy.frame(in: .scrollView).minY)
                    let scale = max(294, 435 - 0.55 * pull) / 435
                    // Le centre suit la même courbe que la maquette : vite au début, puis retenu.
                    let center = 400 * (1 - exp(-pull / 240))
                    return content.scaleEffect(scale, anchor: UnitPoint(x: 0.5, y: 28 / 506)).offset(y: center - pull)
                }
            }
    }

    private var storeLine: some View {
        HStack(spacing: 0) {
            if let price = item.store?.formattedPrice {
                Circle().fill(Sheet.blue).frame(width: 8, height: 8).padding(.trailing, 8)
                Text(price)
            }
            Spacer()
            if let url = item.link {
                Link(destination: url) {
                    HStack(spacing: 8) { Text("Ouvrir dans l'App Store"); Image(systemName: "arrow.up.right").font(Sheet.font(14)) }
                }
            }
        }
        .font(Sheet.font(15)).foregroundStyle(Sheet.blue)
        .padding(.leading, 18).padding(.trailing, 20)
    }

    private var header: some View {
        SheetCard {
            HStack(spacing: 0) {
                AppLogo(item: item, size: 64)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(Sheet.font(17, .semibold)).foregroundStyle(.white).lineLimit(2).lineSpacing(0)
                    if let d = item.developer { Text(d).font(Sheet.font(15)).foregroundStyle(Sheet.grey).lineLimit(1) }
                }
                .padding(.leading, 14)
                Spacer(minLength: 10)
                Rectangle().fill(.white.opacity(0.11)).frame(width: 1, height: 72)
                VStack(spacing: 4) {
                    Text("\(data?.now.count ?? 0)").font(Sheet.font(17, .semibold)).foregroundStyle(.white)
                        .contentTransition(.numericText()).frame(width: 36, height: 36)
                        .background(Sheet.pill, in: Circle())
                    Text("Pays classés").font(Sheet.font(12)).foregroundStyle(Sheet.grey).multilineTextAlignment(.center).lineLimit(1).minimumScaleFactor(0.8)
                }
                .frame(width: 92).padding(.leading, 8)
            }
            .padding(.leading, 18).padding(.trailing, 10).frame(height: 108)
        }
    }

    // MARK: Classements du moment

    private var rankingTitle: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("MEILLEURS CLASSEMENTS").font(Sheet.font(13, .bold)).tracking(0.9).foregroundStyle(.white)
                Text(data == nil ? "Classements App Store" : data!.nowIsMac ? "Classements Mac" : "Classements iOS")
                    .font(Sheet.font(12)).foregroundStyle(Sheet.grey).contentTransition(.opacity)
            }
            Spacer(minLength: 8)
            sortBar
        }
        .padding(.leading, 14).padding(.trailing, 10)
    }

    private var sortBar: some View {
        let active = !locked && !(data?.now.isEmpty ?? true)
        return HStack(spacing: 2) {
            HStack(spacing: 5) { Image(systemName: "list.number").font(Sheet.font(12)); Text("Rang").font(Sheet.font(12.5)) }.padding(.leading, 14).padding(.trailing, 10)
            sortButton("arrow.up", on: order == .up) { order = .up }
            sortButton("arrow.down", on: order == .down) { order = .down }
            sortButton("pin.fill", on: pinning) { pinning.toggle() }
        }
        .foregroundStyle(.white.opacity(active ? 0.85 : 0.16))
        .padding(.trailing, 3).frame(height: 33)
        .background(.white.opacity(active ? 0.085 : 0.062), in: Capsule())
        .disabled(!active)
        .overlay { if locked { Button { paywall.isPresented = true } label: { Color.clear.contentShape(Capsule()) }.buttonStyle(.plain).accessibilityLabel("Trier") } }
    }

    private func sortButton(_ icon: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(.smooth(duration: 0.3)) { action() } } label: {
            Image(systemName: icon).font(Sheet.font(12.5, .semibold)).frame(width: 28, height: 28)
                .background(.white.opacity(on ? 0.12 : 0), in: Circle()).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func sorted(_ lines: [RankLine]) -> [RankLine] {
        let list = order == .up ? lines : lines.reversed()
        return list.filter { pins.contains($0.cc) } + list.filter { !pins.contains($0.cc) }
    }

    private var ranking: some View {
        SheetCard {
            if let data {
                if data.now.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Pas dans un top en ce moment").font(Sheet.font(15, .semibold)).foregroundStyle(.white)
                        Text("Tous les pays sont vérifiés en continu. Tu es prévenu dès que l'app entre dans un top 100.")
                            .font(Sheet.font(14)).foregroundStyle(Sheet.grey)
                    }
                    .padding(18)
                } else {
                    let lines = sorted(data.now)
                    lineList(Array(lines.prefix(5)), total: lines.count, pinnable: true)
                    if lines.count > 3 || locked {
                        footer(String(localized: "Voir les \(lines.count) pays"), destination: .now)
                    }
                }
            } else {
                ForEach(0..<7, id: \.self) { i in SkeletonRow(index: i, last: i == 6) }
            }
        }
    }

    /// Trois lignes nettes, puis deux qui s'estompent vers « Voir les N pays ». Sans Pro, les deux dernières sont masquées.
    @ViewBuilder
    private func lineList(_ lines: [RankLine], total: Int, pinnable: Bool = false) -> some View {
        ForEach(Array(lines.enumerated()), id: \.element.id) { i, l in
            Group {
                if i >= 3, locked {
                    SkeletonRow(index: i - 3, last: false)
                } else {
                    RankRow(line: l, last: i == lines.count - 1 && i < 3 && total <= 3, pinned: pinnable && pins.contains(l.cc), pinning: pinnable && pinning) { toggle(l.cc) }
                }
            }
            .opacity(i < 3 || total <= 3 ? 1 : i == 3 ? 0.5 : 0.2)
        }
    }

    private enum Destination { case now, history }

    private func footer(_ title: String, destination: Destination) -> some View {
        Group {
            if locked {
                Button { paywall.isPresented = true } label: { footerLabel(title) }
            } else {
                NavigationLink {
                    AppRegionsPage(name: name, title: destination == .now ? String(localized: "Classements du moment") : String(localized: "Meilleures places sur 30 jours"), sections: destination == .now
                        ? [(data?.nowIsMac == true ? String(localized: "CLASSEMENTS MAC") : String(localized: "CLASSEMENTS IOS"), sorted(data?.now ?? []))]
                        : [(String(localized: "CLASSEMENTS IOS"), data?.iosBest ?? []), (String(localized: "CLASSEMENTS MAC"), data?.macBest ?? [])],
                        timeline: destination == .history ? data?.timeline ?? [] : [])
                } label: { footerLabel(title) }
            }
        }
        .buttonStyle(MMPressStyle())
    }

    private func footerLabel(_ title: String) -> some View {
        HStack(spacing: 9) {
            Text(title).font(Sheet.font(15)).foregroundStyle(.white)
            if locked { ProBadge() }
            Spacer()
            Image(systemName: "chevron.right").font(Sheet.font(14, .semibold)).foregroundStyle(Color(white: 0.62))
        }
        .padding(.horizontal, 18).frame(height: 56).contentShape(Rectangle())
    }

    // MARK: Historique

    private func history(_ d: SheetData) -> some View {
        let ios = Array(d.iosBest.prefix(d.macBest.isEmpty ? 5 : 2)), mac = Array(d.macBest.prefix(d.iosBest.isEmpty ? 5 : 3))
        return SheetCard {
            VStack(alignment: .leading, spacing: 7) {
                Text("HISTORIQUE ET MEILLEURES PLACES").font(Sheet.font(12, .semibold)).tracking(1).foregroundStyle(Sheet.grey).padding(.leading, 2)
                Text("Sur les 30 derniers jours,\nclassée dans \(d.countries30) pays.").font(Sheet.font(20, .semibold)).foregroundStyle(.white).lineSpacing(1)
            }
            .padding(.horizontal, 20).padding(.top, 21).padding(.bottom, 22)
            if !ios.isEmpty { groupTitle("CLASSEMENTS IOS"); lineList(ios, total: d.countries30) }
            if !mac.isEmpty { groupTitle("CLASSEMENTS MAC").padding(.top, ios.isEmpty ? 0 : 17); lineList(mac, total: d.countries30) }
            if locked, !mac.isEmpty || ios.count <= 3 { SkeletonRow(index: 0, last: false).opacity(0.7); SkeletonRow(index: 1, last: false).opacity(0.3) }
            footer(String(localized: "Voir les \(d.countries30) pays"), destination: .history).padding(.bottom, 10)
        }
    }

    private func groupTitle(_ t: LocalizedStringKey) -> some View {
        Text(t).font(Sheet.font(12, .semibold)).tracking(1).foregroundStyle(Sheet.grey).padding(.leading, 20).padding(.bottom, 4)
    }

    // MARK: Score

    private func scoreCard(_ d: SheetData) -> some View {
        SheetCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    Text("Score").font(Sheet.font(15)).foregroundStyle(.white)
                    Button { aboutScore = true } label: {
                        Image(systemName: "info.circle").font(Sheet.font(12.5)).foregroundStyle(Sheet.grey).frame(width: 32, height: 32).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).padding(-10).accessibilityLabel("À propos du score")
                    Spacer()
                    Text(d.score.formatted(.number.precision(.fractionLength(1)))).font(Sheet.font(20, .semibold)).foregroundStyle(.white).contentTransition(.numericText())
                }
                .frame(height: 24)
                HStack(spacing: 3) {
                    ForEach(0..<20, id: \.self) { i in
                        RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Double(i) * 5 < d.score ? Sheet.green : Sheet.bar).frame(height: 28)
                    }
                }
                .padding(.top, 15)
                Text(d.score < 10 ? "Présence naissante" : d.score < 30 ? "Portée qui s'élargit" : d.score < 60 ? "Présence solide" : "Présence mondiale")
                    .font(Sheet.font(12)).foregroundStyle(Sheet.grey).padding(.top, 15)
            }
            .padding(.horizontal, 18).padding(.top, 19).padding(.bottom, 18)
        }
    }

    // MARK: Note

    @ViewBuilder
    private var ratingCard: some View {
        if data == nil {
            HStack(spacing: 11) {
                ProgressView().controlSize(.small)
                Text("Vérification des notes App Store…").font(Sheet.font(13))
                Spacer()
            }
            .foregroundStyle(Sheet.dim).padding(.horizontal, 17).frame(height: 42)
            .background(.white.opacity(0.055), in: Capsule()).opacity(0.75)
        } else {
            SheetCard(radius: fresh ? 30 : 25) {
                HStack(spacing: 19) {
                    Text(rating.map { $0.formatted(.number.precision(.fractionLength(1))) } ?? "–").font(Sheet.font(37, .bold)).foregroundStyle(.white).contentTransition(.numericText())
                    VStack(alignment: .leading, spacing: 4) {
                        RatingStars(value: rating ?? 0)
                        Text(ratingCount > 0 ? "Basé sur \(ratingCount) notes" : "Pas encore de notes").font(Sheet.font(12)).foregroundStyle(Sheet.grey).contentTransition(.numericText())
                    }
                    Spacer()
                    if !fresh { ProgressView().controlSize(.small).tint(Sheet.dim) }
                }
                .padding(.horizontal, 19).frame(height: fresh ? 80 : 70)
                if fresh {
                    Rectangle().fill(Sheet.line).frame(height: 1).padding(.horizontal, 18)
                    NavigationLink { AppReviewsView(name: name, reviews: sheet?.reviews ?? [], ratings: sheet?.ratings ?? []) } label: {
                        HStack(spacing: 11) {
                            Image(systemName: "text.bubble.fill").font(Sheet.font(15)).foregroundStyle(Sheet.grey)
                            Text("\(sheet?.reviews.count ?? 0) avis écrits").font(Sheet.font(15)).foregroundStyle(.white)
                            Spacer()
                            Image(systemName: "chevron.right").font(Sheet.font(14, .semibold)).foregroundStyle(Color(white: 0.62))
                        }
                        .padding(.horizontal, 20).frame(height: 54).contentShape(Rectangle())
                    }
                    .buttonStyle(MMPressStyle())
                }
            }
            .opacity(fresh ? 1 : 0.55)
        }
    }

    // MARK: Alertes

    private var notifications: some View {
        VStack(alignment: .leading, spacing: 13) {
            Text("NOTIFICATIONS").font(Sheet.font(13, .bold)).tracking(0.9).foregroundStyle(.white).padding(.leading, 14)
            SheetCard {
                VStack(alignment: .leading, spacing: 7) {
                    Text("Alertes de classement").font(Sheet.font(17, .semibold)).foregroundStyle(.white)
                    Text(locked ? "Les alertes sont en pause : l'app est classée dans \(data?.now.count ?? 0) pays. Débloque PRO pour continuer à les recevoir."
                         : "Une notification dès que l'app entre dans le top d'un nouveau pays, y revient, ou atteint un top 10.")
                        .font(Sheet.font(15)).foregroundStyle(Sheet.dim).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 18).padding(.top, 17).padding(.bottom, 16)
                Rectangle().fill(Sheet.line).frame(height: 1).padding(.leading, 18)
                if locked {
                    Button { paywall.isPresented = true } label: { footerLabel(String(localized: "Continuer à recevoir les alertes")) }.buttonStyle(MMPressStyle())
                } else {
                    alertToggle("Alertes de classement", get: { $0.rankings }) { $0.rankings = $1 }
                    Rectangle().fill(Sheet.line).frame(height: 1).padding(.leading, 18)
                    alertToggle("Nouvelles notes et avis", get: { $0.ratings }) { $0.ratings = $1 }
                }
            }
        }
    }

    private func alertToggle(_ title: LocalizedStringKey, get: @escaping (PushPrefs) -> Bool, set: @escaping (inout PushPrefs, Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { get(push.prefs) }, set: { v in push.update { set(&$0, v) } })) {
            Text(title).font(Sheet.font(15)).foregroundStyle(.white)
        }
        .tint(Sheet.green).padding(.horizontal, 18).frame(height: 56)
    }

    private func updated(_ at: Double) -> some View {
        let d = Date(timeIntervalSince1970: at / 1000)
        return Text("Mis à jour le \(d.formatted(.dateTime.day().month(.abbreviated).year())) à \(d.formatted(date: .omitted, time: .shortened)).")
            .font(Sheet.font(12)).foregroundStyle(Sheet.dim).frame(maxWidth: .infinity)
    }

    // MARK: Bas de page

    @ViewBuilder
    private var extras: some View {
        VStack(spacing: 12) {
            if let p = item.project, item.app.own != false {
                NavigationLink { AppActivityPage(project: p) } label: { bottomButton("chart.line.uptrend.xyaxis", "Conversion et activité") }.buttonStyle(MMPressStyle())
            }
            if item.project != nil {
                Button { confirmRemove = true } label: { bottomButton("trash", "Retirer de mes apps") }.buttonStyle(MMPressStyle()).disabled(removing)
            }
            if let error { Text(error).font(Sheet.font(12)).foregroundStyle(MMColor.red) }
        }
    }

    private func bottomButton(_ icon: String, _ title: LocalizedStringKey) -> some View {
        HStack(spacing: 9) { Image(systemName: icon).font(Sheet.font(16)); Text(title).font(Sheet.font(17)) }
            .foregroundStyle(Sheet.grey).frame(maxWidth: .infinity).frame(height: 54)
            .background(Sheet.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Sheet.border, lineWidth: 1) }
    }

    // MARK: Actions

    private var pinKey: String { "mm.app.pins.\(item.app.appId)" }
    private func toggle(_ cc: String) {
        withAnimation(.smooth(duration: 0.35)) {
            if let i = pins.firstIndex(of: cc) { pins.remove(at: i) } else { pins.append(cc) }
        }
        UserDefaults.standard.set(pins, forKey: pinKey)
    }

    private func remove() async {
        guard let p = item.project else { return }
        removing = true; error = nil
        do {
            try await store.client.untrackApp(projectId: p.projectId, appId: item.app.appId)
            Self.cache[item.app.appId] = nil
            NotificationCenter.default.post(name: .mmTrackedAppsChanged, object: nil)
            dismiss()
        } catch { self.error = error.localizedDescription }
        removing = false
    }

    private func show(_ s: AppSheet, live: Bool) {
        Self.cache[item.app.appId] = s
        let d = SheetData(s.ranks, rating: s.app?.rating ?? item.rating, ratingCount: s.app?.ratingCount ?? item.ratingCount)
        withAnimation(.smooth(duration: 0.45)) { sheet = s; data = d; if live { fresh = true } }
    }

    private func load() async {
        let id = item.app.appId, client = store.client
        if let known = Self.cache[id] { show(known, live: true) }
        else if let first = try? await client.appSheet(appId: id) { show(first, live: false) }
        // Relecture chez Apple à l'ouverture, puis toutes les 5 minutes tant que la page reste ouverte.
        while !Task.isCancelled {
            if let s = try? await client.appSheet(appId: id, live: true) {
                show(s, live: true)
                // Premier passage sur une app : le serveur parcourt les pays, on revient vite.
                try? await Task.sleep(for: .seconds(s.scanning || s.ranks.isEmpty ? 25 : 300))
            } else {
                // Réseau coupé : on garde ce qu'on a, sans laisser la roue tourner.
                if data == nil { show(AppSheet(scanning: false, ranks: [], ratings: [], reviews: []), live: true) } else { withAnimation { fresh = true } }
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }
}

private enum RankOrder { case up, down }

extension Notification.Name { static let mmTrackedAppsChanged = Notification.Name("mm.trackedAppsChanged") }

// MARK: - Lignes

private struct RankRow: View {
    let line: RankLine
    var last = false
    var pinned = false
    var pinning = false
    var onPin: () -> Void = {}

    var body: some View {
        HStack(spacing: 0) {
            FlatFlag(cc: line.cc).padding(.trailing, 16)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(GlobeData.name(line.cc)).font(Sheet.font(15)).foregroundStyle(.white).lineLimit(1)
                    if pinned, !pinning { Image(systemName: "pin.fill").font(Sheet.font(9)).foregroundStyle(Sheet.dim) }
                }
                if let at = line.at { Text(Self.when(at)).font(Sheet.font(12)).foregroundStyle(Sheet.grey) }
            }
            Spacer(minLength: 8)
            if pinning {
                Image(systemName: pinned ? "pin.fill" : "pin").font(Sheet.font(14)).foregroundStyle(pinned ? .white : Sheet.dim).padding(.trailing, 14)
            } else if let d = line.delta, d != 0 {
                HStack(spacing: 3) { Image(systemName: d > 0 ? "arrow.down" : "arrow.up").font(Sheet.font(12)); Text("\(abs(d))").font(Sheet.font(14, .regular)) }
                    .foregroundStyle(d > 0 ? Sheet.grey : Sheet.green).padding(.trailing, 13)
                    .accessibilityLabel(d > 0 ? "En baisse de \(d)" : "En hausse de \(-d)")
            }
            Text("\(line.rank)").font(Sheet.font(15, .regular)).foregroundStyle(.white).monospacedDigit().contentTransition(.numericText())
                .frame(width: 46, height: 33.5)
                .background(Sheet.pill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .padding(.horizontal, 18).frame(height: Sheet.row)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(Sheet.line).frame(height: 1).padding(.leading, 18 + Sheet.cut).padding(.trailing, 18) } }
        .contentShape(Rectangle())
        .modifier(TapIf(active: pinning, action: onPin))
        .accessibilityElement(children: .combine)
    }

    /// « Aujourd'hui », « Il y a 4 jours », puis la date.
    static func when(_ at: Date) -> String {
        let cal = Calendar.current
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: at), to: cal.startOfDay(for: .now)).day ?? 0
        guard days < 7 else { return at.formatted(.dateTime.day().month(.abbreviated).year()) }
        let f = RelativeDateTimeFormatter(); f.dateTimeStyle = .named; f.formattingContext = .beginningOfSentence
        return f.localizedString(from: DateComponents(day: -max(0, days)))
    }
}

private struct TapIf: ViewModifier {
    let active: Bool, action: () -> Void
    func body(content: Content) -> some View { if active { content.onTapGesture(perform: action) } else { content } }
}

private struct SkeletonRow: View {
    let index: Int
    let last: Bool
    private static let widths: [(CGFloat, CGFloat)] = [(108, 60), (92, 52), (120, 68), (100, 56), (84, 48), (112, 64), (96, 54)]
    var body: some View {
        let w = Self.widths[index % 7]
        HStack(spacing: 16) {
            RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Sheet.skeleton).frame(width: 36, height: 27)
            VStack(alignment: .leading, spacing: 4) {
                Capsule().fill(Sheet.skeleton).frame(width: w.0, height: 11)
                Capsule().fill(Sheet.skeleton2).frame(width: w.1, height: 7)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18).frame(height: Sheet.row)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(Sheet.line).frame(height: 1).padding(.leading, 18 + Sheet.cut).padding(.trailing, 18) } }
        .accessibilityHidden(true)
    }
}

private struct RatingStars: View {
    let value: Double
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<5, id: \.self) { i in
                let v = value - Double(i)
                Image(systemName: v >= 0.75 ? "star.fill" : v >= 0.25 ? "star.leadinghalf.filled" : "star")
            }
        }
        .font(Sheet.font(15)).foregroundStyle(Sheet.star)
        .accessibilityElement().accessibilityLabel("\(value.formatted(.number.precision(.fractionLength(1)))) sur 5")
    }
}

/// Quelques étoiles fixes autour de la planète.
private struct Stars3D: View {
    var body: some View {
        Canvas { ctx, size in
            for i in 0..<46 {
                func rnd(_ k: Double) -> Double { let v = sin(Double(i) * 12.9898 + k * 78.233) * 43758.5453; return v - v.rounded(.down) }
                let a = rnd(1) * 2 * .pi, r = 235 + rnd(2) * 150, s = 1 + rnd(3) * 1.8
                let p = CGPoint(x: size.width / 2 + cos(a) * r, y: size.height / 2 + sin(a) * r)
                ctx.fill(Path(ellipseIn: CGRect(x: p.x - s / 2, y: p.y - s / 2, width: s, height: s)), with: .color(.white.opacity(0.25 + rnd(4) * 0.6)))
            }
        }
        .frame(width: 800, height: 800).allowsHitTesting(false).accessibilityHidden(true)
    }
}

// MARK: - À propos du score

private struct AboutScore: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("À propos du score").font(Sheet.font(27, .bold)).foregroundStyle(.white)
                Spacer()
                Image(systemName: "sparkles").font(.system(size: 28)).foregroundStyle(.white)
            }
            Text("Le score est l'estimation MoneyMaker de la visibilité d'une app dans les classements de l'App Store. Il peut bouger nettement à chaque vérification.")
                .font(Sheet.font(16)).foregroundStyle(.white.opacity(0.55)).padding(.top, 12)
            VStack(alignment: .leading, spacing: 15) {
                point("Présence actuelle", "Plus l'app est classée en ce moment, dans beaucoup de pays et à de bonnes places, plus le score monte.")
                point("Historique des classements", "Les passages précédents et la régularité dans les tops soutiennent un peu le score.")
                point("Confiance des notes", "La note et le nombre d'avis ajoutent un petit signal de confiance quand ils existent.")
            }
            .padding(.top, 20)
            Spacer(minLength: 18)
            Button { dismiss() } label: {
                Text("Compris").font(Sheet.font(16, .semibold)).foregroundStyle(.black).frame(maxWidth: .infinity).frame(height: 44).background(.white, in: Capsule())
            }
            .buttonStyle(MMPressStyle())
        }
        .padding(.horizontal, 28).padding(.top, 42).padding(.bottom, 24)
        .presentationDetents([.height(560)]).presentationDragIndicator(.visible)
    }

    private func point(_ title: LocalizedStringKey, _ text: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 11) {
            Circle().fill(Color(red: 0.30, green: 0.85, blue: 0.39)).frame(width: 7, height: 7).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 2 }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Sheet.font(16, .semibold)).foregroundStyle(.white)
                Text(text).font(Sheet.font(14)).foregroundStyle(.white.opacity(0.45)).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// MARK: - Tous les pays

private struct AppRegionsPage: View {
    let name: String
    let title: String
    let sections: [(String, [RankLine])]
    var timeline: [(day: Date, count: Int)] = []

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                Text(title).font(Sheet.font(26, .bold)).foregroundStyle(.white)
                Text(name).font(Sheet.font(14)).foregroundStyle(Sheet.grey).padding(.top, 3).padding(.bottom, 20)
                if timeline.count > 1 {
                    SheetCard {
                        Text("Pays classés par jour").font(Sheet.font(15)).foregroundStyle(.white).padding([.top, .horizontal], 18)
                        Chart(timeline, id: \.day) { p in
                            AreaMark(x: .value("Jour", p.day), y: .value("Pays", p.count)).foregroundStyle(Sheet.green.opacity(0.15)).interpolationMethod(.monotone)
                            LineMark(x: .value("Jour", p.day), y: .value("Pays", p.count)).foregroundStyle(Sheet.green).interpolationMethod(.monotone)
                        }
                        .frame(height: 130).padding(18)
                    }
                    .padding(.bottom, Sheet.gap)
                }
                ForEach(sections.filter { !$0.1.isEmpty }, id: \.0) { s in
                    Text(s.0).font(Sheet.font(12, .semibold)).tracking(1).foregroundStyle(Sheet.grey).padding(.leading, 14).padding(.bottom, 12)
                    SheetCard { ForEach(Array(s.1.enumerated()), id: \.element.id) { i, l in RankRow(line: l, last: i == s.1.count - 1) } }
                        .padding(.bottom, Sheet.gap)
                }
            }
            .padding(.horizontal, 16).padding(.top, 8)
        }
        .scrollIndicators(.hidden)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar).toolbarColorScheme(.dark, for: .navigationBar)
        .contentMargins(.bottom, MMTabBarMetrics.clearance, for: .scrollContent)
        .background { AppStorePage.backdrop.ignoresSafeArea() }
        .environment(\.colorScheme, .dark)
    }
}

/// Conversion, paywall et activité : sortis de la fiche pour qu'elle reste identique à la maquette.
private struct AppActivityPage: View {
    let project: ProjectSummary
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                AppConversionSection(project: project).proLocked("Conversion et paywall")
                PosthogAppSection(project: project)
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 26)
        }
        .scrollIndicators(.hidden)
        .navigationTitle("Conversion et activité").navigationBarTitleDisplayMode(.inline)
        .mmPage()
    }
}

// MARK: - Avis

struct AppReviewsView: View {
    let name: String
    let reviews: [AppReview]
    var ratings: [AppRating] = []
    @State private var stars: Int?
    @State private var allCountries = false

    private var shown: [AppReview] { stars.map { s in reviews.filter { $0.rating == s } } ?? reviews }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                Text("Notes et avis").font(Sheet.font(26, .bold)).foregroundStyle(.white)
                Text(name).font(Sheet.font(14)).foregroundStyle(Sheet.grey).padding(.top, -8)
                if !ratings.isEmpty {
                    Text("NOTES PAR PAYS").font(Sheet.font(12, .semibold)).tracking(1).foregroundStyle(Sheet.grey).padding(.leading, 14).padding(.top, 8)
                    SheetCard {
                        let list = allCountries ? ratings : Array(ratings.prefix(5))
                        ForEach(Array(list.enumerated()), id: \.element.cc) { i, r in ratingRow(r, last: i == list.count - 1 && ratings.count <= 5) }
                        if ratings.count > 5 {
                            Button { withAnimation(.smooth) { allCountries.toggle() } } label: {
                                HStack {
                                    Text(allCountries ? "Réduire" : "Voir les \(ratings.count) pays").font(Sheet.font(15)).foregroundStyle(.white)
                                    Spacer()
                                    Image(systemName: allCountries ? "chevron.up" : "chevron.down").font(Sheet.font(13, .semibold)).foregroundStyle(Sheet.grey)
                                }
                                .padding(.horizontal, 18).frame(height: 56).contentShape(Rectangle())
                            }
                            .buttonStyle(MMPressStyle())
                        }
                    }
                }
                Text("AVIS ÉCRITS").font(Sheet.font(12, .semibold)).tracking(1).foregroundStyle(Sheet.grey).padding(.leading, 14).padding(.top, 12)
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        chip(String(localized: "Tous"), nil)
                        ForEach([5, 4, 3, 2, 1], id: \.self) { chip("\($0) ★", $0) }
                    }
                }
                .scrollIndicators(.hidden)
                .mmRail()
                if shown.isEmpty {
                    SheetCard { Text("Aucun avis pour l'instant.").font(Sheet.font(14)).foregroundStyle(Sheet.grey).padding(18) }
                }
                ForEach(shown) { card($0) }
            }
            .padding(.horizontal, 16).padding(.bottom, 26)
        }
        .scrollIndicators(.hidden)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar).toolbarColorScheme(.dark, for: .navigationBar)
        .contentMargins(.bottom, MMTabBarMetrics.clearance, for: .scrollContent)
        .background { AppStorePage.backdrop.ignoresSafeArea() }
        .environment(\.colorScheme, .dark)
    }

    private func ratingRow(_ r: AppRating, last: Bool) -> some View {
        HStack(spacing: 0) {
            FlatFlag(cc: r.cc).padding(.trailing, 16)
            VStack(alignment: .leading, spacing: 2) {
                Text(GlobeData.name(r.cc)).font(Sheet.font(15)).foregroundStyle(.white).lineLimit(1)
                Text("\(r.count) notes").font(Sheet.font(12)).foregroundStyle(Sheet.grey)
            }
            Spacer()
            RatingStars(value: r.average).scaleEffect(0.8, anchor: .trailing).padding(.trailing, 10)
            Text(r.average.formatted(.number.precision(.fractionLength(1)))).font(Sheet.font(15, .regular)).foregroundStyle(.white).monospacedDigit()
                .frame(width: 46, height: 33.5).background(Sheet.pill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .padding(.horizontal, 18).frame(height: Sheet.row)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(Sheet.line).frame(height: 1).padding(.leading, 18 + Sheet.cut).padding(.trailing, 18) } }
    }

    private func chip(_ title: String, _ value: Int?) -> some View {
        Button { withAnimation(.snappy) { stars = value } } label: {
            Text(title).font(Sheet.font(13))
                .foregroundStyle(stars == value ? .black : .white)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(stars == value ? Color.white : Sheet.card, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func card(_ r: AppReview) -> some View {
        SheetCard(radius: 25) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 10) {
                    RatingStars(value: Double(r.rating)).scaleEffect(0.85, anchor: .leading)
                    Spacer()
                    Text(RankRow.when(Date(timeIntervalSince1970: r.at / 1000))).font(Sheet.font(12)).foregroundStyle(Sheet.grey)
                    FlatFlag(cc: r.country, width: 24)
                }
                if !r.title.isEmpty { Text(r.title).font(Sheet.font(16, .semibold)).foregroundStyle(.white) }
                Text(r.content).font(Sheet.font(14, .regular)).foregroundStyle(.white.opacity(0.7)).fixedSize(horizontal: false, vertical: true)
                if !r.author.isEmpty { Text(r.author).font(Sheet.font(12)).foregroundStyle(Sheet.dim) }
            }
            .padding(17).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
