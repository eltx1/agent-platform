// The compiler sees fixed, reviewable Swift and project settings. Even titles
// and labels are bundle data, never interpolated into source or build scripts.
import {appPages,readApp} from '../public/interactive-app.js';

export function iosProject(spec,id){
  if(typeof id!=='string'||!/^app[0-9a-f]{8,64}$/.test(id))throw Error('app');
  const design=readApp(JSON.stringify(spec));
  const {title,theme,language}=design;
  const pages=appPages(design).map(page=>({
    ...page,
    rows:page.rows.map(row=>({
      fields:page.app==='register'?row:[row[0]],
      cents:page.app==='ledger'?row[2]:0,
      expense:page.app==='ledger'&&row[1]==='out',
      done:page.app==='tasks'&&row[1]
    }))
  }));
  return {
    'StudioApp.xcodeproj/project.pbxproj':project(id),
    'StudioApp.swift':swift,
    'Design.json':JSON.stringify({title,theme,language,pages},null,2),
    'README.md':instructions
  };
}

const instructions=`# StudioApp · iPhone and iPad

Open StudioApp.xcodeproj on a Mac with Xcode 16 or later. Select StudioApp, then
Signing & Capabilities and your Personal Team. Choose a unique bundle identifier
if necessary. Connect your iPhone or iPad (iOS 16+) and choose Product → Run.
Free personal signing requires rebuilding and reinstalling after 7 days.
This source archive does not include signing credentials, a signed app, or
store distribution. See https://developer.apple.com/help/account/basics/about-your-developer-account

The app uses SwiftUI and Foundation only. Studio exports the design without saved rows.
Review titles and labels before sharing. Saved rows stay on the device
in Application Support. To install a different design alongside this one,
change the bundle identifier. Updating with the same ID keeps existing data.

# آيفون وآيباد

افتح StudioApp.xcodeproj على ماك باستخدام Xcode 16 أو أحدث. اختر StudioApp ثم
Signing & Capabilities وحدد فريقك الشخصي. غيّر معرّف الحزمة إذا لزم الأمر.
وصّل جهازك بإصدار iOS 16 أو أحدث واختر Product → Run. يمكن تجربة التطبيق على
جهازك بالتوقيع الشخصي المجاني. أعد بناء التطبيق وتثبيته بعد ٧ أيام لتجديد التوقيع.
الأرشيف يحتوي على ملفات المشروع ويحتاج إلى بناء وتوقيع من ماك.

راجع بيانات Design.json قبل المشاركة. تُحفظ الصفوف على الجهاز دون اتصال.
لتثبيت تصميم آخر بشكل مستقل غيّر معرّف الحزمة. التحديث بنفس المعرّف يحتفظ ببياناتك.
`;

