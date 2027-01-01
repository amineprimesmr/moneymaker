//
//  PostHog.swift
//  MoneyMaker — données produit lues dans PostHog : entonnoir jusqu'à l'achat,
//  conversion du paywall, installation → payant, utilisateurs actifs, rétention.
//  La clé personnelle part une fois au serveur et n'est plus jamais renvoyée à l'app.
//

import SwiftUI

// MARK: - Modèle

enum PosthogStep: String, Codable, CaseIterable, Identifiable {
    case open, onboarding, paywall, trial, purchase
    var id: String { rawValue }
    var label: String {
        switch self {
        case .open: String(localized: "Ouverture")
        case .onboarding: String(localized: "Onboarding terminé")
        case .paywall: String(localized: "Paywall vu")
        case .trial: String(localized: "Essai démarré")
        case .purchase: String(localized: "Achat")
        }
    }
    var symbol: String {
        switch self {
        case .open: "iphone"
        case .onboarding: "list.bullet.clipboard"
        case .paywall: "rectangle.stack.badge.person.crop"
        case .trial: "hourglass"
        case .purchase: "creditcard.fill"
        }
    }
}

struct PosthogConfig: Codable, Hashable {
    var host: String
    var projectId: String
    var events: [String: String]
}

struct PosthogSummary: Codable, Hashable {
    struct Step: Codable, Hashable {
        let step: PosthogStep
        let event: String
        let users: Int
        let medianSeconds: Double?
    }
    let days: Int
    let funnel: [Step]
    let paywallConversion: Double?
    let installToPaid: Double?
    let dau: Int
    let wau: Int
    let mau: Int
    let retentionD1: Double?
    let retentionD7: Double?
    var retentionD30: Double? = nil
    var newUsers: Int? = nil
    var onboardingSteps: [OnboardingStep]? = nil
    let updatedAt: Double

    struct OnboardingStep: Codable, Hashable { let name: String; let users: Int }

    /// Part des personnes d'une étape qui atteignent la suivante ; rien si une étape manque ou est vide.
    func rate(_ from: PosthogStep, _ to: PosthogStep) -> Double? {
        guard let a = funnel.first(where: { $0.step == from })?.users, let b = funnel.first(where: { $0.step == to })?.users, a > 0 else { return nil }
        return Double(b) / Double(a)
    }
}

struct PosthogEventCount: Codable, Hashable { let event: String; let count: Int }

extension MoneyMakerClient {
    struct PosthogStatus: Decodable { let connected: Bool; let config: PosthogConfig? }
    struct PosthogConnectResult: Decodable { let connected: Bool; let config: PosthogConfig; let events: [PosthogEventCount] }

    func posthog(projectId: String) async throws -> PosthogStatus { try await get("projects/\(projectId)/posthog") }

    func posthogSummary(projectId: String, force: Bool = false) async throws -> PosthogSummary? {
        struct R: Decodable { let summary: PosthogSummary? }
        let r: R = try await get("projects/\(projectId)/posthog/summary?\(force ? "force=1" : "live=1")" + MoneyMakerClient.tzQuery)
        return r.summary
    }

    func connectPosthog(projectId: String, host: String, posthogProject: String, apiKey: String?, events: [String: String]?) async throws -> PosthogConnectResult {
        var body: [String: Any] = ["host": host, "projectId": posthogProject]
        if let apiKey, !apiKey.isEmpty { body["apiKey"] = apiKey }
        if let events { body["events"] = events }
        return try await send("PUT", "projects/\(projectId)/posthog", body: body)
    }

    func disconnectPosthog(projectId: String) async throws {
        struct R: Decodable { let connected: Bool }
        let _: R = try await send("DELETE", "projects/\(projectId)/posthog")
    }
}

// MARK: - Store

@MainActor
final class PosthogStore: ObservableObject {
    static let shared = PosthogStore()
    @Published private(set) var summaries: [String: PosthogSummary] = [:]
    @Published private(set) var connected: Set<String> = []
    private var loadedAt: [String: Date] = [:]

