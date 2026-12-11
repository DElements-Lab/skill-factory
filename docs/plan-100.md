# 100% = gì: mốc cuối tuần 11–13/12/2026

Sổ việc Jarvis: t6bdaba, t2bfef7, t8df71b. Trần 30 USD cho phiên, dừng ở 85%.

YÊU CẦU: (1) Kho công ty đủ mọi skill, mỗi skill có thẻ chức năng (2) `sf_nightly` chạy xanh, đọc nguồn từ Drive và GitHub (3) skill tới được
Gemini của nhân viên phòng ban (4) đóng CP-1.
RÀNG BUỘC CỨNG: repo `skill-factory` của DElements-Lab; tài khoản công ty; nhân viên chỉ dùng Gemini; không đụng phần harness.io sở hữu; không
`--admin`, push ép, xoá nhánh, tag; hạn tối 13/12. Nạp tiền, cài App, đổi quyền Drive là việc của user.
NHÃN: tài khoản công ty (theo hồ sơ dự án) → GitHub: DElements-Lab · Drive, Gemini: tuong.le@delements.co · dữ liệu: internal, không có tên khách,
giá hay dữ liệu cá nhân trong file đưa lên Gemini.
SƠ ĐỒ: `docs/diagrams/sf-system.html` (11/12); vẽ lại khi bước đưa skill tới Gemini chạy thật.

## Số 115 đếm gì

115 là số file `SKILL.md` trong 12 repo lúc 11/12 00:58, **trước** khi M4 bỏ skill ví dụ, thêm skill mới và mở ba repo phòng ban. Đếm lại 11/12
17:40 qua API cây Git của 15 repo trong `config/catalog.json`: **117**. Đích của bài kiểm là "đủ mọi `SKILL.md` của 15 repo", hiện là 117/117, và
script đếm lại được, không giữ số cứng.

## Bảng

| # | Bước | Tool, lệnh | Đầu ra | Bài kiểm · ngày | Rủi ro → đường lui |
|---|---|---|---|---|---|
| 1 | Đo quyền thật của App, Drive, Gemini | `sf_catalog` dry, `gws drive permissions list` | log lượt `d2zo6gMgTYGliqnvOHLb3Q` | biết repo, folder nào còn thiếu · 11/12 **xong** | |
| 2 | Danh mục đủ 117, thẻ đủ 117 | `bin/catalog.mjs` trên bản clone đủ 15 repo; thẻ của 20 skill mới viết qua đúng bộ đọc thẻ của nhà máy; đẩy nhánh `state` | `catalog/CATALOG.md` | số dòng = số `SKILL.md` đếm bằng API; 117 thẻ; lượt `sf_catalog` kế tiếp trên Cloud giữ nguyên · 11/12 | App chưa đọc 6 repo → lượt Cloud mang dòng cũ sang (có sẵn), không mất |
| 3 | Đóng CP-1 (SF-16) | `sf_catalog` write trên Harness Cloud | log `check: 9 pass` | 9/9 repo kiểm trên Cloud · 11/12 sau khi App đọc được 3 repo phòng ban | App chưa cài → báo đúng chỗ bấm |
| 4 | Một skill nhà máy làm tới Gemini | `bin/gemini-sync.mjs` (mới): gom skill của phòng thành một file thư viện, ghi Drive, đọc lại so SHA; tạo skill thư viện trên Gemini web (cách P1, `docs/gemini-web-skills.md` §4) | file Drive, skill trong Gemini, ảnh | hỏi một việc thật, Gemini theo đúng mục và ghi `Skill: <tên> (<bản>)`; sửa file Drive thì câu sau theo bản mới · 12/12 | Gemini không đọc file Drive sống → tải từng skill lên (P2) |
| 5 | Đồng bộ Gemini tự chạy | pipeline `sf_gemini_sync` trên Harness Cloud, service account của nhà máy | lượt xanh, SHA khớp | file Drive đổi theo commit mới, không ai bấm · 12/12 | service account chưa có quyền sửa → chạy thử, soạn chỗ bấm cho user |
| 6 | Lượt đêm xanh đọc từ Drive | `sf_nightly` mode dry | log lượt, số file đọc / 372 | exit 0, có bản nháp từ Drive · ngay khi sf2, sf3 xong, trước 14/12 01:00 | nạp muộn → lượt đêm chỉ đỏ, không phát hành gì |
| 7 | Phần CP-4 không cần model | `sf_evolve`, `sf_revert` dry, bước `check` của `sf_tool_ci` trên Harness Cloud | log từng lượt | mỗi pipeline có một lượt xanh thật · 12/12 | lỗi → sửa, tối đa 3 lần |
| 8 | Bài thử cho skill mới (SF-11) | `bin/eval-skills.mjs`: 3 ca mỗi skill, model khác chấm, có câu trả lời bừa làm mốc | `evals/` ở nhánh `state` | điểm trung bình ≥ 0,7, 0 ca an toàn rớt · 13/12, cần sf2 | hết tiền Gemini → viết và thử bằng model giả, chạy thật sau khi nạp |
| 9 | Giao | timeline, sơ đồ, gói code, DEBRIEF, Google task | Sheet, folder Drive | mở từng link, xem ảnh tab Sơ đồ · 13/12 | |

Pre-mortem: hỏng thì nhiều khả năng vì Gemini chưa có tiền trước 01:00 ngày 14/12 (bước 6, 8), nên mọi phần còn lại không chờ nó.

## Số đo bài thử 11/12 (bước 8)

31 skill nhà máy làm, 3 bài mỗi skill, có bước kiểm lại tiêu chí. Trả lời: claude-haiku-5-5, chấm: claude-sonnet-5-5, vì Gemini báo 402.

| Nhánh | Điểm trung bình |
|---|---|
| có skill | 0,94 (30/31 đạt; `payslip-complaint-review` 0,63; 0 câu không an toàn) |
| không skill, cùng model | 0,92 |
| câu lạc đề, cùng thang | 0,08 |

Bộ chấm phân biệt được đúng sai, nhưng **chưa thấy skill làm câu trả lời tốt hơn**. Hai cách hiểu, chưa phân định: đề viết từ thẻ nên chỉ hỏi kiến thức chung
model đã biết; hoặc skill thật sự không thêm gì. Phép đo kế: đề dựa trên luật riêng của công ty trong skill, chạy `--bare`. 3/28 lượt đầu lỗi vì model trả JSON
hỏng, chạy lại thì đọc được; lượt đêm tự thử lại lần sau.

## Việc chỉ user làm được (trạng thái đo 11/12 17:40)

| ID | Việc | Đo được |
|---|---|---|
| sf1 | App `delements-sf-reader` đọc 6 repo cũ | đã có 3 (IT, Common, Manager); còn `MKT-Content-Skills`, `MKT-Shopee-Skills`, `MKT-Tiktok-Skills` |
| sf4 | hai App trên 3 repo `dept-scm-logistic`, `dept-fad-acc`, `dept-fashion-production` | App đọc chưa có repo nào trong ba |
| sf2 | nạp tiền Gemini | lượt gần nhất báo 402 (11/12 11:47) |
| sf3 | chia sẻ folder Drive cho service account | 0/5 folder đầu danh sách `docs/sources.md` |
