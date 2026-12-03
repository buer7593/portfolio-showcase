using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ImageObjectSizeEstimator
{
    public sealed class MainForm : Form
    {
        private static readonly Color Navy = Color.FromArgb(8, 28, 62);
        private static readonly Color Blue = Color.FromArgb(38, 111, 219);
        private static readonly Color Green = Color.FromArgb(27, 157, 85);
        private static readonly Color Canvas = Color.FromArgb(244, 247, 251);
        private static readonly Color Border = Color.FromArgb(218, 225, 235);
        private static readonly Color TextDark = Color.FromArgb(19, 35, 61);
        private static readonly Color TextMuted = Color.FromArgb(91, 108, 132);

        private readonly TextBox endpointBox = new TextBox();
        private readonly TextBox modelBox = new TextBox();
        private readonly TextBox apiKeyBox = new TextBox();
        private readonly PictureBox previewBox = new PictureBox();
        private readonly Label fileLabel = new Label();
        private readonly Label imageMetaLabel = new Label();
        private readonly Label statusLabel = new Label();
        private readonly Label confidenceLabel = new Label();
        private readonly RichTextBox resultBox = new RichTextBox();
        private readonly Button analyzeButton = new Button();
        private readonly Button settingsButton = new Button();
        private readonly Button pasteButton = new Button();
        private readonly Button chooseButton = new Button();
        private readonly Button copyButton = new Button();
        private readonly Button clearButton = new Button();
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();

        private string currentImagePath;
        private string clipboardTempPath;
        private Image previewImage;
        private bool analyzing;

        public MainForm()
        {
            Text = "图片物体尺寸估算工具";
            MinimumSize = new Size(960, 640);
            Size = new Size(1220, 760);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Canvas;
            Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Regular, GraphicsUnit.Point);
            AllowDrop = true;
            KeyPreview = true;

            BuildUi();
            BindEvents();
            LoadSettings();
            SetStatus("等待图片", TextMuted);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (previewImage != null)
                {
                    previewImage.Dispose();
                    previewImage = null;
                }

                DeleteClipboardTempFile();
            }

            base.Dispose(disposing);
        }

        private void BuildUi()
        {
            var root = new TableLayoutPanel();
            root.Dock = DockStyle.Fill;
            root.RowCount = 3;
            root.ColumnCount = 1;
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 92F));
            root.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 42F));
            Controls.Add(root);

            root.Controls.Add(BuildHeader(), 0, 0);
            root.Controls.Add(BuildContent(), 0, 1);
            root.Controls.Add(BuildStatusBar(), 0, 2);
        }

        private Control BuildHeader()
        {
            var header = new Panel();
            header.Dock = DockStyle.Fill;
            header.BackColor = Navy;
            header.Padding = new Padding(26, 16, 26, 12);

            var title = new Label();
            title.AutoSize = true;
            title.ForeColor = Color.White;
            title.Font = new Font("Microsoft YaHei UI", 22F, FontStyle.Bold, GraphicsUnit.Point);
            title.Text = "图片物体尺寸估算工具";
            title.Location = new Point(26, 14);

            var subtitle = new Label();
            subtitle.AutoSize = true;
            subtitle.ForeColor = Color.FromArgb(205, 220, 241);
            subtitle.Font = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Regular, GraphicsUnit.Point);
            subtitle.Text = "拖入或粘贴图片，自动识别主体并估算尺寸";
            subtitle.Location = new Point(29, 57);

            settingsButton.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            settingsButton.BackColor = Color.FromArgb(22, 78, 151);
            settingsButton.ForeColor = Color.White;
            settingsButton.FlatStyle = FlatStyle.Flat;
            settingsButton.FlatAppearance.BorderSize = 0;
            settingsButton.Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Bold, GraphicsUnit.Point);
            settingsButton.Text = "设置";
            settingsButton.Size = new Size(92, 40);
            settingsButton.Location = new Point(Width - settingsButton.Width - 54, 25);

            header.Resize += delegate
            {
                settingsButton.Left = header.ClientSize.Width - settingsButton.Width - 26;
            };

            header.Controls.Add(title);
            header.Controls.Add(subtitle);
            header.Controls.Add(settingsButton);
            return header;
        }

        private Control BuildContent()
        {
            var content = new TableLayoutPanel();
            content.Dock = DockStyle.Fill;
            content.Padding = new Padding(16);
            content.ColumnCount = 2;
            content.RowCount = 1;
            content.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 54F));
            content.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 46F));
            content.Controls.Add(BuildPreviewPanel(), 0, 0);
            content.Controls.Add(BuildResultPanel(), 1, 0);
            return content;
        }

        private Control BuildPreviewPanel()
        {
            var card = CreateCard();
            card.Padding = new Padding(20);

            var layout = new TableLayoutPanel();
            layout.Dock = DockStyle.Fill;
            layout.ColumnCount = 1;
            layout.RowCount = 5;
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 58F));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 34F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 28F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 46F));
            card.Controls.Add(layout);

            var title = CreateTitle("把图片拖到这里，或按 Ctrl+V");
            layout.Controls.Add(title, 0, 0);

            var previewHost = new Panel();
            previewHost.Dock = DockStyle.Fill;
            previewHost.BackColor = Color.FromArgb(230, 235, 243);
            previewHost.Padding = new Padding(2);
            previewHost.AllowDrop = true;

            previewBox.Dock = DockStyle.Fill;
            previewBox.BackColor = Color.FromArgb(25, 32, 44);
            previewBox.SizeMode = PictureBoxSizeMode.Zoom;
            previewBox.AllowDrop = true;
            previewHost.Controls.Add(previewBox);
            layout.Controls.Add(previewHost, 0, 1);

            fileLabel.Dock = DockStyle.Fill;
            fileLabel.TextAlign = ContentAlignment.MiddleLeft;
            fileLabel.ForeColor = TextDark;
            fileLabel.AutoEllipsis = true;
            fileLabel.Text = "拖入、粘贴或选择图片后会自动开始估算";
            layout.Controls.Add(fileLabel, 0, 2);

            imageMetaLabel.Dock = DockStyle.Fill;
            imageMetaLabel.TextAlign = ContentAlignment.MiddleLeft;
            imageMetaLabel.ForeColor = TextMuted;
            layout.Controls.Add(imageMetaLabel, 0, 3);

            var buttons = new TableLayoutPanel();
            buttons.Dock = DockStyle.Fill;
            buttons.ColumnCount = 3;
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 34F));
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 33F));
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 33F));
            pasteButton.Text = "粘贴图片";
            StylePrimaryButton(pasteButton, Blue);
            chooseButton.Text = "选择图片";
            StyleSecondaryButton(chooseButton);
            analyzeButton.Text = "重新估算";
            StyleSecondaryButton(analyzeButton);
            pasteButton.Dock = DockStyle.Fill;
            chooseButton.Dock = DockStyle.Fill;
            analyzeButton.Dock = DockStyle.Fill;
            pasteButton.Margin = new Padding(0, 6, 3, 0);
            chooseButton.Margin = new Padding(3, 6, 3, 0);
            analyzeButton.Margin = new Padding(3, 6, 0, 0);
            buttons.Controls.Add(pasteButton, 0, 0);
            buttons.Controls.Add(chooseButton, 1, 0);
            buttons.Controls.Add(analyzeButton, 2, 0);
            layout.Controls.Add(buttons, 0, 4);
            return card;
        }

        private Control BuildResultPanel()
        {
            var card = CreateCard();
            card.Padding = new Padding(20);

            var layout = new TableLayoutPanel();
            layout.Dock = DockStyle.Fill;
            layout.ColumnCount = 1;
            layout.RowCount = 4;
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 38F));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 46F));
            card.Controls.Add(layout);

            layout.Controls.Add(CreateTitle("估算结果"), 0, 0);

            confidenceLabel.Dock = DockStyle.Fill;
            confidenceLabel.TextAlign = ContentAlignment.MiddleLeft;
            confidenceLabel.ForeColor = TextMuted;
            confidenceLabel.Text = "置信度：等待分析";
            layout.Controls.Add(confidenceLabel, 0, 1);

            resultBox.Dock = DockStyle.Fill;
            resultBox.ReadOnly = true;
            resultBox.BorderStyle = BorderStyle.FixedSingle;
            resultBox.BackColor = Color.White;
            resultBox.ForeColor = TextDark;
            resultBox.Font = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Regular, GraphicsUnit.Point);
            resultBox.Text = "分析完成后，这里会显示宽、高、深度的建议值与区间。";
            layout.Controls.Add(resultBox, 0, 2);

            var buttons = new TableLayoutPanel();
            buttons.Dock = DockStyle.Fill;
            buttons.ColumnCount = 2;
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50F));
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50F));
            copyButton.Text = "复制结果";
            clearButton.Text = "清空";
            StyleSecondaryButton(copyButton);
            StyleSecondaryButton(clearButton);
            copyButton.Dock = DockStyle.Fill;
            clearButton.Dock = DockStyle.Fill;
            buttons.Controls.Add(copyButton, 0, 0);
            buttons.Controls.Add(clearButton, 1, 0);
            layout.Controls.Add(buttons, 0, 3);
            return card;
        }

        private Control BuildStatusBar()
        {
            var bar = new Panel();
            bar.Dock = DockStyle.Fill;
            bar.BackColor = Color.White;
            bar.Padding = new Padding(18, 0, 18, 0);
            bar.Paint += delegate(object sender, PaintEventArgs e)
            {
                using (var pen = new Pen(Border))
                {
                    e.Graphics.DrawLine(pen, 0, 0, bar.ClientSize.Width, 0);
                }
            };

            statusLabel.Dock = DockStyle.Fill;
            statusLabel.TextAlign = ContentAlignment.MiddleLeft;
            statusLabel.ForeColor = TextMuted;
            bar.Controls.Add(statusLabel);
            return bar;
        }

        private static Panel CreateCard()
        {
            var panel = new Panel();
            panel.Dock = DockStyle.Fill;
            panel.BackColor = Color.White;
            panel.Margin = new Padding(6);
            panel.Paint += delegate(object sender, PaintEventArgs e)
            {
                var control = (Control)sender;
                using (var pen = new Pen(Border))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, control.ClientSize.Width - 1, control.ClientSize.Height - 1);
                }
            };
            return panel;
        }

        private static Label CreateTitle(string text)
        {
            var label = new Label();
            label.Dock = DockStyle.Fill;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.ForeColor = TextDark;
            label.Font = new Font("Microsoft YaHei UI", 14F, FontStyle.Bold, GraphicsUnit.Point);
            label.Text = text;
            return label;
        }

        private static void StylePrimaryButton(Button button, Color color)
        {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderSize = 0;
            button.BackColor = color;
            button.ForeColor = Color.White;
            button.Font = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Bold, GraphicsUnit.Point);
            button.Cursor = Cursors.Hand;
        }

        private static void StyleSecondaryButton(Button button)
        {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderColor = Border;
            button.BackColor = Color.White;
            button.ForeColor = TextDark;
            button.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold, GraphicsUnit.Point);
            button.Cursor = Cursors.Hand;
            button.Margin = new Padding(3, 6, 3, 0);
        }

        private void BindEvents()
        {
            DragEnter += OnDragEnter;
            DragDrop += OnDragDrop;
            previewBox.DragEnter += OnDragEnter;
            previewBox.DragDrop += OnDragDrop;
            pasteButton.Click += delegate { PasteImageFromClipboard(); };
            chooseButton.Click += delegate { ChooseImage(); };
            analyzeButton.Click += async delegate { await AnalyzeAsync(); };
            settingsButton.Click += delegate { ShowSettingsDialog(); };
            copyButton.Click += delegate
            {
                if (!string.IsNullOrWhiteSpace(resultBox.Text))
                {
                    Clipboard.SetText(resultBox.Text);
                    SetStatus("结果已复制", Green);
                }
            };
            clearButton.Click += delegate { ClearAll(); };
            FormClosing += delegate { SaveSettings(); };
            KeyDown += OnMainFormKeyDown;
        }

        private void OnMainFormKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Control && e.KeyCode == Keys.V)
            {
                PasteImageFromClipboard();
                e.SuppressKeyPress = true;
                e.Handled = true;
            }
        }

        private void OnDragEnter(object sender, DragEventArgs e)
        {
            if (e.Data != null && e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                var files = (string[])e.Data.GetData(DataFormats.FileDrop);
                e.Effect = files != null && files.Length > 0 && IsSupportedImage(files[0])
                    ? DragDropEffects.Copy
                    : DragDropEffects.None;
            }
        }

        private void OnDragDrop(object sender, DragEventArgs e)
        {
            if (e.Data == null || !e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                return;
            }

            var files = (string[])e.Data.GetData(DataFormats.FileDrop);
            if (files != null && files.Length > 0)
            {
                if (LoadImage(files[0]))
                {
                    BeginAutomaticAnalysis();
                }
            }
        }

        private void ChooseImage()
        {
            using (var dialog = new OpenFileDialog())
            {
                dialog.Title = "选择需要估算尺寸的图片";
                dialog.Filter = "图片文件|*.png;*.jpg;*.jpeg;*.bmp|所有文件|*.*";
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    if (LoadImage(dialog.FileName))
                    {
                        BeginAutomaticAnalysis();
                    }
                }
            }
        }

        private void PasteImageFromClipboard()
        {
            if (analyzing)
            {
                SetStatus("当前图片正在估算，请稍候", Color.FromArgb(194, 123, 0));
                return;
            }

            string newTempPath = null;
            try
            {
                if (Clipboard.ContainsFileDropList())
                {
                    var files = Clipboard.GetFileDropList();
                    if (files.Count > 0 && IsSupportedImage(files[0]) && LoadImage(files[0]))
                    {
                        BeginAutomaticAnalysis();
                        return;
                    }
                }

                if (!Clipboard.ContainsImage())
                {
                    MessageBox.Show(this, "剪贴板中没有可用图片。请先复制图片，再按 Ctrl+V。", "没有图片", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                var tempDirectory = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ImageObjectSizeEstimator",
                    "Clipboard");
                Directory.CreateDirectory(tempDirectory);
                newTempPath = Path.Combine(tempDirectory, "clipboard_" + Guid.NewGuid().ToString("N") + ".png");

                using (var clipboardImage = Clipboard.GetImage())
                using (var bitmap = new Bitmap(clipboardImage))
                {
                    bitmap.Save(newTempPath, ImageFormat.Png);
                }

                if (!LoadImage(newTempPath))
                {
                    TryDeleteFile(newTempPath);
                    return;
                }

                clipboardTempPath = newTempPath;
                fileLabel.Text = "剪贴板图片";
                SetStatus("剪贴板图片已载入", Blue);
                BeginAutomaticAnalysis();
            }
            catch (Exception exception)
            {
                TryDeleteFile(newTempPath);
                MessageBox.Show(this, "无法读取剪贴板图片：" + exception.Message, "粘贴失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                SetStatus("粘贴图片失败", Color.Firebrick);
            }
        }

        private bool LoadImage(string path)
        {
            try
            {
                if (!File.Exists(path) || !IsSupportedImage(path))
                {
                    throw new InvalidOperationException("请选择 PNG、JPG、JPEG 或 BMP 图片。");
                }

                Image loaded;
                using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var source = Image.FromStream(stream))
                {
                    loaded = new Bitmap(source);
                }

                if (previewImage != null)
                {
                    previewImage.Dispose();
                }

                DeleteClipboardTempFile();

                previewImage = loaded;
                previewBox.Image = previewImage;
                currentImagePath = path;
                fileLabel.Text = Path.GetFileName(path);
                var fileInfo = new FileInfo(path);
                imageMetaLabel.Text = string.Format(
                    CultureInfo.InvariantCulture,
                    "{0} × {1} px  ·  {2:0.##} MB",
                    previewImage.Width,
                    previewImage.Height,
                    fileInfo.Length / 1024D / 1024D);
                SetStatus("图片已载入", Blue);
                return true;
            }
            catch (Exception exception)
            {
                MessageBox.Show(this, exception.Message, "图片读取失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                SetStatus("图片读取失败", Color.Firebrick);
                return false;
            }
        }

        private async void BeginAutomaticAnalysis()
        {
            if (string.IsNullOrWhiteSpace(apiKeyBox.Text) && !ShowSettingsDialog())
            {
                SetStatus("请先完成接口设置", Color.FromArgb(194, 123, 0));
                return;
            }

            await AnalyzeAsync();
        }

        private async Task AnalyzeAsync()
        {
            if (analyzing)
            {
                return;
            }

            if (string.IsNullOrWhiteSpace(currentImagePath) || !File.Exists(currentImagePath))
            {
                MessageBox.Show(this, "请先拖入或选择一张图片。", "缺少图片", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            if (string.IsNullOrWhiteSpace(apiKeyBox.Text))
            {
                if (!ShowSettingsDialog())
                {
                    return;
                }
            }

            if (string.IsNullOrWhiteSpace(endpointBox.Text) || string.IsNullOrWhiteSpace(modelBox.Text))
            {
                MessageBox.Show(this, "请填写接口地址和视觉模型名称。", "接口设置不完整", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            analyzing = true;
            analyzeButton.Enabled = false;
            pasteButton.Enabled = false;
            chooseButton.Enabled = false;
            analyzeButton.Text = "估算中...";
            resultBox.Text = "正在自动识别图片主体并估算尺寸...";
            confidenceLabel.Text = "置信度：计算中";
            SetStatus("正在请求视觉模型", Blue);

            try
            {
                SaveSettings();
                var dataUrl = CreateApiImageDataUrl(currentImagePath);
                var prompt = BuildPrompt();
                var requestJson = BuildRequestJson(prompt, dataUrl);
                var rawContent = await SendRequestAsync(requestJson);
                var estimate = ParseEstimate(rawContent);
                resultBox.Text = FormatEstimate(estimate);
                confidenceLabel.Text = string.Format("置信度：{0}%  ·  {1}", Clamp(estimate.confidence, 0, 100), ConfidenceLevel(estimate.confidence));
                confidenceLabel.ForeColor = estimate.confidence >= 70 ? Green : estimate.confidence >= 45 ? Color.FromArgb(194, 123, 0) : Color.Firebrick;
                SetStatus("尺寸估算完成", Green);
            }
            catch (Exception exception)
            {
                resultBox.Text = "估算失败\r\n\r\n" + exception.Message;
                confidenceLabel.Text = "置信度：未生成";
                confidenceLabel.ForeColor = Color.Firebrick;
                SetStatus("估算失败", Color.Firebrick);
            }
            finally
            {
                analyzing = false;
                analyzeButton.Enabled = true;
                pasteButton.Enabled = true;
                chooseButton.Enabled = true;
                analyzeButton.Text = "重新估算";
            }
        }

        private string BuildPrompt()
        {
            return
                "请自动识别画面中最主要、最完整、最适合估算尺寸的实体物体，并估算它的真实宽度、高度和深度。" +
                "优先利用画面中常见物体、人体、门窗、家具、地砖等隐含尺度线索，同时考虑透视和景深。" +
                "所有尺寸统一换算为厘米。单图没有明确尺度标定时必须给出较宽区间，置信度不得高于 55。" +
                "如果画面主体不明确，选择视觉占比最大且边界最完整的物体；如果深度难以判断，扩大深度区间并在 warnings 中明确。" +
                "不要给虚假精度，数值保留到整数或一位小数。";
        }

        private string BuildRequestJson(string prompt, string dataUrl)
        {
            var systemPrompt =
                "你是物体尺度估算与摄影测量辅助专家。你的任务是自动识别单张图片的主要实体物体，并给出谨慎的真实尺寸估算。" +
                "单图无法保证绝对尺度；必须利用画面内可见尺度线索，扩大合理区间、降低置信度并说明假设。" +
                "只返回一个 JSON 对象，不要 Markdown，不要解释性前后缀。JSON 格式必须是：" +
                "{\"objectName\":\"目标名称\",\"summary\":\"一句话结论\",\"estimateMethod\":\"估算依据\"," +
                "\"dimensionsCm\":{\"width\":{\"best\":0,\"min\":0,\"max\":0},\"height\":{\"best\":0,\"min\":0,\"max\":0},\"depth\":{\"best\":0,\"min\":0,\"max\":0}}," +
                "\"confidence\":0,\"confidenceReason\":\"置信度原因\",\"assumptions\":[\"假设\"],\"warnings\":[\"风险\"]}。";

            var userContent = new object[]
            {
                new Dictionary<string, object>
                {
                    { "type", "text" },
                    { "text", prompt }
                },
                new Dictionary<string, object>
                {
                    { "type", "image_url" },
                    { "image_url", new Dictionary<string, object> { { "url", dataUrl } } }
                }
            };

            var request = new Dictionary<string, object>
            {
                { "model", modelBox.Text.Trim() },
                { "temperature", 0.2 },
                { "messages", new object[]
                    {
                        new Dictionary<string, object>
                        {
                            { "role", "system" },
                            { "content", systemPrompt }
                        },
                        new Dictionary<string, object>
                        {
                            { "role", "user" },
                            { "content", userContent }
                        }
                    }
                }
            };

            serializer.MaxJsonLength = int.MaxValue;
            return serializer.Serialize(request);
        }

        private async Task<string> SendRequestAsync(string requestJson)
        {
            var endpoint = NormalizeEndpoint(endpointBox.Text);
            using (var client = new HttpClient())
            {
                client.Timeout = TimeSpan.FromMinutes(3);
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", apiKeyBox.Text.Trim());
                using (var content = new StringContent(requestJson, Encoding.UTF8, "application/json"))
                using (var response = await client.PostAsync(endpoint, content))
                {
                    var body = await response.Content.ReadAsStringAsync();
                    if (!response.IsSuccessStatusCode)
                    {
                        throw new InvalidOperationException(string.Format("API 请求失败：HTTP {0}\r\n{1}", (int)response.StatusCode, body));
                    }

                    serializer.MaxJsonLength = int.MaxValue;
                    var parsed = serializer.Deserialize<ChatCompletionResponse>(body);
                    if (parsed == null || parsed.choices == null || parsed.choices.Length == 0 || parsed.choices[0].message == null || string.IsNullOrWhiteSpace(parsed.choices[0].message.content))
                    {
                        throw new InvalidOperationException("API 响应中没有可用的分析内容。\r\n" + body);
                    }

                    return parsed.choices[0].message.content;
                }
            }
        }

        private EstimateResponse ParseEstimate(string content)
        {
            var json = ExtractJsonObject(content);
            EstimateResponse estimate;
            try
            {
                estimate = serializer.Deserialize<EstimateResponse>(json);
            }
            catch (Exception exception)
            {
                throw new InvalidOperationException("AI 返回内容无法解析为尺寸结果：" + exception.Message + "\r\n\r\n原始返回：\r\n" + content);
            }

            if (estimate == null || estimate.dimensionsCm == null)
            {
                throw new InvalidOperationException("AI 返回结果缺少 dimensionsCm。\r\n\r\n原始返回：\r\n" + content);
            }

            return estimate;
        }

        private static string ExtractJsonObject(string content)
        {
            if (string.IsNullOrWhiteSpace(content))
            {
                throw new InvalidOperationException("AI 返回内容为空。");
            }

            var start = content.IndexOf('{');
            var end = content.LastIndexOf('}');
            if (start < 0 || end <= start)
            {
                throw new InvalidOperationException("AI 返回内容不是 JSON 对象。\r\n" + content);
            }

            return content.Substring(start, end - start + 1);
        }

        private static string FormatEstimate(EstimateResponse estimate)
        {
            var builder = new StringBuilder();
            builder.AppendLine("目标物体");
            builder.AppendLine(ValueOrFallback(estimate.objectName, "未命名目标"));
            builder.AppendLine();
            builder.AppendLine("估算尺寸（厘米）");
            builder.AppendLine(FormatDimension("宽度", estimate.dimensionsCm.width));
            builder.AppendLine(FormatDimension("高度", estimate.dimensionsCm.height));
            builder.AppendLine(FormatDimension("深度", estimate.dimensionsCm.depth));
            builder.AppendLine();
            builder.AppendLine("简要说明");
            builder.AppendLine(ValueOrFallback(estimate.summary, "未提供"));
            return builder.ToString().Trim();
        }

        private static string FormatDimension(string label, DimensionRange range)
        {
            if (range == null)
            {
                return label + "：无法判断";
            }

            return string.Format(
                CultureInfo.InvariantCulture,
                "{0}：约 {1:0.#} cm（建议区间 {2:0.#} - {3:0.#} cm）",
                label,
                range.best,
                range.min,
                range.max);
        }

        private static string CreateApiImageDataUrl(string path)
        {
            using (var source = Image.FromFile(path))
            using (var resized = ResizeImage(source, 1600))
            using (var stream = new MemoryStream())
            {
                var encoder = GetJpegEncoder();
                if (encoder != null)
                {
                    using (var parameters = new EncoderParameters(1))
                    {
                        parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L);
                        resized.Save(stream, encoder, parameters);
                    }
                }
                else
                {
                    resized.Save(stream, ImageFormat.Jpeg);
                }

                return "data:image/jpeg;base64," + Convert.ToBase64String(stream.ToArray());
            }
        }

        private static Bitmap ResizeImage(Image source, int maxSide)
        {
            var scale = Math.Min(1D, (double)maxSide / Math.Max(source.Width, source.Height));
            var width = Math.Max(1, (int)Math.Round(source.Width * scale));
            var height = Math.Max(1, (int)Math.Round(source.Height * scale));
            var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.Clear(Color.White);
                graphics.CompositingQuality = CompositingQuality.HighQuality;
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.SmoothingMode = SmoothingMode.HighQuality;
                graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                graphics.DrawImage(source, 0, 0, width, height);
            }

            return bitmap;
        }

        private static ImageCodecInfo GetJpegEncoder()
        {
            var codecs = ImageCodecInfo.GetImageEncoders();
            for (var i = 0; i < codecs.Length; i++)
            {
                if (codecs[i].FormatID == ImageFormat.Jpeg.Guid)
                {
                    return codecs[i];
                }
            }

            return null;
        }

        private void ClearAll()
        {
            currentImagePath = null;
            if (previewImage != null)
            {
                previewImage.Dispose();
                previewImage = null;
            }

            previewBox.Image = null;
            DeleteClipboardTempFile();
            fileLabel.Text = "拖入、粘贴或选择图片后会自动开始估算";
            imageMetaLabel.Text = string.Empty;
            resultBox.Text = "分析完成后，这里会显示宽、高、深度的建议值与区间。";
            confidenceLabel.Text = "置信度：等待分析";
            confidenceLabel.ForeColor = TextMuted;
            SetStatus("已清空", TextMuted);
        }

        private void DeleteClipboardTempFile()
        {
            if (string.IsNullOrWhiteSpace(clipboardTempPath))
            {
                return;
            }

            TryDeleteFile(clipboardTempPath);
            clipboardTempPath = null;
        }

        private static void TryDeleteFile(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return;
            }

            try
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // Temporary clipboard cleanup must not interrupt the user flow.
            }
        }

        private bool ShowSettingsDialog()
        {
            using (var dialog = new Form())
            {
                dialog.Text = "接口设置（只需设置一次）";
                dialog.StartPosition = FormStartPosition.CenterParent;
                dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
                dialog.MaximizeBox = false;
                dialog.MinimizeBox = false;
                dialog.ClientSize = new Size(560, 330);
                dialog.BackColor = Color.White;
                dialog.Font = Font;

                var layout = new TableLayoutPanel();
                layout.Dock = DockStyle.Fill;
                layout.Padding = new Padding(22);
                layout.ColumnCount = 1;
                layout.RowCount = 8;
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 28F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 36F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 28F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 36F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 28F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 36F));
                layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 44F));
                dialog.Controls.Add(layout);

                var endpointInput = CreateSettingsInput(endpointBox.Text, false);
                var modelInput = CreateSettingsInput(modelBox.Text, false);
                var keyInput = CreateSettingsInput(apiKeyBox.Text, true);
                layout.Controls.Add(CreateSettingsLabel("接口地址"), 0, 0);
                layout.Controls.Add(endpointInput, 0, 1);
                layout.Controls.Add(CreateSettingsLabel("视觉模型"), 0, 2);
                layout.Controls.Add(modelInput, 0, 3);
                layout.Controls.Add(CreateSettingsLabel("API 密钥"), 0, 4);
                layout.Controls.Add(keyInput, 0, 5);

                var note = new Label();
                note.Dock = DockStyle.Fill;
                note.ForeColor = TextMuted;
                note.TextAlign = ContentAlignment.MiddleLeft;
                note.Text = "密钥会使用 Windows 当前账户加密保存在本机，之后拖入图片即可直接估算。";
                layout.Controls.Add(note, 0, 6);

                var buttons = new FlowLayoutPanel();
                buttons.Dock = DockStyle.Fill;
                buttons.FlowDirection = FlowDirection.RightToLeft;
                var saveButton = new Button();
                saveButton.Text = "保存";
                saveButton.DialogResult = DialogResult.OK;
                saveButton.Size = new Size(96, 36);
                StylePrimaryButton(saveButton, Green);
                var cancelButton = new Button();
                cancelButton.Text = "取消";
                cancelButton.DialogResult = DialogResult.Cancel;
                cancelButton.Size = new Size(96, 36);
                StyleSecondaryButton(cancelButton);
                buttons.Controls.Add(saveButton);
                buttons.Controls.Add(cancelButton);
                layout.Controls.Add(buttons, 0, 7);
                dialog.AcceptButton = saveButton;
                dialog.CancelButton = cancelButton;

                if (dialog.ShowDialog(this) != DialogResult.OK)
                {
                    return false;
                }

                if (string.IsNullOrWhiteSpace(endpointInput.Text) ||
                    string.IsNullOrWhiteSpace(modelInput.Text) ||
                    string.IsNullOrWhiteSpace(keyInput.Text))
                {
                    MessageBox.Show(this, "接口地址、视觉模型和 API 密钥不能为空。", "设置不完整", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return false;
                }

                endpointBox.Text = endpointInput.Text.Trim();
                modelBox.Text = modelInput.Text.Trim();
                apiKeyBox.Text = keyInput.Text.Trim();
                SaveSettings();
                SetStatus("接口设置已保存", Green);
                return true;
            }
        }

        private static TextBox CreateSettingsInput(string text, bool password)
        {
            var box = new TextBox();
            box.Dock = DockStyle.Fill;
            box.Text = text ?? string.Empty;
            box.UseSystemPasswordChar = password;
            return box;
        }

        private static Label CreateSettingsLabel(string text)
        {
            var label = new Label();
            label.Dock = DockStyle.Fill;
            label.TextAlign = ContentAlignment.BottomLeft;
            label.ForeColor = TextDark;
            label.Text = text;
            return label;
        }

        private void LoadSettings()
        {
            endpointBox.Text = "https://api.openai.com/v1/chat/completions";
            modelBox.Text = "gpt-4.1-mini";
            try
            {
                var path = GetSettingsPath();
                if (!File.Exists(path))
                {
                    return;
                }

                var settings = serializer.Deserialize<AppSettings>(File.ReadAllText(path, Encoding.UTF8));
                if (settings != null)
                {
                    if (!string.IsNullOrWhiteSpace(settings.endpoint))
                    {
                        endpointBox.Text = settings.endpoint;
                    }

                    if (!string.IsNullOrWhiteSpace(settings.model))
                    {
                        modelBox.Text = settings.model;
                    }

                    if (!string.IsNullOrWhiteSpace(settings.encryptedApiKey))
                    {
                        apiKeyBox.Text = UnprotectApiKey(settings.encryptedApiKey);
                    }
                }
            }
            catch
            {
                // Invalid local settings should not prevent startup.
            }
        }

        private void SaveSettings()
        {
            try
            {
                var path = GetSettingsPath();
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                var settings = new AppSettings
                {
                    endpoint = endpointBox.Text.Trim(),
                    model = modelBox.Text.Trim(),
                    encryptedApiKey = ProtectApiKey(apiKeyBox.Text.Trim())
                };
                File.WriteAllText(path, serializer.Serialize(settings), Encoding.UTF8);
            }
            catch
            {
                // Endpoint/model persistence is optional.
            }
        }

        private static string GetSettingsPath()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ImageObjectSizeEstimator",
                "settings.json");
        }

        private static string ProtectApiKey(string apiKey)
        {
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                return string.Empty;
            }

            var plainBytes = Encoding.UTF8.GetBytes(apiKey);
            var protectedBytes = ProtectedData.Protect(plainBytes, null, DataProtectionScope.CurrentUser);
            return Convert.ToBase64String(protectedBytes);
        }

        private static string UnprotectApiKey(string encryptedApiKey)
        {
            try
            {
                var protectedBytes = Convert.FromBase64String(encryptedApiKey);
                var plainBytes = ProtectedData.Unprotect(protectedBytes, null, DataProtectionScope.CurrentUser);
                return Encoding.UTF8.GetString(plainBytes);
            }
            catch
            {
                return string.Empty;
            }
        }

        private static string NormalizeEndpoint(string endpoint)
        {
            endpoint = endpoint.Trim().TrimEnd('/');
            if (endpoint.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase))
            {
                return endpoint;
            }

            if (endpoint.EndsWith("/v1", StringComparison.OrdinalIgnoreCase))
            {
                return endpoint + "/chat/completions";
            }

            return endpoint + "/v1/chat/completions";
        }

        private static bool IsSupportedImage(string path)
        {
            var extension = Path.GetExtension(path).ToLowerInvariant();
            return extension == ".png" || extension == ".jpg" || extension == ".jpeg" || extension == ".bmp";
        }

        private void SetStatus(string text, Color color)
        {
            statusLabel.Text = text;
            statusLabel.ForeColor = color;
        }

        private static string ValueOrFallback(string value, string fallback)
        {
            return string.IsNullOrWhiteSpace(value) ? fallback : value.Trim();
        }

        private static string ConfidenceLevel(int confidence)
        {
            if (confidence >= 80) return "较高";
            if (confidence >= 60) return "中等";
            if (confidence >= 40) return "偏低";
            return "低";
        }

        private static int Clamp(int value, int min, int max)
        {
            return Math.Max(min, Math.Min(max, value));
        }
    }
}
