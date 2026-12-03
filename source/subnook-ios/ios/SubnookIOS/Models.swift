import Foundation
import SwiftUI

enum CycleUnit: String, Codable, CaseIterable, Identifiable {
    case DAY, WEEK, MONTH, YEAR

    var id: String { rawValue }

    var label: String {
        switch self {
        case .DAY: return "天"
        case .WEEK: return "周"
        case .MONTH: return "月"
        case .YEAR: return "年"
        }
    }
}

enum PayMethod: String, Codable, CaseIterable, Identifiable {
    case GOOGLE_PLAY, APP_STORE, WECHAT, ALIPAY, CREDIT_CARD, PAYPAL, BANK_CARD, BALANCE, MANUAL, OTHER
    case HUABEI, JD_BAITIAO, WECHAT_FENFU, MEITUAN_YUEFU, DOUYIN_YUEFU, BANK_LOAN

    var id: String { rawValue }

    var label: String {
        switch self {
        case .GOOGLE_PLAY: return "Google Play"
        case .APP_STORE: return "App Store"
        case .WECHAT: return "微信"
        case .ALIPAY: return "支付宝"
        case .CREDIT_CARD: return "信用卡"
        case .PAYPAL: return "PayPal"
        case .BANK_CARD: return "银行卡"
        case .BALANCE: return "余额"
        case .MANUAL: return "手动付款"
        case .OTHER: return "其他"
        case .HUABEI: return "花呗"
        case .JD_BAITIAO: return "京东白条"
        case .WECHAT_FENFU: return "微信分付"
        case .MEITUAN_YUEFU: return "美团月付"
        case .DOUYIN_YUEFU: return "抖音月付"
        case .BANK_LOAN: return "银行贷款"
        }
    }

    static var subscriptionMethods: [PayMethod] {
        [.GOOGLE_PLAY, .APP_STORE, .WECHAT, .ALIPAY, .CREDIT_CARD, .PAYPAL, .BANK_CARD, .BALANCE, .OTHER]
    }

    static var installmentMethods: [PayMethod] {
        [.CREDIT_CARD, .HUABEI, .JD_BAITIAO, .WECHAT_FENFU, .MEITUAN_YUEFU, .DOUYIN_YUEFU, .BANK_LOAN, .OTHER]
    }
}

enum Category: String, Codable, CaseIterable, Identifiable {
    case VIDEO, MUSIC, AI, CLOUD, TOOLS, EDU, SHOPPING, SOCIAL, GAME, VPN, TELECOM, NEWS, LIFE
    case DIGITAL, APPLIANCE, CAR, HOUSING, HEALTH, OTHER

    var id: String { rawValue }

    var label: String {
        switch self {
        case .VIDEO: return "影视"
        case .MUSIC: return "音乐音频"
        case .AI: return "AI"
        case .CLOUD: return "云存储"
        case .TOOLS: return "工具效率"
        case .EDU: return "学习阅读"
        case .SHOPPING: return "购物外卖"
        case .SOCIAL: return "社交"
        case .GAME: return "游戏"
        case .VPN: return "网络"
        case .TELECOM: return "通信运营商"
        case .NEWS: return "新闻资讯"
        case .LIFE: return "生活"
        case .DIGITAL: return "数码产品"
        case .APPLIANCE: return "家电家居"
        case .CAR: return "汽车出行"
        case .HOUSING: return "住房装修"
        case .HEALTH: return "医疗健康"
        case .OTHER: return "其他"
        }
    }
}

enum SubKind: String, Codable, CaseIterable, Identifiable {
    case SUBSCRIPTION, INSTALLMENT

    var id: String { rawValue }
    var label: String { self == .SUBSCRIPTION ? "订阅" : "分期付款" }
}

enum InstallmentMethod: String, Codable, CaseIterable, Identifiable {
    case INTEREST_FREE, FEE, FEE_UPFRONT, EQUAL_PAYMENT, EQUAL_PRINCIPAL

    var id: String { rawValue }

    var label: String {
        switch self {
        case .INTEREST_FREE: return "免息"
        case .FEE: return "每期手续费"
        case .FEE_UPFRONT: return "首期收手续费"
        case .EQUAL_PAYMENT: return "等额本息"
        case .EQUAL_PRINCIPAL: return "等额本金"
        }
    }

    var rateLabel: String? {
        switch self {
        case .INTEREST_FREE: return nil
        case .FEE, .FEE_UPFRONT: return "每期费率（%）"
        case .EQUAL_PAYMENT, .EQUAL_PRINCIPAL: return "年利率（%）"
        }
    }
}

enum IconType: String, Codable, CaseIterable, Identifiable {
    case PRESET, MATERIAL, CUSTOM, TEXT
    var id: String { rawValue }
}

