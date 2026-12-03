import SwiftUI

struct CalendarView: View {
    @EnvironmentObject private var store: SubnookStore

    var body: some View {
        NavigationStack {
            List {
                ForEach(upcomingDays, id: \.self) { day in
                    let items = subscriptions(on: day)
                    if !items.isEmpty {
                        Section {
                            ForEach(items) { subscription in
                                HStack(spacing: 12) {
                                    Circle()
                                        .fill(subscription.displayColor)
                                        .frame(width: 12, height: 12)
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(subscription.name)
                                            .font(.body.weight(.medium))
                                        Text(subscription.isInstallment ? "分期 · \(subscription.categoryLabel)" : subscription.categoryLabel)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Text(BillingEngine.formattedMoney(BillingEngine.paymentAmount(for: subscription), currency: subscription.currency))
                                        .font(.subheadline.weight(.semibold))
                                }
                                .padding(.vertical, 4)
                            }
                        } header: {
                            HStack {
                                Text(BillingEngine.formattedDate(day))
                                if BillingEngine.calendar.isDateInToday(day) {
                                    Text("今天")
                                        .font(.caption.weight(.bold))
                                        .foregroundStyle(.indigo)
                                }
                            }
                        }
                    }
                }
            }
            .overlay {
                if upcomingDays.allSatisfy({ subscriptions(on: $0).isEmpty }) {
                    ContentUnavailableView("未来 30 天没有付款", systemImage: "calendar.badge.checkmark", description: Text("新增订阅后，付款日期会显示在这里。"))
                }
            }
            .navigationTitle("账单日历")
        }
    }

    private var upcomingDays: [Date] {
        (0..<31).compactMap { offset in
            BillingEngine.calendar.date(byAdding: .day, value: offset, to: BillingEngine.today)
        }
    }

    private func subscriptions(on day: Date) -> [Subscription] {
        let target = BillingEngine.epochDay(day)
        return store.subscriptions.filter { $0.active && $0.nextBillingDay == target }
    }
}
