import SwiftUI

struct SubscriptionFormView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Subscription
    @State private var presetPickerPresented = false
    let existingSubscription: Subscription?
    let onSave: (Subscription) -> Void

    init(subscription: Subscription?, onSave: @escaping (Subscription) -> Void) {
        let value = subscription ?? Self.newDraft()
        existingSubscription = subscription
        _draft = State(initialValue: value)
        self.onSave = onSave
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button {
                        presetPickerPresented = true
                    } label: {
                        Label("从 \(PresetCatalog.all.count) 个常用服务预设中选择", systemImage: "sparkles")
                    }
                }

                Section("基本信息") {
                    TextField("名称", text: $draft.name)
                    Picker("类型", selection: $draft.kind) {
                        ForEach(SubKind.allCases) { kind in
                            Text(kind.label).tag(kind)
                        }
                    }
                    TextField("金额", value: $draft.amount, format: .number.precision(.fractionLength(0...2)))
                        .keyboardType(.decimalPad)
                    Picker("币种", selection: $draft.currency) {
                        ForEach(Self.currencies, id: \.self) { currency in
                            Text(currency).tag(currency)
                        }
                    }
                    DatePicker("下次付款", selection: billingDateBinding, displayedComponents: .date)
                }

                Section("周期") {
                    Stepper(value: $draft.cycleCount, in: 1...365) {
                        HStack {
                            Text("每次间隔")
                            Spacer()
                            Text("\(draft.cycleCount) \(draft.cycleUnit.label)")
                                .foregroundStyle(.secondary)
                        }
                    }
                    Picker("周期单位", selection: $draft.cycleUnit) {
                        ForEach(CycleUnit.allCases) { unit in
                            Text(unit.label).tag(unit)
                        }
                    }
                    Toggle("自动续费", isOn: $draft.autoRenew)
                }

                Section("分类与付款") {
                    Picker("分类", selection: $draft.category) {
                        ForEach(Category.allCases) { category in
                            Text(category.label).tag(category)
                        }
                    }
                    Picker("付款方式", selection: $draft.payMethod) {
                        ForEach(draft.isInstallment ? PayMethod.installmentMethods : PayMethod.subscriptionMethods) { method in
                            Text(method.label).tag(method)
                        }
                    }
                    if draft.payMethod == .OTHER {
                        TextField("自定义付款方式", text: $draft.payMethodNote)
                    }
                    if draft.category == .OTHER {
                        TextField("自定义分类", text: $draft.categoryNote)
                    }
                }

                if draft.isInstallment {
                    Section("分期计划") {
                        TextField("本金", value: $draft.instPrincipal, format: .number.precision(.fractionLength(0...2)))
                            .keyboardType(.decimalPad)
                        Stepper(value: $draft.instTerms, in: 1...360) {
                            HStack {
                                Text("总期数")
                                Spacer()
                                Text("\(draft.instTerms) 期")
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Picker("计息方式", selection: $draft.instMethod) {
                            ForEach(InstallmentMethod.allCases) { method in
                                Text(method.label).tag(method)
                            }
                        }
                        if let rateLabel = draft.instMethod.rateLabel {
                            TextField(rateLabel, value: $draft.instRate, format: .number.precision(.fractionLength(0...3)))
                                .keyboardType(.decimalPad)
                        }
                        Text("每期约 \(BillingEngine.formattedMoney(BillingEngine.paymentAmount(for: draft), currency: draft.currency))")
                            .foregroundStyle(.secondary)
                    }
                }

                Section("提醒") {
                    Toggle("开启付款提醒", isOn: $draft.remindEnabled)
                    if draft.remindEnabled {
                        Stepper(value: $draft.remindDaysBefore, in: 0...30) {
                            HStack {
                                Text("提前提醒")
                                Spacer()
                                Text("提前 \(draft.remindDaysBefore) 天")
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }

                Section("备注") {
                    TextField("可选", text: $draft.note, axis: .vertical)
                        .lineLimit(3...6)
                }
            }
            .navigationTitle(existingSubscription == nil ? "添加记录" : "编辑记录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        var value = draft
                        value.name = value.name.trimmingCharacters(in: .whitespacesAndNewlines)
                        value.amount = max(value.amount, 0)
                        value.anchorDay = BillingEngine.calendar.component(.day, from: billingDateBinding.wrappedValue)
                        if value.isInstallment {
                            value.instTerms = max(value.instTerms, 1)
                            value.instPrincipal = max(value.instPrincipal, value.amount)
                            value.amount = BillingEngine.paymentAmount(for: value)
                        }
                        guard !value.name.isEmpty, value.amount > 0 else { return }
                        onSave(value)
                        dismiss()
                    }
                    .disabled(draft.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || draft.amount <= 0)
                }
            }
            .sheet(isPresented: $presetPickerPresented) {
                PresetPickerView { preset in
                    draft.name = preset.name
                    draft.presetKey = preset.id
                    draft.category = preset.category
                    draft.color = preset.color
                    draft.amount = preset.price
                    draft.currency = preset.currency
                    draft.cycleCount = preset.cycleCount
                    draft.cycleUnit = preset.cycleUnit
                    draft.payMethod = preset.payMethod
                }
            }
        }
    }

    private var billingDateBinding: Binding<Date> {
        Binding(
            get: { BillingEngine.nextDate(for: draft) },
            set: { newDate in
                draft.nextBillingDay = BillingEngine.epochDay(newDate)
                draft.anchorDay = BillingEngine.calendar.component(.day, from: newDate)
                if draft.firstBillingDay == nil { draft.firstBillingDay = draft.nextBillingDay }
            }
        )
    }

    private static func newDraft() -> Subscription {
        let date = BillingEngine.calendar.date(byAdding: .month, value: 1, to: BillingEngine.today) ?? BillingEngine.today
        var value = Subscription(
            name: "",
            amount: 0,
            currency: "CNY",
            nextBillingDay: BillingEngine.epochDay(date)
        )
        value.anchorDay = BillingEngine.calendar.component(.day, from: date)
        value.firstBillingDay = value.nextBillingDay
        return value
    }

    private static let currencies = ["CNY", "USD", "EUR", "JPY", "GBP", "HKD", "TWD", "KRW", "AUD", "CAD", "SGD"]
}