struct Subscription: Codable, Identifiable, Hashable {
    var id: Int64 = 0
    var name: String
    var iconType: IconType = .TEXT
    var iconValue: String = ""
    var color: Int64 = -16742772
    var amount: Double
    var currency: String
    var cycleCount: Int = 1
    var cycleUnit: CycleUnit = .MONTH
    var nextBillingDay: Int64
    var anchorDay: Int = 1
    var payMethod: PayMethod = .OTHER
    var autoRenew: Bool = true
    var category: Category = .OTHER
    var remindEnabled: Bool = true
    var remindDaysBefore: Int = 3
    var active: Bool = true
    var note: String = ""
    var presetKey: String? = nil
    var remindedForDay: Int64? = nil
    var overdueNotifiedDay: Int64? = nil
    var createdAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    var sortIndex: Int = 0
    var kind: SubKind = .SUBSCRIPTION
    var instPrincipal: Double = 0
    var instTerms: Int = 0
    var instRate: Double = 0
    var instMethod: InstallmentMethod = .FEE
    var instFirstAmount: Double? = nil
    var instStartDay: Int64 = 0
    var instTermOffset: Int = 0
    var instPaidBefore: Double = 0
    var instPrincipalBefore: Double = 0
    var instPaidOffDay: Int64? = nil
    var balance: Double = 0
    var payMethodNote: String = ""
    var categoryNote: String = ""
    var firstBillingDay: Int64? = nil

    var isInstallment: Bool { kind == .INSTALLMENT }
    var payMethodLabel: String { payMethod == .OTHER && !payMethodNote.isEmpty ? payMethodNote : payMethod.label }
    var categoryLabel: String { category == .OTHER && !categoryNote.isEmpty ? categoryNote : category.label }

    private enum CodingKeys: String, CodingKey {
        case id, name, iconType, iconValue, color, amount, currency, cycleCount, cycleUnit
        case nextBillingDay, anchorDay, payMethod, autoRenew, category, remindEnabled, remindDaysBefore
        case active, note, presetKey, remindedForDay, overdueNotifiedDay, createdAt, sortIndex, kind
        case instPrincipal, instTerms, instRate, instMethod, instFirstAmount, instStartDay
        case instTermOffset, instPaidBefore, instPrincipalBefore, instPaidOffDay, balance
        case payMethodNote, categoryNote, firstBillingDay
    }

    init(name: String, amount: Double, currency: String, nextBillingDay: Int64) {
        self.name = name
        self.amount = amount
        self.currency = currency
        self.nextBillingDay = nextBillingDay
        self.anchorDay = 1
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int64.self, forKey: .id) ?? 0
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? "未命名订阅"
        iconType = try c.decodeIfPresent(IconType.self, forKey: .iconType) ?? .TEXT
        iconValue = try c.decodeIfPresent(String.self, forKey: .iconValue) ?? ""
        color = try c.decodeIfPresent(Int64.self, forKey: .color) ?? -16742772
        amount = try c.decodeIfPresent(Double.self, forKey: .amount) ?? 0
        currency = try c.decodeIfPresent(String.self, forKey: .currency) ?? "CNY"
        cycleCount = try c.decodeIfPresent(Int.self, forKey: .cycleCount) ?? 1
        cycleUnit = try c.decodeIfPresent(CycleUnit.self, forKey: .cycleUnit) ?? .MONTH
        nextBillingDay = try c.decodeIfPresent(Int64.self, forKey: .nextBillingDay) ?? 0
        anchorDay = try c.decodeIfPresent(Int.self, forKey: .anchorDay) ?? 1
        payMethod = try c.decodeIfPresent(PayMethod.self, forKey: .payMethod) ?? .OTHER
        autoRenew = try c.decodeIfPresent(Bool.self, forKey: .autoRenew) ?? true
        category = try c.decodeIfPresent(Category.self, forKey: .category) ?? .OTHER
        remindEnabled = try c.decodeIfPresent(Bool.self, forKey: .remindEnabled) ?? true
        remindDaysBefore = try c.decodeIfPresent(Int.self, forKey: .remindDaysBefore) ?? 3
        active = try c.decodeIfPresent(Bool.self, forKey: .active) ?? true
        note = try c.decodeIfPresent(String.self, forKey: .note) ?? ""
        presetKey = try c.decodeIfPresent(String.self, forKey: .presetKey)
        remindedForDay = try c.decodeIfPresent(Int64.self, forKey: .remindedForDay)
        overdueNotifiedDay = try c.decodeIfPresent(Int64.self, forKey: .overdueNotifiedDay)
        createdAt = try c.decodeIfPresent(Int64.self, forKey: .createdAt) ?? Int64(Date().timeIntervalSince1970 * 1000)
        sortIndex = try c.decodeIfPresent(Int.self, forKey: .sortIndex) ?? 0
        kind = try c.decodeIfPresent(SubKind.self, forKey: .kind) ?? .SUBSCRIPTION
        instPrincipal = try c.decodeIfPresent(Double.self, forKey: .instPrincipal) ?? 0
        instTerms = try c.decodeIfPresent(Int.self, forKey: .instTerms) ?? 0
        instRate = try c.decodeIfPresent(Double.self, forKey: .instRate) ?? 0
        instMethod = try c.decodeIfPresent(InstallmentMethod.self, forKey: .instMethod) ?? .FEE
        instFirstAmount = try c.decodeIfPresent(Double.self, forKey: .instFirstAmount)
        instStartDay = try c.decodeIfPresent(Int64.self, forKey: .instStartDay) ?? 0
        instTermOffset = try c.decodeIfPresent(Int.self, forKey: .instTermOffset) ?? 0
        instPaidBefore = try c.decodeIfPresent(Double.self, forKey: .instPaidBefore) ?? 0
        instPrincipalBefore = try c.decodeIfPresent(Double.self, forKey: .instPrincipalBefore) ?? 0
        instPaidOffDay = try c.decodeIfPresent(Int64.self, forKey: .instPaidOffDay)
        balance = try c.decodeIfPresent(Double.self, forKey: .balance) ?? 0
        payMethodNote = try c.decodeIfPresent(String.self, forKey: .payMethodNote) ?? ""
        categoryNote = try c.decodeIfPresent(String.self, forKey: .categoryNote) ?? ""
        firstBillingDay = try c.decodeIfPresent(Int64.self, forKey: .firstBillingDay)
    }
}