function project(id){
  const config=(debug)=>`{isa = XCBuildConfiguration; buildSettings = {
    CODE_SIGN_STYLE = Automatic;
    CURRENT_PROJECT_VERSION = 1;
    GENERATE_INFOPLIST_FILE = YES;
    INFOPLIST_KEY_UIApplicationSceneManifest_Generation = YES;
    INFOPLIST_KEY_UILaunchScreen_Generation = YES;
    MARKETING_VERSION = 1.0;
    PRODUCT_BUNDLE_IDENTIFIER = net.lordai.studio.${id};
    PRODUCT_NAME = "$(TARGET_NAME)";
    SWIFT_OPTIMIZATION_LEVEL = "${debug?'-Onone':'-O'}";
    SWIFT_VERSION = 5.0;
    TARGETED_DEVICE_FAMILY = "1,2";
  }; name = ${debug?'Debug':'Release'}; }`;
  return `// !$*UTF8*$!
{
  archiveVersion = 1;
  classes = {};
  objectVersion = 56;
  objects = {
    A00000000000000000000001 = {
      isa = PBXProject;
      buildConfigurationList = A00000000000000000000002;
      compatibilityVersion = "Xcode 14.0";
      developmentRegion = en;
      knownRegions = (en, ar, Base,);
      mainGroup = A00000000000000000000003;
      productRefGroup = A00000000000000000000004;
      projectDirPath = "";
      projectRoot = "";
      targets = (A00000000000000000000005,);
    };
    A00000000000000000000002 = {isa = XCConfigurationList; buildConfigurations = (A00000000000000000000006, A00000000000000000000007,); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };
    A00000000000000000000003 = {isa = PBXGroup; children = (A0000000000000000000000A, A0000000000000000000000B, A00000000000000000000004,); sourceTree = "<group>"; };
    A00000000000000000000004 = {isa = PBXGroup; children = (A0000000000000000000000C,); name = Products; sourceTree = "<group>"; };
    A00000000000000000000005 = {
      isa = PBXNativeTarget;
      buildConfigurationList = A00000000000000000000008;
      buildPhases = (A0000000000000000000000D, A0000000000000000000000E, A0000000000000000000000F,);
      buildRules = ();
      dependencies = ();
      name = StudioApp;
      productName = StudioApp;
      productReference = A0000000000000000000000C;
      productType = "com.apple.product-type.application";
    };
    A00000000000000000000006 = {isa = XCBuildConfiguration; buildSettings = {IPHONEOS_DEPLOYMENT_TARGET = 16.0; SDKROOT = iphoneos; }; name = Debug; };
    A00000000000000000000007 = {isa = XCBuildConfiguration; buildSettings = {IPHONEOS_DEPLOYMENT_TARGET = 16.0; SDKROOT = iphoneos; }; name = Release; };
    A00000000000000000000008 = {isa = XCConfigurationList; buildConfigurations = (A00000000000000000000012, A00000000000000000000013,); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };
    A0000000000000000000000A = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = StudioApp.swift; sourceTree = "<group>"; };
    A0000000000000000000000B = {isa = PBXFileReference; lastKnownFileType = text.json; path = Design.json; sourceTree = "<group>"; };
    A0000000000000000000000C = {isa = PBXFileReference; explicitFileType = wrapper.application; path = StudioApp.app; sourceTree = BUILT_PRODUCTS_DIR; };
    A0000000000000000000000D = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (A00000000000000000000010,); runOnlyForDeploymentPostprocessing = 0; };
    A0000000000000000000000E = {isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };
    A0000000000000000000000F = {isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = (A00000000000000000000011,); runOnlyForDeploymentPostprocessing = 0; };
    A00000000000000000000010 = {isa = PBXBuildFile; fileRef = A0000000000000000000000A; };
    A00000000000000000000011 = {isa = PBXBuildFile; fileRef = A0000000000000000000000B; };
    A00000000000000000000012 = ${config(true)};
    A00000000000000000000013 = ${config(false)};
  };
  rootObject = A00000000000000000000001;
}
`;
}

