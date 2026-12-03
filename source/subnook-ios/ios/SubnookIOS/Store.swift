import Foundation
import SwiftUI

@MainActor
final class SubnookStore: ObservableObject {
    @Published private(set) var subscriptions: [Subscription] = []
    @Published private(set) var payments: [PaymentRecord] = []
    @Published private(set) var topUps: [TopUp] = []
    @Published var settings = AppSettings()
    @Published var lastError: String?

    private let fileURL: URL

    init(seedDemoData: Bool = false) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let directory = support.appendingPathComponent("Subnook", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        fileURL = directory.appendingPathComponent("backup.json")
        load()
        if seedDemoData && subscriptions.isEmpty {
            subscriptions = Self.demoSubscriptions()
        }
    }

    var activeSubscriptions: [Subscription] {
        sortedSubscriptions.filter { $0.active && !$0.isInstallment }
    }

    var activeInstallments: [Subscription] {
        sortedSubscriptions.filter { $0.active && $0.isInstallment }
    }

    var sortedSubscriptions: [Subscription] {
        let active = subscriptions.filter(\.active)
        let inactive = subscriptions.filter { !$0.active }
        let sortedActive: [Subscription]
        let ascending = settings.sortAsc ?? settings.sort.defaultAscending
        switch settings.sort {
        case .NEXT_DATE:
            sortedActive = active.sorted { ascending ? $0.nextBillingDay < $1.nextBillingDay : $0.nextBillingDay > $1.nextBillingDay }
        case .AMOUNT:
            sortedActive = active.sorted { ascending ? BillingEngine.monthlyEquivalent(for: $0) < BillingEngine.monthlyEquivalent(for: $1) : BillingEngine.monthlyEquivalent(for: $0) > BillingEngine.monthlyEquivalent(for: $1) }
        case .NAME:
            sortedActive = active.sorted { ascending ? $0.name.localizedStandardCompare($1.name) == .orderedAscending : $0.name.localizedStandardCompare($1.name) == .orderedDescending }
        case .CATEGORY:
            sortedActive = active.sorted { ascending ? $0.categoryLabel < $1.categoryLabel : $0.categoryLabel > $1.categoryLabel }
        case .CREATED:
            sortedActive = active.sorted { ascending ? $0.createdAt < $1.createdAt : $0.createdAt > $1.createdAt }
        case .MANUAL:
            sortedActive = active.sorted { $0.sortIndex < $1.sortIndex }
        }
        return sortedActive + inactive.sorted { $0.name < $1.name }
    }

    var displayCurrency: String { settings.displayCurrency }

    func add(_ subscription: Subscription) {
        var value = subscription
        value.id = nextID(for: subscriptions.map(\.id))
        value.sortIndex = (subscriptions.map(\.sortIndex).max() ?? -1) + 1
        if value.firstBillingDay == nil { value.firstBillingDay = value.nextBillingDay }
        subscriptions.append(value)
        persist()
        rescheduleNotifications()
    }

    func update(_ subscription: Subscription) {
        guard let index = subscriptions.firstIndex(where: { $0.id == subscription.id }) else {
            add(subscription)
            return
        }
        subscriptions[index] = subscription
        persist()
        rescheduleNotifications()
    }

    func delete(_ subscription: Subscription) {
        subscriptions.removeAll { $0.id == subscription.id }
        payments.removeAll { $0.subscriptionId == subscription.id }
        topUps.removeAll { $0.subscriptionId == subscription.id }
        persist()
        rescheduleNotifications()
    }

    func markPaid(_ subscription: Subscription) {
        guard let index = subscriptions.firstIndex(where: { $0.id == subscription.id }) else { return }
        let current = subscriptions[index]
        let amount = BillingEngine.paymentAmount(for: current)
        let paymentID = nextID(for: payments.map(\.id))
        var payment = PaymentRecord(
            subscriptionId: current.id,
            billingDay: current.nextBillingDay,
            amount: amount,
            currency: current.currency,
            auto: current.autoRenew
        )
        payment.id = paymentID
        if current.payMethod == .BALANCE, current.balance >= amount {
            payment.balanceUsed = amount
            subscriptions[index].balance -= amount
        }
        payments.append(payment)
        subscriptions[index].nextBillingDay = BillingEngine.epochDay(
            BillingEngine.nextDate(after: BillingEngine.nextDate(for: current), for: current)
        )
        persist()
        rescheduleNotifications()
    }

    func setDisplayCurrency(_ currency: String) {
        settings.displayCurrency = currency
        persist()
    }