    func load(_ projectIds: [String], client: MoneyMakerClient, force: Bool = false) async {
        await withTaskGroup(of: (String, PosthogSummary?).self) { group in
            for id in projectIds where force || (loadedAt[id].map { Date().timeIntervalSince($0) > 120 } ?? true) {
                group.addTask { (id, try? await client.posthogSummary(projectId: id, force: force)) }
            }
            // Résultats regroupés puis publiés une seule fois, et seulement s'ils changent :
            // chaque écriture d'un @Published redessinait tous les écrans qui observent le store.
            var nextSummaries = summaries, nextConnected = connected
            for await (id, s) in group {
                loadedAt[id] = Date()
                if let s { nextSummaries[id] = s; nextConnected.insert(id) } else { nextSummaries[id] = nil; nextConnected.remove(id) }
            }
            if nextSummaries != summaries { summaries = nextSummaries }
            if nextConnected != connected { connected = nextConnected }
        }
    }

    func forget(_ id: String) { summaries[id] = nil; connected.remove(id); loadedAt[id] = nil }
    /// Déconnexion : rien de l'ancien compte ne reste.
    func reset() { summaries = [:]; connected = []; loadedAt = [:] }

    /// Résumé cumulé sur les business du périmètre (les effectifs s'additionnent, les taux se recalculent).
    func combined(_ projectIds: [String]) -> PosthogSummary? {
        let list = projectIds.compactMap { summaries[$0] }
        guard let first = list.first else { return nil }
        if list.count == 1 { return first }
        let steps = PosthogStep.allCases.compactMap { step -> PosthogSummary.Step? in
            let parts = list.compactMap { $0.funnel.first { $0.step == step } }
            guard !parts.isEmpty else { return nil }
            return .init(step: step, event: parts[0].event, users: parts.reduce(0) { $0 + $1.users }, medianSeconds: parts.compactMap(\.medianSeconds).max())
        }
        let at = { (s: PosthogStep) in steps.first { $0.step == s }?.users }
        let ratio = { (a: Int?, b: Int?) -> Double? in guard let a, let b, a > 0 else { return nil }; return Double(b) / Double(a) }
        let avg = { (v: [Double]) -> Double? in v.isEmpty ? nil : v.reduce(0, +) / Double(v.count) }
        return PosthogSummary(
            days: first.days, funnel: steps,
            paywallConversion: ratio(at(.paywall), at(.purchase)),
            installToPaid: ratio(at(.open) ?? steps.first?.users, at(.purchase)),
            dau: list.reduce(0) { $0 + $1.dau }, wau: list.reduce(0) { $0 + $1.wau }, mau: list.reduce(0) { $0 + $1.mau },
            retentionD1: avg(list.compactMap(\.retentionD1)), retentionD7: avg(list.compactMap(\.retentionD7)),
            retentionD30: avg(list.compactMap(\.retentionD30)), newUsers: list.reduce(0) { $0 + ($1.newUsers ?? 0) },
            updatedAt: list.map(\.updatedAt).min() ?? first.updatedAt
        )
    }
}

func percentText(_ v: Double?) -> String {
    guard let v else { return "—" }
    return v.formatted(.percent.precision(.fractionLength(v < 0.1 ? 1 : 0)))
}

// MARK: - Page Conversion (ouverte depuis l'Accueil)