struct PaymentRecord: Codable, Identifiable, Hashable {
    var id: Int64 = 0
    var subscriptionId: Int64
    var billingDay: Int64
    var amount: Double
    var currency: String
    var auto: Bool
    var recordedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    var term: Int? = nil
    var prepay: Bool = false
    var balanceUsed: Double = 0
    var undo: String? = nil

    private enum CodingKeys: String, CodingKey {
        case id, subscriptionId, billingDay, amount, currency, auto, recordedAt, term, prepay, balanceUsed, undo
    }

    init(subscriptionId: Int64, billingDay: Int64, amount: Double, currency: String, auto: Bool, term: Int? = nil) {
        self.subscriptionId = subscriptionId
        self.billingDay = billingDay
        self.amount = amount
        self.currency = currency
        self.auto = auto
        self.term = term
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int64.self, forKey: .id) ?? 0
        subscriptionId = try c.decodeIfPresent(Int64.self, forKey: .subscriptionId) ?? 0
        billingDay = try c.decodeIfPresent(Int64.self, forKey: .billingDay) ?? 0
        amount = try c.decodeIfPresent(Double.self, forKey: .amount) ?? 0
        currency = try c.decodeIfPresent(String.self, forKey: .currency) ?? "CNY"
        auto = try c.decodeIfPresent(Bool.self, forKey: .auto) ?? false
        recordedAt = try c.decodeIfPresent(Int64.self, forKey: .recordedAt) ?? Int64(Date().timeIntervalSince1970 * 1000)
        term = try c.decodeIfPresent(Int.self, forKey: .term)
        prepay = try c.decodeIfPresent(Bool.self, forKey: .prepay) ?? false
        balanceUsed = try c.decodeIfPresent(Double.self, forKey: .balanceUsed) ?? 0
        undo = try c.decodeIfPresent(String.self, forKey: .undo)
    }
}

struct TopUp: Codable, Identifiable, Hashable {
    var id: Int64 = 0
    var subscriptionId: Int64
    var day: Int64
    var amount: Double
    var currency: String
    var recordedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)

    private enum CodingKeys: String, CodingKey {
        case id, subscriptionId, day, amount, currency, recordedAt
    }

    init(subscriptionId: Int64, day: Int64, amount: Double, currency: String) {
        self.subscriptionId = subscriptionId
        self.day = day
        self.amount = amount
        self.currency = currency
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int64.self, forKey: .id) ?? 0
        subscriptionId = try c.decodeIfPresent(Int64.self, forKey: .subscriptionId) ?? 0
        day = try c.decodeIfPresent(Int64.self, forKey: .day) ?? 0
        amount = try c.decodeIfPresent(Double.self, forKey: .amount) ?? 0
        currency = try c.decodeIfPresent(String.self, forKey: .currency) ?? "CNY"
        recordedAt = try c.decodeIfPresent(Int64.self, forKey: .recordedAt) ?? Int64(Date().timeIntervalSince1970 * 1000)
    }
}

