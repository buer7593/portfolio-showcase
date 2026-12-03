import SwiftUI
import UIKit

struct StatsView: View {
    @EnvironmentObject private var store: SubnookStore

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    StatsHero()
                    MonthlyChart(buckets: BillingEngine.monthBuckets(subscriptions: store.subscriptions))
                    CategoryBreakdown(items: store.categoryTotals(), currency: store.displayCurrency)
                    PaymentHistorySection(payments: store.payments, subscriptions: store.subscriptions)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("统计")
        }
    }
}

private struct StatsHero: View {
    @EnvironmentObject private var store: SubnookStore

    var body: some View {
        HStack(spacing: 12) {
            StatTile(title: "活跃项目", value: "\(store.subscriptions.filter(\.active).count)")
            StatTile(title: "每月平均", value: BillingEngine.formattedMoney(store.monthlyAverage(), currency: store.displayCurrency))
            StatTile(title: "未来 30 天", value: BillingEngine.formattedMoney(store.totalUpcoming(days: 30), currency: store.displayCurrency))
        }
    }
}

private struct StatTile: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(value)
                .font(.headline.weight(.bold))
                .lineLimit(1)
                .minimumScaleFactor(0.65)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

private struct MonthlyChart: View {
    let buckets: [MonthBucket]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("未来六个月")
                .font(.title3.weight(.bold))
            if buckets.allSatisfy({ $0.amount == 0 }) {
                Text("添加记录后，这里会显示每个月的计划支出。")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 120, alignment: .center)
            } else {
                let maxValue = max(buckets.map(\.amount).max() ?? 0, 1)
                HStack(alignment: .bottom, spacing: 10) {
                    ForEach(buckets) { bucket in
                        VStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 7, style: .continuous)
                                .fill(LinearGradient(colors: [.indigo, .purple], startPoint: .top, endPoint: .bottom))
                                .frame(maxWidth: .infinity)
                                .frame(height: max(8, CGFloat(bucket.amount / maxValue) * 112))
                            Text(bucket.month.formatted(.dateTime.month()))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .frame(height: 150, alignment: .bottom)
            }
        }
        .padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private struct CategoryBreakdown: View {
    let items: [(String, Double)]
    let currency: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("按分类")
                .font(.title3.weight(.bold))
            if items.isEmpty {
                Text("还没有可统计的活跃记录。")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack {
                        Text(item.0)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(BillingEngine.formattedMoney(item.1, currency: currency))
                            .font(.subheadline.weight(.semibold))
                    }
                    Divider()
                }
            }
        }
        .padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private struct PaymentHistorySection: View {
    let payments: [PaymentRecord]
    let subscriptions: [Subscription]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("最近付款")
                .font(.title3.weight(.bold))
            if payments.isEmpty {
                Text("确认付款后，记录会显示在这里。")
                    .foregroundStyle(.secondary)
            } else {
                let names = Dictionary(uniqueKeysWithValues: subscriptions.map { ($0.id, $0.name) })
                ForEach(payments.sorted { $0.billingDay > $1.billingDay }.prefix(8)) { payment in
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(names[payment.subscriptionId] ?? "已删除项目")
                                .font(.subheadline.weight(.medium))
                            Text(BillingEngine.formattedDate(BillingEngine.date(forEpochDay: payment.billingDay)))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(BillingEngine.formattedMoney(payment.amount, currency: payment.currency))
                            .font(.subheadline.weight(.semibold))
                    }
                }
            }
        }
        .padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}
