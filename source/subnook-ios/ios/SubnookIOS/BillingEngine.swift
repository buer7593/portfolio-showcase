import Foundation

struct MonthBucket: Identifiable {
    let id: String
    let month: Date
    let amount: Double
}

enum BillingEngine {
    static var calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = Locale(identifier: "zh_CN")
        calendar.timeZone = .current
        return calendar
    }()

    static var today: Date { calendar.startOfDay(for: Date()) }

    static func epochDay(_ date: Date) -> Int64 {
        let day = calendar.startOfDay(for: date)
        let epoch = calendar.date(from: DateComponents(year: 1970, month: 1, day: 1))!
        return Int64(calendar.dateComponents([.day], from: epoch, to: day).day ?? 0)
    }

    static func date(forEpochDay day: Int64) -> Date {
        let epoch = calendar.date(from: DateComponents(year: 1970, month: 1, day: 1))!
        return calendar.date(byAdding: .day, value: Int(day), to: epoch) ?? epoch
    }

    static func shift(_ date: Date, count: Int, unit: CycleUnit, anchorDay: Int, multiplier: Int = 1) -> Date {
        let amount = count * multiplier
        switch unit {
        case .DAY:
            return calendar.date(byAdding: .day, value: amount, to: date) ?? date
        case .WEEK:
            return calendar.date(byAdding: .weekOfYear, value: amount, to: date) ?? date
        case .MONTH:
            let shifted = calendar.date(byAdding: .month, value: amount, to: date) ?? date
            return applyingAnchor(to: shifted, anchorDay: anchorDay)
        case .YEAR:
            let shifted = calendar.date(byAdding: .year, value: amount, to: date) ?? date
            return applyingAnchor(to: shifted, anchorDay: anchorDay)
        }
    }

    static func applyingAnchor(to date: Date, anchorDay: Int) -> Date {
        let monthRange = calendar.range(of: .day, in: .month, for: date)
        var components = calendar.dateComponents([.year, .month], from: date)
        components.day = min(max(anchorDay, 1), monthRange?.count ?? 28)
        return calendar.date(from: components) ?? date
    }

    static func nextDate(for subscription: Subscription) -> Date {
        date(forEpochDay: subscription.nextBillingDay)
    }

    static func nextDate(after date: Date, for subscription: Subscription) -> Date {
        shift(date, count: max(subscription.cycleCount, 1), unit: subscription.cycleUnit, anchorDay: max(subscription.anchorDay, 1))
    }

    static func paymentAmount(for subscription: Subscription, term: Int? = nil) -> Double {
        guard subscription.isInstallment else { return subscription.amount }
        let terms = max(subscription.instTerms, 1)
        let principal = max(subscription.instPrincipal, 0)
        let currentTerm = max(term ?? subscription.instTermOffset + 1, 1)
        let rate = max(subscription.instRate, 0) / 100

        if let first = subscription.instFirstAmount, currentTerm == 1 {
            return first
        }

        switch subscription.instMethod {
        case .INTEREST_FREE:
            return principal / Double(terms)
        case .FEE:
            return principal / Double(terms) + principal * rate
        case .FEE_UPFRONT:
            return principal / Double(terms) + (currentTerm == 1 ? principal * rate * Double(terms) : 0)
        case .EQUAL_PRINCIPAL:
            let monthlyRate = rate / 12
            let remainingPrincipal = max(principal - principal / Double(terms) * Double(currentTerm - 1), 0)
            return principal / Double(terms) + remainingPrincipal * monthlyRate
        case .EQUAL_PAYMENT:
            let monthlyRate = rate / 12
            guard monthlyRate > 0 else { return principal / Double(terms) }
            let factor = pow(1 + monthlyRate, Double(terms))
            return principal * monthlyRate * factor / (factor - 1)
        }
    }

    static func monthlyEquivalent(for subscription: Subscription) -> Double {
        let amount = paymentAmount(for: subscription)
        switch subscription.cycleUnit {
        case .DAY:
            return amount * 30.436875 / Double(max(subscription.cycleCount, 1))
        case .WEEK:
            return amount * 4.348125 / Double(max(subscription.cycleCount, 1))
        case .MONTH:
            return amount / Double(max(subscription.cycleCount, 1))
        case .YEAR:
            return amount / (12 * Double(max(subscription.cycleCount, 1)))
        }
    }

    static func amountDue(in range: ClosedRange<Date>, subscriptions: [Subscription]) -> Double {
        subscriptions.filter { $0.active }.reduce(0) { total, subscription in
            let date = nextDate(for: subscription)
            guard range.contains(date) else { return total }
            return total + paymentAmount(for: subscription)
        }
    }

    static func monthBuckets(subscriptions: [Subscription], start: Date = today, count: Int = 6) -> [MonthBucket] {
        let firstMonth = calendar.date(from: calendar.dateComponents([.year, .month], from: start)) ?? start
        return (0..<count).map { index in
            let month = calendar.date(byAdding: .month, value: index, to: firstMonth) ?? firstMonth
            let nextMonth = calendar.date(byAdding: .month, value: 1, to: month) ?? month
            let amount = subscriptions.filter { $0.active }.reduce(0) { total, subscription in
                var cursor = nextDate(for: subscription)
                var value = total
                var guardCount = 0
                while cursor < nextMonth && guardCount < 240 {
                    if cursor >= month {
                        value += paymentAmount(for: subscription)
                    }
                    cursor = nextDate(after: cursor, for: subscription)
                    guardCount += 1
                }
                return value
            }
            let id = String(epochDay(month))
            return MonthBucket(id: id, month: month, amount: amount)
        }
    }

    static func daysUntil(_ date: Date) -> Int {
        calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: date)).day ?? 0
    }

    static func formattedDate(_ date: Date) -> String {
        date.formatted(.dateTime.year().month().day())
    }

    static func formattedMoney(_ value: Double, currency: String) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currency
        formatter.maximumFractionDigits = 2
        formatter.minimumFractionDigits = 0
        return formatter.string(from: NSNumber(value: value)) ?? "\(currency) \(value)"
    }
}