struct PosthogFunnelDetail: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var ph = PosthogStore.shared

    var body: some View {
        let projects = (store.scoped?.projects ?? []).filter { ph.summaries[$0.projectId] != nil }
        ScrollView {
            VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
                ForEach(projects, id: \.projectId) { p in
                    if projects.count > 1 { Text(p.name).font(V2Font.system(size: 20, weight: .semibold)).padding(.horizontal, 4).padding(.top, 14) }
                    AppConversionSection(project: p).proLocked("Conversion et paywall")
                    PosthogAppSection(project: p)
                }
                if projects.isEmpty {
                    Text("Aucun business du périmètre n'est relié à PostHog.").font(MMFont.system(14)).foregroundStyle(MMColor.ink2)
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .refreshable {
            await ph.load(projects.map(\.projectId), client: store.client, force: true)
            await ConversionStore.shared.refresh(client: store.client)
        }
        .task { await ph.load(store.scoped?.projects.map(\.projectId) ?? [], client: store.client) }
        .navigationTitle("Conversion")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .mmPage()
    }
}

// MARK: - Cartes

/// Cartes PostHog, même style que celles de l'Accueil.
struct PosthogTiles: View {
    let summary: PosthogSummary

    var body: some View {
        let s = summary
        VStack(spacing: RecoveryTileTheme.gridSpacing) {
            ForEach(PosthogTiles.extras(s), id: \.title) { $0.tile }
        }
        .proLocked("Onboarding et conversion du paywall")
    }

    static func headline(_ s: PosthogSummary) -> [ExtraStat] {
        var out = [
            ExtraStat(symbol: "rectangle.stack.badge.person.crop", title: String(localized: "Conversion paywall"), value: percentText(s.paywallConversion), ratio: s.paywallConversion ?? 0),
            ExtraStat(symbol: "arrow.down.app.fill", title: String(localized: "Installation → payant"), value: percentText(s.installToPaid), ratio: s.installToPaid ?? 0),
        ]
        if let r = s.rate(.open, .onboarding) { out.append(ExtraStat(symbol: "list.bullet.clipboard", title: String(localized: "Onboarding terminé"), value: percentText(r), ratio: r)) }
        return out
    }

    static func extras(_ s: PosthogSummary) -> [ExtraStat] {
        var out: [ExtraStat] = []
        if let n = s.newUsers { out.append(ExtraStat(symbol: "person.badge.plus", title: String(localized: "Nouveaux utilisateurs · \(s.days) j"), value: n.formatted(), ratio: s.mau > 0 ? Double(n) / Double(s.mau) : 0)) }
        out += [
            ExtraStat(symbol: "person.fill", title: String(localized: "Utilisateurs actifs · jour"), value: s.dau.formatted(), ratio: s.mau > 0 ? Double(s.dau) / Double(s.mau) : 0),
            ExtraStat(symbol: "person.2.fill", title: String(localized: "Utilisateurs actifs · semaine"), value: s.wau.formatted(), ratio: s.mau > 0 ? Double(s.wau) / Double(s.mau) : 0),
            ExtraStat(symbol: "person.3.fill", title: String(localized: "Utilisateurs actifs · mois"), value: s.mau.formatted(), ratio: 1),
        ]
        if let r = s.retentionD1 { out.append(ExtraStat(symbol: "arrow.uturn.left.circle", title: String(localized: "Rétention J1"), value: percentText(r), ratio: r)) }
        if let r = s.retentionD7 { out.append(ExtraStat(symbol: "arrow.uturn.left.circle.fill", title: String(localized: "Rétention J7"), value: percentText(r), ratio: r)) }
        if let r = s.retentionD30 { out.append(ExtraStat(symbol: "calendar", title: String(localized: "Rétention J30"), value: percentText(r), ratio: r)) }
        if let p = s.funnel.first(where: { $0.step == .purchase }), let secs = p.medianSeconds, secs > 0 {
            let h = secs / 3600
            if h < 1 {
                out.append(ExtraStat(symbol: "timer", title: String(localized: "Délai médian avant achat"), value: String(localized: "\(Int((secs / 60).rounded())) min"), ratio: 0.04))
                return out
            }
            out.append(ExtraStat(symbol: "timer", title: String(localized: "Délai médian avant achat"), value: h < 48 ? String(localized: "\(Int(h.rounded())) h") : String(localized: "\(Int((h / 24).rounded())) j"), ratio: min(h / 168, 1)))
        }
        return out
    }
}

// MARK: - Fiche d'une app

/// Utilisateurs actifs et rétention de l'app ; la conversion est dans AppConversionSection.
struct PosthogAppSection: View {
    @EnvironmentObject var store: Store
    @ObservedObject private var ph = PosthogStore.shared
    let project: ProjectSummary

    var body: some View {
        VStack(alignment: .leading, spacing: RecoveryTileTheme.gridSpacing) {
            // Rien tant que PostHog n'est pas relié : la connexion se fait par l'agent, jamais dans l'app.
            if let s = ph.summaries[project.projectId] {
                MMLabel(text: String(localized: "Activité")).padding(.horizontal, 4).padding(.top, 8)
                PosthogTiles(summary: s)
            }
        }
        .task { await ph.load([project.projectId], client: store.client) }
    }
}
