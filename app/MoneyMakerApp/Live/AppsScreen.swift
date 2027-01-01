//
//  AppsScreen.swift
//  MoneyMaker — liste des apps suivies sur l'App Store ; la fiche d'une app est dans AppStorePage.swift.
//

import SwiftUI

/// Fiche publique de l'App Store : complète ce que le serveur n'a pas encore (logo, nom, note).
struct StoreInfo: Codable, Hashable {
    let trackId: Int?
    let trackName: String?
    let artworkUrl512: String?
    let artistName: String?
    let averageUserRating: Double?
    let userRatingCount: Int?
    let formattedPrice: String?
    let trackViewUrl: String?

    static func fetch(_ appId: String) async -> StoreInfo? {
        struct R: Decodable { let results: [StoreInfo] }
        for country in MMLang.store == "us" ? ["us", "fr"] : [MMLang.store, "us"] {
            guard let url = URL(string: "https://itunes.apple.com/lookup?id=\(appId)&country=\(country)"),
                  let (data, _) = try? await URLSession.shared.data(from: url),
                  let info = try? JSONDecoder().decode(R.self, from: data).results.first else { continue }
            return info
        }
        return nil
    }

    static func search(_ term: String) async -> [StoreInfo] {
        struct R: Decodable { let results: [StoreInfo] }
        var q = URLComponents(string: "https://itunes.apple.com/search")!
        q.queryItems = [.init(name: "term", value: term), .init(name: "entity", value: "software"),
                        .init(name: "country", value: MMLang.store), .init(name: "limit", value: "25")]
        guard let url = q.url, let (data, _) = try? await URLSession.shared.data(from: url) else { return [] }
        return (try? JSONDecoder().decode(R.self, from: data).results) ?? []
    }
}

struct OwnedApp: Identifiable, Hashable {
    var project: ProjectSummary? = nil
    let app: TrackedAppSummary
    let store: StoreInfo?
    var id: String { app.appId }

    /// App trouvée par la recherche, hors de tes business.
    init?(found info: StoreInfo) {
        guard let id = info.trackId else { return nil }
        app = TrackedAppSummary(appId: String(id), name: info.trackName, icon: info.artworkUrl512, own: nil, rating: nil, ratingCount: nil,
                                countriesRanked: nil, bestRank: nil, topRankings: nil)
        store = info
    }
    init(project: ProjectSummary, app: TrackedAppSummary, store: StoreInfo?) {
        self.project = project; self.app = app; self.store = store
    }

    var name: String { app.name ?? store?.trackName ?? project?.name ?? app.appId }
    var icon: URL? { (app.icon ?? store?.artworkUrl512).flatMap(URL.init(string:)) }
    var developer: String? { app.developer ?? store?.artistName }
    var link: URL? { (app.url ?? store?.trackViewUrl).flatMap(URL.init(string:)) }
    var isOnStore: Bool { store != nil }
    /// Le serveur peut garder une note vide alors que l'App Store en a une.
    var rating: Double? { app.rating ?? store?.averageUserRating.flatMap { $0 > 0 ? $0 : nil } }
    var ratingCount: Int { max(app.ratingCount ?? 0, store?.userRatingCount ?? 0) }
}

/// Dernières recherches : un mot tapé, ou une app ouverte depuis les résultats.
private struct RecentSearch: Codable, Hashable {
    var term: String? = nil
    var app: StoreInfo? = nil

    private static let key = "mm.apps.recentSearches"
    static func load() -> [RecentSearch] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([RecentSearch].self, from: $0) } ?? []
    }
    static func save(_ list: [RecentSearch]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(list), forKey: key)
    }
}

struct AppLogo: View {
    let item: OwnedApp
    var size: CGFloat
    var body: some View {
        Group {
            if let url = item.icon {
                CachedImage(url: url) { ProjectIcon(project: item.project, size: size) }
            } else {
                ProjectIcon(project: item.project, size: size)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous))
    }
}

struct AppsScreen: View {
    @EnvironmentObject var store: Store
    @Binding var searchActive: Bool
    @State private var apps: [OwnedApp] = []
    @State private var loaded = false

