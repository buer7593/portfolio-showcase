import SwiftUI
import UniformTypeIdentifiers

struct SettingsView: View {
    @EnvironmentObject private var store: SubnookStore
    @State private var isExporting = false
    @State private var isImporting = false
    @State private var exportDocument: BackupDocument?
    @State private var errorMessage: String?
    @State private var notificationMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("显示") {
                    Picker("统计币种", selection: Binding(
                        get: { store.settings.displayCurrency },
                        set: { store.setDisplayCurrency($0) }
                    )) {
                        ForEach(currencies, id: \.self) { currency in
                            Text(currency).tag(currency)
                        }
                    }
                    Picker("主题", selection: Binding(
                        get: { store.settings.theme },
                        set: {
                            store.settings.theme = $0
                            store.saveSettings()
                        }
                    )) {
                        ForEach(ThemeMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                }

                Section("提醒") {
                    Button {
                        Task {
                            let granted = await store.requestNotifications()
                            notificationMessage = granted ? "提醒权限已开启。" : "系统没有授予提醒权限，请到设置中允许 Subnook 通知。"
                        }
                    } label: {
                        Label("开启账单提醒", systemImage: "bell.badge")
                    }
                    if let notificationMessage {
                        Text(notificationMessage)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("备份") {
                    Button {
                        do {
                            exportDocument = BackupDocument(data: try store.exportData())
                            isExporting = true
                        } catch {
                            errorMessage = error.localizedDescription
                        }
                    } label: {
                        Label("导出 JSON", systemImage: "square.and.arrow.up")
                    }
                    Button {
                        isImporting = true
                    } label: {
                        Label("导入 JSON", systemImage: "square.and.arrow.down")
                    }
                    Text("导入会覆盖当前设备上的订阅、付款记录和设置。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }

                Section("关于") {
                    LabeledContent("版本", value: "iOS MVP 0.1")
                    LabeledContent("本地数据", value: "Application Support/Subnook")
                    Text("这是基于社区 Android 版 Subnook 的独立 iOS 客户端实现。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("设置")
            .fileExporter(
                isPresented: $isExporting,
                document: exportDocument,
                contentType: .json,
                defaultFilename: "Subnook-backup.json"
            ) { result in
                if case .failure(let error) = result { errorMessage = error.localizedDescription }
            }
            .fileImporter(isPresented: $isImporting, allowedContentTypes: [.json]) { result in
                switch result {
                case .success(let url):
                    do {
                        let data = try Data(contentsOf: url)
                        try store.importData(data)
                    } catch {
                        errorMessage = error.localizedDescription
                    }
                case .failure(let error):
                    errorMessage = error.localizedDescription
                }
            }
            .alert("操作失败", isPresented: Binding(
                get: { errorMessage != nil },
                set: { if !$0 { errorMessage = nil } }
            )) {
                Button("确定", role: .cancel) { errorMessage = nil }
            } message: {
                Text(errorMessage ?? "未知错误")
            }
        }
    }

    private let currencies = ["CNY", "USD", "EUR", "JPY", "GBP", "HKD", "TWD", "KRW", "AUD", "CAD", "SGD"]
}

struct BackupDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    var data: Data

    init(data: Data = Data()) {
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
