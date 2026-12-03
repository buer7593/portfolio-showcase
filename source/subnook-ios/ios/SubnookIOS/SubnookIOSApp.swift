import SwiftUI

@main
@MainActor
struct SubnookIOSApp: App {
    @StateObject private var store = SubnookStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
        }
    }
}