    @State private var query = ""
    @State private var results: [OwnedApp] = []
    @State private var searching = false
    @State private var recents = RecentSearch.load()
    @FocusState private var searchFocused: Bool

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var isSearching: Bool { searchFocused || !trimmed.isEmpty }
    private var own: [OwnedApp] { apps.filter { $0.app.own != false } }
    private var untracked: [ProjectSummary] {
        (store.overview?.projects ?? []).filter { p in !apps.contains { $0.project?.projectId == p.projectId && $0.app.own != false } }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                // Même titre que Transactions. Barre de recherche retirée le 3 déc. 2026 (`searchBar`, réutilisable).
                Text("Mes apps").font(MMFont.system(22, .bold)).tracking(-0.4).frame(height: 44).padding(.top, 8).mmAppear(0)
                if !trimmed.isEmpty {
                    if searching && results.isEmpty {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    } else if results.isEmpty {
                        MMCard { Text("Aucune app trouvée.").font(MMFont.system(14)).foregroundStyle(MMColor.ink2) }
                    }
                    ForEach(results) { item in
                        link(item).simultaneousGesture(TapGesture().onEnded {
                            if let info = item.store { remember(RecentSearch(app: info)) }
                        })
                    }
                } else if searchFocused {
                    searchHome
                } else if !loaded {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                } else {
                    ForEach(own) { link($0) }
                    ForEach(untracked) { p in
                        MMCard(padding: 14, radius: 22) {
                            HStack(spacing: 12) {
                                ProjectIcon(project: p, size: 52)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(p.name).font(MMFont.system(16, .semibold)).lineLimit(1)
                                    Text("Aucune app App Store suivie").font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                                }
                                Spacer(minLength: 0)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 110)
        }
        .scrollIndicators(.hidden)
        .mmPage()
        .navigationDestination(for: OwnedApp.self) { AppStorePage(item: $0) }
        .scrollDismissesKeyboard(.interactively)
        .task(id: store.overview?.projects.map(\.projectId)) { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .mmTrackedAppsChanged)) { _ in Task { await load() } }
        .task(id: trimmed) { await runSearch() }
        .onChange(of: isSearching) { _, s in
            // Disparaît d'un coup, avant que le clavier ne monte ; revient en fondu.
            if s { searchActive = true } else { withAnimation(.easeOut(duration: 0.25)) { searchActive = false } }
        }
        .onAppear { searchActive = isSearching }
        .onDisappear { searchActive = false }
    }