enum SummaryPeriod: String, Codable, CaseIterable, Identifiable {
    case WEEK, MONTH, YEAR
    var id: String { rawValue }
    var label: String { self == .WEEK ? "每周" : self == .MONTH ? "每月" : "每年" }
}

enum SortOrder: String, Codable, CaseIterable, Identifiable {
    case NEXT_DATE, AMOUNT, NAME, CATEGORY, CREATED, MANUAL
    var id: String { rawValue }
    var label: String {
        switch self {
        case .NEXT_DATE: return "下次付款日期"
        case .AMOUNT: return "月均金额"
        case .NAME: return "名称"
        case .CATEGORY: return "分类"
        case .CREATED: return "添加时间"
        case .MANUAL: return "手动排序"
        }
    }

    var defaultAscending: Bool {
        switch self {
        case .AMOUNT, .CREATED: return false
        case .NEXT_DATE, .NAME, .CATEGORY, .MANUAL: return true
        }
    }
}

enum ThemeMode: String, Codable, CaseIterable, Identifiable {
    case SYSTEM, LIGHT, DARK
    var id: String { rawValue }
    var label: String {
        switch self {
        case .SYSTEM: return "跟随系统"
        case .LIGHT: return "浅色"
        case .DARK: return "深色"
        }
    }
}

struct AppSettings: Codable, Hashable {
    var displayCurrency: String = "CNY"
    var notifyHour: Int = 9
    var notifyMinute: Int = 0
    var period: SummaryPeriod = .MONTH
    var sort: SortOrder = .NEXT_DATE
    var sortAsc: Bool? = nil
    var theme: ThemeMode = .SYSTEM
    var customCategories: [String] = []
    var customPayMethods: [String] = []

    private enum CodingKeys: String, CodingKey {
        case displayCurrency, notifyHour, notifyMinute, period, sort, sortAsc, theme, customCategories, customPayMethods
    }

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        displayCurrency = try c.decodeIfPresent(String.self, forKey: .displayCurrency) ?? "CNY"
        notifyHour = try c.decodeIfPresent(Int.self, forKey: .notifyHour) ?? 9
        notifyMinute = try c.decodeIfPresent(Int.self, forKey: .notifyMinute) ?? 0
        period = try c.decodeIfPresent(SummaryPeriod.self, forKey: .period) ?? .MONTH
        sort = try c.decodeIfPresent(SortOrder.self, forKey: .sort) ?? .NEXT_DATE
        sortAsc = try c.decodeIfPresent(Bool.self, forKey: .sortAsc)
        theme = try c.decodeIfPresent(ThemeMode.self, forKey: .theme) ?? .SYSTEM
        customCategories = try c.decodeIfPresent([String].self, forKey: .customCategories) ?? []
        customPayMethods = try c.decodeIfPresent([String].self, forKey: .customPayMethods) ?? []
    }
}

struct BackupFile: Codable {
    var app: String = "Subnook"
    var version: Int = 2
    var exportedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    var settings: AppSettings = AppSettings()
    var subscriptions: [Subscription] = []
    var payments: [PaymentRecord] = []
    var icons: [String: String] = [:]
    var topUps: [TopUp] = []

    private enum CodingKeys: String, CodingKey {
        case app, version, exportedAt, settings, subscriptions, payments, icons, topUps
    }

    init(
        app: String = "Subnook",
        version: Int = 2,
        exportedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        settings: AppSettings = AppSettings(),
        subscriptions: [Subscription] = [],
        payments: [PaymentRecord] = [],
        icons: [String: String] = [:],
        topUps: [TopUp] = []
    ) {
        self.app = app
        self.version = version
        self.exportedAt = exportedAt
        self.settings = settings
        self.subscriptions = subscriptions
        self.payments = payments
        self.icons = icons
        self.topUps = topUps
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        app = try c.decodeIfPresent(String.self, forKey: .app) ?? "Subnook"
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
        exportedAt = try c.decodeIfPresent(Int64.self, forKey: .exportedAt) ?? 0
        settings = try c.decodeIfPresent(AppSettings.self, forKey: .settings) ?? AppSettings()
        subscriptions = try c.decodeIfPresent([Subscription].self, forKey: .subscriptions) ?? []
        payments = try c.decodeIfPresent([PaymentRecord].self, forKey: .payments) ?? []
        icons = try c.decodeIfPresent([String: String].self, forKey: .icons) ?? [:]
        topUps = try c.decodeIfPresent([TopUp].self, forKey: .topUps) ?? []
    }
}

struct Preset: Identifiable, Hashable {
    let id: String
    let name: String
    let category: Category
    let color: Int64
    let price: Double
    let currency: String
    let cycleCount: Int
    let cycleUnit: CycleUnit
    let payMethod: PayMethod
}

extension Subscription {
    var displayColor: Color {
        let value = UInt64(bitPattern: color)
        return Color(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}
