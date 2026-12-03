import SwiftUI

struct PresetPickerView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    let onPick: (Preset) -> Void

    var body: some View {
        NavigationStack {
            List(PresetCatalog.search(query)) { preset in
                Button {
                    onPick(preset)
                    dismiss()
                } label: {
                    HStack(spacing: 12) {
                        Circle()
                            .fill(Color(
                                red: Double((UInt64(bitPattern: preset.color) >> 16) & 0xFF) / 255,
                                green: Double((UInt64(bitPattern: preset.color) >> 8) & 0xFF) / 255,
                                blue: Double(UInt64(bitPattern: preset.color) & 0xFF) / 255
                            ))
                            .frame(width: 14, height: 14)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(preset.name)
                                .foregroundStyle(.primary)
                            Text("\(preset.category.label) · \(BillingEngine.formattedMoney(preset.price, currency: preset.currency)) / \(preset.cycleUnit.label)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.tertiary)
                    }
                }
            }
            .searchable(text: $query, prompt: "搜索服务名称")
            .navigationTitle("选择预设")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
            }
        }
    }
}
