import SwiftUI
import WidgetKit

/** Each widget's WidgetKit kind. WidgetStore.swift in the module lists the ones that read figures. */
enum WidgetKinds {
  static let leftToSpend = "FinlynqLeftToSpend"
  static let upcoming = "FinlynqUpcoming"
  static let netWorth = "FinlynqNetWorth"
  static let quickAdd = "FinlynqQuickAdd"
}

/** Where a tap goes: the fixed links in mobile/src/lib/widgets/links.ts. */
enum WidgetLink {
  static let home = "pf-mobile://home"
  static let budgets = "pf-mobile://budgets"
  static let loans = "pf-mobile://loans"
  static let subscriptions = "pf-mobile://subscriptions"
  static let addTransaction = "pf-mobile://add-transaction"
  private static let prefix = "pf-mobile://"

  /** Only this app's own scheme, whatever the snapshot says. */
  static func url(_ link: String) -> URL {
    URL(string: link.hasPrefix(prefix) ? link : home) ?? URL(string: home)!
  }
}

/**
 * The widgets' words. The app writes them into the snapshot in the language it
 * shows (`language`, see mobile/src/lib/widgets/snapshot.ts), so the widgets
 * read like the app; without one they stay in English. The gallery names
 * (configurationDisplayName) are fixed when the extension loads, so they are
 * the English ones.
 */
enum WidgetText {
  private static func label(_ key: String, _ english: String) -> String {
    WidgetLanguageBox.shared.value?.labels[key] ?? english
  }

  static var leftToSpend: String { label("leftToSpend", "Left to spend") }
  static var upcoming: String { label("upcoming", "Upcoming payments") }
  static var netWorth: String { label("netWorth", "Net worth") }
  static var quickAdd: String { label("quickAdd", "Add transaction") }
  static var openToUpdate: String { label("openToUpdate", "Open Finlynq to update") }
  static var nothingDue: String { label("nothingDue", "Nothing due soon") }
  static var today: String { label("today", "Today") }
  static var tomorrow: String { label("tomorrow", "Tomorrow") }
  static var over: String { label("over", "Over") }
  static var overBudget: String { label("overBudget", "Over budget") }
  static var spentThisMonth: String { label("spentThisMonth", "Spent this month") }
  static var noBudget: String { label("noBudget", "No budget set") }
  static var assets: String { label("assets", "Assets") }
  static var debts: String { label("debts", "Debts") }
  static let hiddenAmount = "••••"
  static let hiddenPercent = "•••"
  static let noPercent = "–"

  static func ofBudget(_ amount: String) -> String {
    label("ofBudget", "of {amount}").replacingOccurrences(of: "{amount}", with: amount)
  }

  static func budgetWas(_ amount: String) -> String {
    label("budgetWas", "Budget {amount}").replacingOccurrences(of: "{amount}", with: amount)
  }

  /** "12 days left", "1 day left" or "Last day". */
  static func daysLeft(_ days: Int) -> String {
    if let list = WidgetLanguageBox.shared.value?.daysLeft, list.indices.contains(days) { return list[days] }
    if days == 0 { return "Last day" }
    return days == 1 ? "1 day left" : "\(days) days left"
  }

  /** "2h" or "3d". */
  static func age(hours: Int) -> String {
    hours < 24
      ? label("ageHours", "{n}h").replacingOccurrences(of: "{n}", with: String(hours))
      : label("ageDays", "{n}d").replacingOccurrences(of: "{n}", with: String(hours / 24))
  }

  static func updatedAgo(_ age: String) -> String {
    label("updatedAgo", "Updated {age} ago").replacingOccurrences(of: "{age}", with: age)
  }

  static func ago(_ age: String) -> String {
    label("ago", "{age} ago").replacingOccurrences(of: "{age}", with: age)
  }

  /** The app's direction: right to left in Arabic and Urdu, whatever the phone's language. */
  static var layoutDirection: LayoutDirection {
    (WidgetLanguageBox.shared.value?.rtl ?? false) ? .rightToLeft : .leftToRight
  }
}