    func saveSettings() {
        persist()
        rescheduleNotifications()
    }

    func requestNotifications() async -> Bool {
        let granted = await NotificationScheduler.requestPermission()
        if granted { await NotificationScheduler.reschedule(subscriptions: subscriptions, settings: settings) }
        return granted
    }

    func exportData() throws -> Data {
        let backup = BackupFile(
            app: "Subnook",
            version: 2,
            exportedAt: Int64(Date().timeIntervalSince1970 * 1000),
            settings: settings,
            subscriptions: subscriptions.sorted { $0.id < $1.id },
            payments: payments.sorted { $0.id < $1.id },
            icons: [:],
            topUps: topUps.sorted { $0.id < $1.id }
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try encoder.encode(backup)
    }

    func importData(_ data: Data) throws {
        let decoder = JSONDecoder()
        let backup = try decoder.decode(BackupFile.self, from: data)
        guard backup.app == "Subnook" || backup.app == "SubKeeper" else {
            throw StoreError.invalidBackup
        }
        let validIDs = Set(backup.subscriptions.map(\.id))
        subscriptions = backup.subscriptions.map { value in
            var normalized = value
            if normalized.isInstallment && (normalized.instTerms <= 0 || normalized.instPrincipal <= 0) {
                normalized.kind = .SUBSCRIPTION
            }
            return normalized
        }
        payments = backup.payments
        topUps = backup.topUps.filter { validIDs.contains($0.subscriptionId) }
        settings = backup.settings
        persist()
        rescheduleNotifications()
    }

    func totalUpcoming(days: Int) -> Double {
        let end = BillingEngine.calendar.date(byAdding: .day, value: days, to: BillingEngine.today) ?? BillingEngine.today
        return BillingEngine.amountDue(in: BillingEngine.today...end, subscriptions: subscriptions)
    }

    func monthlyAverage() -> Double {
        subscriptions.filter(\.active).reduce(0) { $0 + BillingEngine.monthlyEquivalent(for: $1) }
    }

    func categoryTotals() -> [(String, Double)] {
        let grouped = Dictionary(grouping: subscriptions.filter(\.active), by: \.categoryLabel)
        return grouped.map { key, values in
            (key, values.reduce(0) { $0 + BillingEngine.monthlyEquivalent(for: $1) })
        }.sorted { $0.1 > $1.1 }
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL) else { return }
        do {
            let decoder = JSONDecoder()
            let backup = try decoder.decode(BackupFile.self, from: data)
            subscriptions = backup.subscriptions
            payments = backup.payments
            topUps = backup.topUps
            settings = backup.settings
        } catch {
            lastError = "本地数据读取失败：\(error.localizedDescription)"
        }
    }

    private func persist() {
        do {
            let data = try exportData()
            try data.write(to: fileURL, options: .atomic)
        } catch {
            lastError = "保存失败：\(error.localizedDescription)"
        }
    }

    private func nextID(for values: [Int64]) -> Int64 {
        max(values.max() ?? 0, 0) + 1
    }

    private func rescheduleNotifications() {
        Task { await NotificationScheduler.reschedule(subscriptions: subscriptions, settings: settings) }
    }

    private static func demoSubscriptions() -> [Subscription] {
        let first = BillingEngine.calendar.date(byAdding: .day, value: 4, to: BillingEngine.today) ?? BillingEngine.today
        let second = BillingEngine.calendar.date(byAdding: .day, value: 12, to: BillingEngine.today) ?? BillingEngine.today
        var netflix = Subscription(name: "Netflix", amount: 15.49, currency: "USD", nextBillingDay: BillingEngine.epochDay(first))
        netflix.id = 1
        netflix.category = .VIDEO
        netflix.payMethod = .CREDIT_CARD
        netflix.color = -15006466
        netflix.anchorDay = BillingEngine.calendar.component(.day, from: first)
        var chatGPT = Subscription(name: "ChatGPT Plus", amount: 20, currency: "USD", nextBillingDay: BillingEngine.epochDay(second))
        chatGPT.id = 2
        chatGPT.category = .AI
        chatGPT.payMethod = .CREDIT_CARD
        chatGPT.color = -46464
        chatGPT.anchorDay = BillingEngine.calendar.component(.day, from: second)
        return [netflix, chatGPT]
    }
}

enum StoreError: LocalizedError {
    case invalidBackup
    var errorDescription: String? {
        switch self {
        case .invalidBackup: return "这不是 Subnook 备份文件。"
        }
    }
}
