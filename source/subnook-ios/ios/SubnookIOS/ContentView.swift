import SwiftUI
import UIKit

struct ContentView: View {
    @EnvironmentObject private var store: SubnookStore
    @State private var selectedTab = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            HomeView()
                .tabItem { Label("首页", systemImage: "house.fill") }
                .tag(0)
            CalendarView()
                .tabItem { Label("日历", systemImage: "calendar") }
                .tag(1)
            StatsView()
                .tabItem { Label("统计", systemImage: "chart.bar.fill") }
                .tag(2)
            SettingsView()
                .tabItem { Label("设置", systemImage: "gearshape.fill") }
                .tag(3)
        }
        .tint(.indigo)
        .preferredColorScheme(preferredColorScheme)
    }

    private var preferredColorScheme: ColorScheme? {
        switch store.settings.theme {
        case .SYSTEM: return nil
        case .LIGHT: return .light
        case .DARK: return .dark
        }
    }
}

struct HomeView: View {
    @EnvironmentObject private var store: SubnookStore
    @State private var editorPresented = false
    @State private var editingSubscription: Subscription?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SummaryCard()

                    if store.activeSubscriptions.isEmpty && store.activeInstallments.isEmpty {
                        EmptySubscriptionsView { presentEditor(nil) }
                    } else {
                        if !store.activeSubscriptions.isEmpty {
                            SectionTitle(title: "订阅中", count: store.activeSubscriptions.count)
                            ForEach(store.activeSubscriptions) { subscription in
                                SubscriptionRow(subscription: subscription) {
                                    store.markPaid(subscription)
                                }
                                .contentShape(Rectangle())
                                .onTapGesture { presentEditor(subscription) }
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    Button(role: .destructive) { store.delete(subscription) } label: {
                                        Label("删除", systemImage: "trash")
                                    }
                                }
                            }
                        }

                        if !store.activeInstallments.isEmpty {
                            SectionTitle(title: "分期还款", count: store.activeInstallments.count)
                            ForEach(store.activeInstallments) { subscription in
                                SubscriptionRow(subscription: subscription) {
                                    store.markPaid(subscription)
                                }
                                .contentShape(Rectangle())
                                .onTapGesture { presentEditor(subscription) }
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    Button(role: .destructive) { store.delete(subscription) } label: {
                                        Label("删除", systemImage: "trash")
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("Subnook")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { presentEditor(nil) } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("添加订阅")
                }
            }
            .sheet(isPresented: $editorPresented) {
                SubscriptionFormView(subscription: editingSubscription) { value in
                    if editingSubscription == nil {
                        store.add(value)
                    } else {
                        store.update(value)
                    }
                }
            }
        }
    }

    private func presentEditor(_ subscription: Subscription?) {
        editingSubscription = subscription
        editorPresented = true
    }
}

private struct SummaryCard: View {
    @EnvironmentObject private var store: SubnookStore

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("当年每月平均支出")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.white.opacity(0.72))
                Spacer()
                Text(store.displayCurrency)
                    .font(.caption.weight(.bold))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(.white.opacity(0.18), in: Capsule())
            }
            Text(BillingEngine.formattedMoney(store.monthlyAverage(), currency: store.displayCurrency))
                .font(.system(size: 30, weight: .bold, design: .rounded))
                .foregroundStyle(.white)

            HStack(spacing: 0) {
                SummaryMetric(title: "未来 7 天", value: store.totalUpcoming(days: 7), currency: store.displayCurrency)
                SummaryMetric(title: "未来 30 天", value: store.totalUpcoming(days: 30), currency: store.displayCurrency)
                SummaryMetric(title: "未来一年", value: store.totalUpcoming(days: 365), currency: store.displayCurrency)
            }
        }
        .padding(20)
        .background(
            LinearGradient(
                colors: [Color.indigo, Color.purple.opacity(0.82)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            ), in: RoundedRectangle(cornerRadius: 26, style: .continuous)
        )
        .shadow(color: .indigo.opacity(0.18), radius: 16, y: 8)
    }
}

private struct SummaryMetric: View {
    let title: String
    let value: Double
    let currency: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.white.opacity(0.62))
            Text(BillingEngine.formattedMoney(value, currency: currency))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct SectionTitle: View {
    let title: String
    let count: Int

    var body: some View {
        HStack {
            Text(title)
                .font(.title3.weight(.bold))
            Text("\(count)")
                .font(.caption.weight(.bold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(.thinMaterial, in: Capsule())
            Spacer()
        }
    }
}

private struct SubscriptionRow: View {
    let subscription: Subscription
    let onPaid: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(subscription.displayColor.gradient)
                Text(String(subscription.name.prefix(1)))
                    .font(.headline.weight(.bold))
                    .foregroundStyle(.white)
            }
            .frame(width: 46, height: 46)

            VStack(alignment: .leading, spacing: 4) {
                Text(subscription.name)
                    .font(.body.weight(.semibold))
                    .lineLimit(1)
                Text("\(subscription.categoryLabel) · \(BillingEngine.formattedDate(BillingEngine.nextDate(for: subscription)))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 5) {
                Text(BillingEngine.formattedMoney(BillingEngine.paymentAmount(for: subscription), currency: subscription.currency))
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Button(action: onPaid) {
                    Text("已付款")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.indigo)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private struct EmptySubscriptionsView: View {
    let onAdd: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "tray")
                .font(.system(size: 34))
                .foregroundStyle(.indigo)
            Text("还没有订阅记录")
                .font(.headline)
            Text("添加一个订阅或分期，Subnook 会帮你跟踪付款日期。")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("添加第一条记录", action: onAdd)
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 54)
    }
}