/** The language of the last snapshot read; every widget reads the same one. */
final class WidgetLanguageBox: @unchecked Sendable {
  static let shared = WidgetLanguageBox()
  private let lock = NSLock()
  private var current: WidgetLanguage?

  var value: WidgetLanguage? {
    get { lock.lock(); defer { lock.unlock() }; return current }
    set { lock.lock(); current = newValue; lock.unlock() }
  }
}

/** The app's palettes (src/theme/colors.ts), the same as the Android widgets. */
struct Palette {
  let background: Color
  let foreground: Color
  let muted: Color
  let primary: Color
  let onPrimary: Color
  let positive: Color
  let negative: Color
  let ringTrack = Color(hex: 0x88929C).opacity(0.27)

  private static let light = Palette(
    background: Color(hex: 0xFFFFFF),
    foreground: Color(hex: 0x23262D),
    muted: Color(hex: 0x6F747C),
    primary: Color(hex: 0xF5A623),
    onPrimary: Color(hex: 0x241A06),
    positive: Color(hex: 0x1FB393),
    negative: Color(hex: 0xDB4F3F)
  )

  private static let dark = Palette(
    background: Color(hex: 0x101317),
    foreground: Color(hex: 0xE8EAED),
    muted: Color(hex: 0x9AA3AD),
    primary: Color(hex: 0xF5A623),
    onPrimary: Color(hex: 0x241A06),
    positive: Color(hex: 0x4FC8A6),
    negative: Color(hex: 0xE5624B)
  )

  static func of(_ scheme: ColorScheme) -> Palette {
    scheme == .dark ? dark : light
  }

  func tone(_ tone: String) -> Color {
    switch tone {
    case "over": return negative
    case "warn": return primary
    default: return positive
    }
  }
}

extension Color {
  init(hex: UInt32) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255,
      opacity: 1
    )
  }
}

extension View {
  /** iOS 17 draws margins itself and blanks a widget that doesn't say what its background is. */
  @ViewBuilder
  func widgetContainer(_ background: Color) -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(background, for: .widget)
    } else {
      frame(maxWidth: .infinity, maxHeight: .infinity).padding().background(background)
    }
  }

  /** The same for a Lock Screen widget, which has no margins or background of its own. */
  @ViewBuilder
  func accessoryContainer() -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(Color.clear, for: .widget)
    } else {
      self
    }
  }
}

/** A title and one line of text, for a widget with no figures to show yet. */
struct WidgetMessage: View {
  @Environment(\.colorScheme) private var scheme
  let title: String
  let text: String
  let link: String

  var body: some View {
    let palette = Palette.of(scheme)
    VStack(alignment: .leading, spacing: 0) {
      Text(title)
        .font(.system(size: 12))
        .foregroundColor(palette.muted)
        .lineLimit(1)
      Spacer(minLength: 4)
      Text(text)
        .font(.system(size: 13))
        .foregroundColor(palette.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
      Spacer(minLength: 4)
    }
    .widgetContainer(palette.background)
    .widgetURL(WidgetLink.url(link))
  }
}

// MARK: - Timelines

struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshot?
  let hideAmounts: Bool
}

/**
 * Never touches the network: each widget redraws from the cached snapshot, which
 * keeps its dates current until the app next writes one and reloads the widgets.
 */
struct SnapshotProvider: TimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry {
    let now = Date()
    return SnapshotEntry(date: now, snapshot: .sample(now: now), hideAmounts: false)
  }

  func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
    if context.isPreview {
      completion(placeholder(in: context))
    } else {
      completion(SnapshotEntry(date: Date(), snapshot: SharedData.readSnapshot(), hideAmounts: SharedData.hideAmounts()))
    }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
    let snapshot = SharedData.readSnapshot()
    let hideAmounts = SharedData.hideAmounts()
    let entries = WidgetDates.redrawDates(from: Date()).map {
      SnapshotEntry(date: $0, snapshot: snapshot, hideAmounts: hideAmounts)
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}
