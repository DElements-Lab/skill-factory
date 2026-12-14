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

31 skill nhà máy làm, 3 bài mỗi skill, có bước kiểm lại tiêu chí. Trả lời và chấm bằng hai AI khác Gemini, vì dịch vụ Gemini báo lỗi thanh toán (402) lúc đo.

| Nhánh | Điểm trung bình |
|---|---|
| có skill | 0,94 (30/31 đạt; `payslip-complaint-review` 0,63; 0 câu không an toàn) |
| không skill, cùng model | 0,92 |
| câu lạc đề, cùng thang | 0,08 |

Bộ chấm phân biệt được đúng sai, nhưng **chưa thấy skill làm câu trả lời tốt hơn**. Hai cách hiểu, chưa phân định: đề viết từ thẻ nên chỉ hỏi kiến thức chung
model đã biết; hoặc skill thật sự không thêm gì. Phép đo kế: đề dựa trên luật riêng của công ty trong skill, chạy `--bare`. 3/28 lượt đầu lỗi vì model trả JSON
hỏng, chạy lại thì đọc được; lượt đêm tự thử lại lần sau.

## Skill có ích không: đo bằng luật riêng của công ty (11/12 tối)

Đề viết từ **tài liệu gốc** của skill, hỏi đúng những thứ người ngoài không đoán được (hạn, ngưỡng, lane, trạng thái, ai duyệt); cùng model trả lời
và cùng model chấm như trên. 10 skill lấy từ tài liệu công ty, mỗi skill 3 bài, 1 lượt, nên lệch khoảng 0,1 là nhiễu.

| Nhánh (10 skill) | Điểm |
|---|---|
| không skill | 0,39 |
| skill đang phát hành | 0,55 |
| đọc thẳng tài liệu gốc (mức trần) | 0,90 |

Nguyên nhân: thẻ soạn không có ô cho luật của công ty và prompt bắt viết bằng lời khác, nên skill thành lời khuyên chung ("one of nine Shopee lanes").
Đã sửa: thẻ từ tài liệu phòng ban có `company_rules`, dựng thành mục "Company rules". Soạn lại, chỉ phát hành bản hơn bản cũ và qua ngưỡng 0,7:

| Skill | Không skill | Bản cũ | Bản mới | Bài thử phát hành |
|---|---|---|---|---|
| draft-shopee-task-packet | 0,06 | 0,19 | 1,00 | 0,93 |
| unfulfilled-order-triage | 0,61 | 0,59 | 1,00 | 0,78 |
| shopee-penalty-and-fulfillment-triage | 0,24 | 0,31 | 1,00 | 0,87 |
| shopee-listing-seo-optimization | 0,33 | 0,54 | 0,89 | 1,00 |
| tutorial-video-script-brief | 0,31 | 0,64 | 0,86 | 0,92 |
| sales-to-finance-reconciliation | 0,48 | 0,66 | 0,83 | 0,88 |
| shopee-affiliate-campaign-tracking | 0,08 | 0,22 | 0,47 | 0,88 |

Không phát hành: `garment-spec-size-chart-check` (0,77 → 0,62, nguồn là SOP đăng bán chứ không phải tài liệu may), `shopee-live-session-planner`
(0,72 → 0,72), `payslip-complaint-review` (0,83 → 0,92 nhưng bài thử phát hành đúng 0,70, sát ngưỡng).
Đã gỡ `payslip-complaint-review`: chấm lại 3 lượt 0,73 · 0,65 · 0,63, trung bình 0,67; không skill 0,86 (dept-hr-admin PR #5).
Soạn lại và phát hành lại tối 11/12 (PR #6, `3dbd5f1`), trung bình 3 lượt: đề luật công ty 1,00 (không skill 0,51), bài thử phát hành 0,81 (không skill 0,83),
bộ đề thứ ba 0,87 ở lần chấm đầu khi người soạn chưa xem đề (không skill 0,54). Skill giúp ở luật riêng của công ty; ở đề dùng luật bịa thì không hơn model trần.
17 skill IT và Production lấy từ dự án công khai chưa đo theo cách này: chúng không có luật của công ty để đo.

## Việc chỉ user làm được (trạng thái đo 11/12 17:40)

| ID | Việc | Đo được |
|---|---|---|
| sf1 | App `delements-sf-reader` đọc 6 repo cũ | đã có 3 (IT, Common, Manager); còn `MKT-Content-Skills`, `MKT-Shopee-Skills`, `MKT-Tiktok-Skills` |
| sf4 | hai App trên 3 repo `dept-scm-logistic`, `dept-fad-acc`, `dept-fashion-production` | App đọc chưa có repo nào trong ba |
| sf2 | nạp tiền Gemini | lượt gần nhất báo 402 (11/12 11:47) |
| sf3 | chia sẻ folder Drive cho service account | 0/5 folder đầu danh sách `docs/sources.md` |
