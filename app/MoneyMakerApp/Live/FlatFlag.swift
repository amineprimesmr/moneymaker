//
//  FlatFlag.swift
//  MoneyMaker — drapeaux plats, coins arrondis, format 4:3.
//
//  iOS ne fournit que des drapeaux qui ondulent. On dessine l'emoji une fois, on remet chaque colonne
//  à la même hauteur (l'ondulation est la même pour tous), on retire l'ombrage mesuré sur des drapeaux
//  blancs (Pologne en haut, Indonésie en bas), puis on garde l'image en mémoire. Aucun fichier à embarquer.
//

import SwiftUI
import CoreText

enum FlatFlagMaker {
    static let w = 144, h = 108
    private static let cache: NSCache<NSString, CGImage> = { let c = NSCache<NSString, CGImage>(); c.countLimit = 260; return c }()

    private static func emoji(_ cc: String) -> String {
        String(String.UnicodeScalarView(cc.uppercased().unicodeScalars.compactMap { UnicodeScalar(127397 + $0.value) }))
    }

    /// Emoji dessiné en grand : octets RGBA prémultipliés, côté de l'image.
    private static func raw(_ cc: String) -> (px: [UInt8], side: Int)? {
        let side = 200
        var px = [UInt8](repeating: 0, count: side * side * 4)
        let ok = px.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            let font = CTFontCreateWithName("AppleColorEmoji" as CFString, 150, nil)
            let text = NSAttributedString(string: emoji(cc), attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
            let line = CTLineCreateWithAttributedString(text)
            let box = CTLineGetImageBounds(line, ctx)
            guard box.width > 10, box.width < CGFloat(side) else { return false }
            ctx.textPosition = CGPoint(x: (CGFloat(side) - box.width) / 2 - box.minX, y: (CGFloat(side) - box.height) / 2 - box.minY)
            CTLineDraw(line, ctx)
            return true
        }
        return ok ? (px, side) : nil
    }

    /// Colonnes remises à plat : 144 × 108, couleurs de 0 à 255, ombrage compris.
    private static func flatten(_ cc: String) -> [Double]? {
        guard let (px, side) = raw(cc) else { return nil }
        func alpha(_ x: Int, _ y: Int) -> Int { Int(px[(y * side + x) * 4 + 3]) }
        var tops = [Int](repeating: -1, count: side), bottoms = tops
        for x in 0..<side {
            for y in 0..<side where alpha(x, y) > 200 { if tops[x] < 0 { tops[x] = y }; bottoms[x] = y }
        }
        let cols = (0..<side).filter { tops[$0] >= 0 && bottoms[$0] - tops[$0] > 20 }
        guard let first = cols.first, let last = cols.last, last - first > 40 else { return nil }
        // Bords lissés : sans ça, chaque colonne saute d'un point et les bandes paraissent dentelées.
        func smooth(_ v: [Int]) -> [Double] { (0..<side).map { x in
            let a = max(first, min(last, x) - 5), b = min(last, max(first, x) + 5)
            return Double(v[a...b].reduce(0, +)) / Double(b - a + 1)
        } }
        let ts = smooth(tops), bs = smooth(bottoms)
        // Les bords extrêmes sont arrondis et assombris : on rentre de quelques points.
        let x0 = Double(first) + 5, x1 = Double(last) - 5
        var out = [Double](repeating: 0, count: w * h * 3)
        for x in 0..<w {
            let sx = x0 + (x1 - x0) * Double(x) / Double(w - 1), xi = min(side - 2, Int(sx)), fx = sx - Double(xi)
            let t = ts[xi] * (1 - fx) + ts[xi + 1] * fx + 5
            let b = bs[xi] * (1 - fx) + bs[xi + 1] * fx - 5
            for y in 0..<h {
                let sy = t + (b - t) * Double(y) / Double(h - 1), yi = min(side - 2, Int(sy)), fy = sy - Double(yi)
                for c in 0..<3 {
                    func p(_ dx: Int, _ dy: Int) -> Double { Double(px[((yi + dy) * side + xi + dx) * 4 + c]) }
                    out[(y * w + x) * 3 + c] = (p(0, 0) * (1 - fx) + p(1, 0) * fx) * (1 - fy) + (p(0, 1) * (1 - fx) + p(1, 1) * fx) * fy
                }
            }
        }
        return out
    }

    /// Ombrage commun à tous les drapeaux, lu sur du blanc.
    private static let shade: [Double] = {
        var s = [Double](repeating: 1, count: w * h)
        guard let top = flatten("PL"), let bottom = flatten("ID") else { return s }
        for y in 0..<h {
            let half = y < h / 2 ? top : bottom
            // Juste à la frontière des deux couleurs, le mélange fausse la mesure : on prend une ligne voisine.
            let yy = y < h / 2 ? min(y, h / 2 - 6) : max(y, h / 2 + 6)
            for x in 0..<w { let i = (yy * w + x) * 3; s[y * w + x] = max(0.55, (half[i] + half[i + 1] + half[i + 2]) / 765) }
        }
        return s
    }()

    static func image(_ cc: String) -> CGImage? {
        let key = cc.uppercased() as NSString
        if let hit = cache.object(forKey: key) { return hit }
        guard cc.count == 2, key != "NP", let flat = flatten(cc) else { return nil } // Népal : pas un rectangle
        var px = [UInt8](repeating: 255, count: w * h * 4)
        for y in 0..<h { for x in 0..<w {
            var sx = x
            // Suisse : drapeau carré, on prolonge son fond rouge de chaque côté au lieu de l'étirer.
            if key == "CH" { sx = min(w - 1, max(0, Int((Double(x) - Double(w - h) / 2) * Double(w) / Double(h)))) }
            for c in 0..<3 { px[(y * w + x) * 4 + c] = UInt8(min(255, max(0, flat[(y * w + sx) * 3 + c] / shade[y * w + sx]))) }
        } }
        guard let provider = CGDataProvider(data: Data(px) as CFData),
              let img = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider, decode: nil,
                                shouldInterpolate: true, intent: .defaultIntent) else { return nil }
        cache.setObject(img, forKey: key)
        return img
    }
}

struct FlatFlag: View {
    let cc: String
    var width: CGFloat = 36
    var body: some View {
        Group {
            if let img = FlatFlagMaker.image(cc) {
                Image(decorative: img, scale: 1).resizable()
            } else {
                Text(verbatim: FlatFlag.emoji(cc)).font(.system(size: width * 0.95)).fixedSize()
            }
        }
        .frame(width: width, height: width * 0.75)
        .clipShape(RoundedRectangle(cornerRadius: width * 0.14, style: .continuous))
        .accessibilityHidden(true)
    }
    private static func emoji(_ cc: String) -> String {
        String(String.UnicodeScalarView(cc.uppercased().unicodeScalars.compactMap { UnicodeScalar(127397 + $0.value) }))
    }
}
