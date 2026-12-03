import Foundation
import UserNotifications

enum NotificationScheduler {
    static func requestPermission() async -> Bool {
        let center = UNUserNotificationCenter.current()
        return (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    static func reschedule(subscriptions: [Subscription], settings: AppSettings) async {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()

        for subscription in subscriptions where subscription.active && subscription.remindEnabled {
            let billingDate = BillingEngine.nextDate(for: subscription)
            guard let reminderDate = BillingEngine.calendar.date(byAdding: .day, value: -subscription.remindDaysBefore, to: billingDate), reminderDate > Date() else {
                continue
            }

            var components = BillingEngine.calendar.dateComponents([.year, .month, .day], from: reminderDate)
            components.hour = settings.notifyHour
            components.minute = settings.notifyMinute
            components.second = 0

            let content = UNMutableNotificationContent()
            content.title = subscription.name
            content.body = "将在 \(BillingEngine.formattedDate(billingDate)) 付款 · \(BillingEngine.formattedMoney(BillingEngine.paymentAmount(for: subscription), currency: subscription.currency))"
            content.sound = .default

            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            let request = UNNotificationRequest(
                identifier: "subnook.subscription.\(subscription.id)",
                content: content,
                trigger: trigger
            )
            try? await center.add(request)
        }
    }
}