const swift=String.raw`import SwiftUI
import Foundation

struct Row: Codable {
    var fields: [String]
    var cents = 0
    var expense = false
    var done = false
}

struct Page: Codable {
    let app, title: String
    let columns: [String]
    let unit, operation: String?
    var rows: [Row]
}

struct Book: Codable {
    let title, language, theme: String
    var pages: [Page]

    static func localFile() throws -> URL {
        let directory = try FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
        return directory.appendingPathComponent("Studio.json")
    }

    static func load() throws -> Book {
        let file = try localFile()
        let source = FileManager.default.fileExists(atPath: file.path)
            ? file : Bundle.main.bundleURL.appendingPathComponent("Design.json")
        return try JSONDecoder().decode(Book.self, from: Data(contentsOf: source))
    }
}

@main struct StudioApp: App {
    private let initial = try? Book.load()

    var body: some Scene {
        WindowGroup {
            if let book = initial, !book.pages.isEmpty {
                Workspace(book: book)
                    .environment(\.layoutDirection, book.language == "ar" ? .rightToLeft : .leftToRight)
                    .environment(\.locale, Locale(identifier: book.language == "ar" ? "ar_EG" : "en_US"))
                    .preferredColorScheme(book.theme == "night" ? .dark : .light)
                    .tint(book.theme == "mint" ? Color.teal : (book.theme == "sunset" ? .orange : .indigo))
            } else {
                Text("تعذر فتح البيانات · Could not open the app data.")
            }
        }
    }
}

struct Draft {
    var fields = Array(repeating: "", count: 6)
    var expense = false
    var editing: Int?
    var filter = ""
    var error = ""
}

struct Workspace: View {
    @State var book: Book
    @State private var index = 0
    @State private var drafts = Array(repeating: Draft(), count: 6)
    @State private var saveFailed = false
    private var ar: Bool { book.language == "ar" }

    var body: some View {
        NavigationStack {
            VStack {
                if book.pages.count > 1 {
                    Picker(ar ? "الصفحة" : "Page", selection: $index) {
                        ForEach(book.pages.indices, id: \.self) { i in
                            Text(verbatim: book.pages[i].title).tag(i)
                        }
                    }.pickerStyle(.menu)
                }
                SheetView(page: book.pages[index], ar: ar, draft: $drafts[index], commit: save)
                    .id(index)
            }
            .navigationTitle(book.title)
            .alert(ar ? "تعذر حفظ التعديل" : "Could not save this change", isPresented: $saveFailed) {
                Button(ar ? "حسنًا" : "OK", role: .cancel) {}
            }
        }
    }

    private func save(_ rows: [Row]) -> Bool {
        var next = book
        next.pages[index].rows = rows
        do {
            try JSONEncoder().encode(next).write(to: Book.localFile(), options: .atomic)
            book = next
            return true
        } catch {
            saveFailed = true
            return false
        }
    }
}

struct SheetView: View {
    let page: Page
    let ar: Bool
    @Binding var draft: Draft
    let commit: ([Row]) -> Bool

    private var ledger: Bool { page.app == "ledger" }
    private var tasks: Bool { page.app == "tasks" }
    private var calculator: Bool { page.app == "calculator" }
    private func t(_ arabic: String, _ english: String) -> String { ar ? arabic : english }

    private func display(_ number: Double) -> String {
        let locale = Locale(identifier: ar ? "ar_EG" : "en_US")
        return String(format: "%.2f", locale: locale, number) + " " + (page.unit ?? "")
    }

    private func normalized(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).map { c in
            if c == "٫" || c == "," { return "." }
            if let digit = c.wholeNumberValue, digit < 10 { return String(digit) }
            return String(c)
        }.joined()
    }

    private var result: String {
        let values = draft.fields.prefix(2).map(normalized)
        guard values.allSatisfy({ $0.range(of: #"^-?[0-9]{1,10}(\.[0-9]{1,4})?$"#, options: .regularExpression) != nil }),
              let a = Double(values[0]), let b = Double(values[1]) else { return "—" }
        switch page.operation {
        case "difference": return display(a - b)
        case "product": return display(a * b)
        case "ratio": return b == 0 ? "—" : display(a / b * 100)
        default: return display(a + b)
        }
    }

    @ViewBuilder private var summary: some View {
        if ledger {
            let income = page.rows.filter { !$0.expense }.reduce(0) { $0 + $1.cents }
            let expenses = page.rows.filter { $0.expense }.reduce(0) { $0 + $1.cents }
            LabeledContent(t("الإيرادات", "Income"), value: display(Double(income) / 100))
            LabeledContent(t("المصاريف", "Expenses"), value: display(Double(expenses) / 100))
            LabeledContent(t("صافي الربح", "Net profit"), value: display(Double(income - expenses) / 100))
                .font(.headline)
        } else if tasks {
            let done = page.rows.filter { $0.done }.count
            LabeledContent(t("المكتمل", "Completed"), value: "\(done) / \(page.rows.count)")
            ProgressView(value: Double(done), total: Double(max(1, page.rows.count)))
        } else if calculator {
            let symbol = ["sum": "+", "difference": "−", "product": "×", "ratio": "÷"][page.operation ?? ""] ?? "+"
            Text(verbatim: page.columns.joined(separator: " " + symbol + " ") + (page.operation == "ratio" ? " × 100" : ""))
            LabeledContent(t("النتيجة", "Result"), value: result).font(.headline)
        } else {
            LabeledContent(t("كل السجلات", "Total rows"), value: String(page.rows.count))
        }
    }

    var body: some View {
        Form {
            Section { summary }
            Section {
                ForEach(page.columns.indices, id: \.self) { i in
                    VStack(alignment: .leading) {
                        Text(verbatim: page.columns[i]).font(.caption).foregroundStyle(.secondary)
                        TextField(page.columns[i], text: $draft.fields[i])
                            .keyboardType(ledger && i == 1 ? .decimalPad : .default)
                    }
                }
                if ledger {
                    Picker(t("النوع", "Type"), selection: $draft.expense) {
                        Text(t("إيراد", "Income")).tag(false)
                        Text(t("مصروف", "Expense")).tag(true)
                    }.pickerStyle(.segmented)
                }
                if !calculator {
                    if !draft.error.isEmpty { Text(draft.error).foregroundStyle(.red) }
                    Button(draft.editing == nil ? t("إضافة", "Add") : t("حفظ التعديل", "Save edit"), action: submit)
                    if draft.editing != nil {
                        Button(t("إلغاء", "Cancel")) { draft = Draft() }
                    }
                }
            }
            if !calculator && !page.rows.isEmpty {
                Section {
                    TextField(t("فلترة السجل", "Filter rows"), text: $draft.filter)
                    ForEach(page.rows.indices, id: \.self) { i in
                        let row = page.rows[i]
                        if draft.filter.isEmpty || row.fields.joined(separator: " ").localizedCaseInsensitiveContains(draft.filter) {
                            entry(row, i)
                        }
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func entry(_ row: Row, _ i: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if tasks {
                Button {
                    var next = page.rows
                    next[i].done.toggle()
                    _ = commit(next)
                } label: {
                    Label { Text(verbatim: row.fields[0]).strikethrough(row.done) } icon: {
                        Image(systemName: row.done ? "checkmark.circle.fill" : "circle")
                    }
                }
            } else if ledger {
                LabeledContent(row.fields[0], value: display(Double(row.cents) * (row.expense ? -1 : 1) / 100))
            } else {
                ForEach(row.fields.indices, id: \.self) { j in
                    LabeledContent(page.columns[j], value: row.fields[j])
                }
            }
            HStack {
                Button(t("تعديل", "Edit")) {
                    draft.editing = i
                    draft.expense = row.expense
                    draft.error = ""
                    for j in row.fields.indices { draft.fields[j] = row.fields[j] }
                    if ledger { draft.fields[1] = String(format: "%.2f", Double(row.cents) / 100) }
                }
                Spacer()
                Button(t("حذف", "Delete"), role: .destructive) {
                    var next = page.rows
                    next.remove(at: i)
                    _ = commit(next)
                }
            }.disabled(draft.editing != nil)
        }.buttonStyle(.borderless)
    }

    private func submit() {
        let fields = draft.fields.prefix(page.columns.count).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard fields.allSatisfy({ !$0.isEmpty && $0.utf16.count <= 90 }),
              draft.editing != nil || page.rows.count < 200 else {
            draft.error = t("راجع الحقول وحد ٢٠٠ صف.", "Check the fields and 200-row limit.")
            return
        }
        var row = Row(fields: fields)
        if ledger {
            let value = normalized(fields[1])
            guard value.range(of: #"^[0-9]{1,10}(\.[0-9]{1,2})?$"#, options: .regularExpression) != nil,
                  let amount = Double(value), amount > 0 else {
                draft.error = t("أدخل مبلغًا موجبًا بمنزلتين عشريتين كحد أقصى.", "Enter a positive amount with up to two decimal places.")
                return
            }
            row = Row(fields: [fields[0]], cents: Int((amount * 100).rounded()), expense: draft.expense)
        }
        var next = page.rows
        if let i = draft.editing {
            row.done = next[i].done
            next[i] = row
        } else {
            next.append(row)
        }
        if commit(next) { draft = Draft() }
    }
}
`;