    /// Barre touchée, rien de tapé : tes apps, puis tes dernières recherches.
    private var searchHome: some View {
        VStack(alignment: .leading, spacing: 22) {
            if !own.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    sectionTitle("Mes apps")
                    ForEach(own) { item in
                        NavigationLink(value: item) { compactRow(item) }.buttonStyle(MMPressStyle())
                    }
                }
            }
            if !recents.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        sectionTitle("Recherches récentes")
                        Spacer()
                        Button("Effacer") { recents = []; RecentSearch.save([]) }
                            .font(MMFont.system(13)).foregroundStyle(MMColor.ink3)
                    }
                    ForEach(recents, id: \.self) { recentRow($0) }
                }
            }
        }
        .padding(.top, 10)
    }

    private func sectionTitle(_ title: LocalizedStringKey) -> some View {
        Text(title).font(MMFont.system(13, .semibold)).foregroundStyle(MMColor.ink3).padding(.bottom, 4)
    }

    private func compactRow(_ item: OwnedApp) -> some View {
        HStack(spacing: 12) {
            AppLogo(item: item, size: 38)
            Text(item.name).font(MMFont.system(15)).foregroundStyle(MMColor.ink).lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 5).contentShape(Rectangle())
    }

    @ViewBuilder
    private func recentRow(_ recent: RecentSearch) -> some View {
        if let info = recent.app, let item = OwnedApp(found: info) {
            NavigationLink(value: item) { compactRow(item) }.buttonStyle(MMPressStyle())
        } else if let term = recent.term {
            Button { query = term } label: {
                HStack(spacing: 12) {
                    Image(systemName: "clock").font(.system(size: 15)).foregroundStyle(MMColor.ink3).frame(width: 38, height: 38)
                    Text(verbatim: term).font(MMFont.system(15)).foregroundStyle(MMColor.ink).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 5).contentShape(Rectangle())
            }
            .buttonStyle(MMPressStyle())
        }
    }

    private func remember(_ recent: RecentSearch) {
        var list = recents
        // Une même app garde une seule ligne, même si sa fiche a changé depuis.
        list.removeAll { $0 == recent || ($0.app != nil && $0.app?.trackId == recent.app?.trackId) }
        list.insert(recent, at: 0)
        recents = Array(list.prefix(8))
        RecentSearch.save(recents)
    }

    private var searchBar: some View {
        HStack(spacing: 12) {
            searchField
            if isSearching {
                Button("Annuler") { query = ""; searchFocused = false }
                    .font(MMFont.system(15)).foregroundStyle(MMColor.ink)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.2), value: isSearching)
    }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 15, weight: .medium)).foregroundStyle(MMColor.ink3)
            TextField("", text: $query, prompt: Text("Chercher une app de l'App Store").foregroundStyle(MMColor.ink3))
                .font(MMFont.system(15)).focused($searchFocused).submitLabel(.search).autocorrectionDisabled()
                .onSubmit { if !trimmed.isEmpty { remember(RecentSearch(term: trimmed)) } }
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(MMColor.ink3)
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 13)
        .mmGlass(in: Capsule())
    }

    private func runSearch() async {
        guard !trimmed.isEmpty else { results = []; searching = false; return }
        searching = true
        try? await Task.sleep(for: .milliseconds(350))
        if Task.isCancelled { return }
        let found = await StoreInfo.search(trimmed)
        if Task.isCancelled { return }
        withAnimation(.easeOut(duration: 0.2)) { results = found.compactMap { OwnedApp(found: $0) } }
        searching = false
    }

    private func link(_ item: OwnedApp) -> some View {
        NavigationLink(value: item) { row(item) }.buttonStyle(MMPressStyle())
    }

    private func row(_ item: OwnedApp) -> some View {
        MMCard(padding: 14, radius: 22) {
            HStack(spacing: 12) {
                AppLogo(item: item, size: 52)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name).font(MMFont.system(16, .semibold)).foregroundStyle(MMColor.ink).lineLimit(1)
                    if let r = item.rating {
                        HStack(spacing: 4) {
                            Stars(value: r)
                            Text("\(r.formatted(.number.precision(.fractionLength(1)))) · \(item.ratingCount.formatted())")
                                .font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                        }
                    } else {
                        Text(item.isOnStore ? "Pas encore de notes" : "Introuvable sur l'App Store").font(MMFont.system(12)).foregroundStyle(MMColor.ink3)
                    }
                    if let n = item.app.countriesRanked, n > 0 {
                        Text("Classée dans \(n) pays").font(MMFont.system(12)).foregroundStyle(MMColor.ink2)
                    }
                }
                Spacer(minLength: 8)
                if let best = item.app.bestRank {
                    Text("#\(best)").font(MMFont.number(15, .semibold)).foregroundStyle(MMColor.accent)
                }
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(MMColor.ink3)
            }
        }
    }

    private func load() async {
        let projects = store.overview?.projects ?? []
        guard !projects.isEmpty else { return }
        let client = store.client
        var found: [OwnedApp] = []
        await withTaskGroup(of: [OwnedApp].self) { g in
            for p in projects {
                g.addTask {
                    let list = (try? await client.trackedApps(projectId: p.projectId)) ?? []
                    var out: [OwnedApp] = []
                    for a in list { out.append(OwnedApp(project: p, app: a, store: await StoreInfo.fetch(a.appId))) }
                    return out
                }
            }
            for await list in g { found += list }
        }
        withAnimation(.easeOut(duration: 0.3)) {
            apps = found.sorted { $0.ratingCount > $1.ratingCount }
            loaded = true
        }
    }
}
