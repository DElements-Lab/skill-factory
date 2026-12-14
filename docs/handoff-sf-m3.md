# Kết quả mốc sf-m3 (14/12/2026)

Thẻ: `docs/cards/sf-m3.md`. Làm từ `origin/main` 496b62a, nhánh `feat/sf-m3-cp1`.

## CP-1 "Quy trình được duyệt, nền tảng sẵn sàng": 4/4
- SF-01, 02, 03 đã Xong từ trước. SF-16 Xong 14/12: bộ kiểm gốc (`dept-it/tools/validate-skills.mjs` 61195aa) chạy trên 9 repo ở HEAD
  ngày 14/12: 9/9 đạt. Lượt `sf_catalog` 13/12 21:01Z trên Harness Cloud đọc và kiểm 6/9 repo.
- Phần 3 repo SCM, FAD, Fashion trên Cloud tách thành SF-17 (Bị chặn, NEED-04 = sf4), thuộc CP-2.

## t5ed887
- `bundle.allow` 6 dòng trong `docs/project-timeline.yaml`, phủ cả 14 phát hiện của `bundle.py scan` ở 496b62a. Đã đọc từng dòng: tên secret
  trong chú thích và cấu hình, đường dẫn file khoá, khoá giả trong test; không có giá trị. Quét lại: exit 0, 169 file.
- 00_README mục 03_CODE: trỏ gói ở SHA merge của mốc này (bước §4c, sau khi PR merge).

## t3f2407: K0–K5, V1–V3 chạy dry
| Mục | Lệnh (từ gốc repo) | Kết quả 14/12 |
|---|---|---|
| K0 | `sf_k0` trên Cloud (chạy 2 lần trước), `node --test test/codegraph-probe.test.mjs` | test đạt |
| K1, K2 | `node --test test/graph.test.mjs test/bapm.test.mjs` | đạt |
| K3, K4 structure | `node bin/graph-backfill.mjs --out <dir> --graph <state:catalog> <repo>=<clone>...` (9 repo) | exit 0; 109 skill, 423 node, 1119 cạnh; 102 blob khớp đồ thị 13/12, 7 đổi sau lượt đó (cảnh báo đúng) |
| K4 cards | cần model | chưa chạy: chờ sf2 |
| K5 | `config/sources.json` dedup: structureAt 0,5, functionAt 0,7 | đã chọn ở M2, số đo `docs/dedup-thresholds.md` |
| V1–V3 | `node bin/evolve.mjs --published <state:published.jsonl> --state <state:sources.jsonl> --out <dir> --mode dry` | exit 0; 24 skill đã phát hành, refresh 0, improve 0, merge 0 |
| Cả bộ | `node --test` | 246 đạt, 0 lỗi |

Sửa khi chạy: `graph.mjs` và `graph-backfill.mjs` từ chối nhãn có chữ hoa, trong khi đồ thị danh mục dùng tên repo như `Common-Skills`
→ nhận tên repo GitHub (chữ hoa được), thêm test. Đồ thị cấu trúc của repo phòng ban do `sf_catalog` dựng mỗi lượt; bước repo phòng ban
trong `sf_graph_backfill` vẫn để chú thích để pipeline đó không giữ secret.

## Xung đột ha↔sf, phía skill-factory
| Mục | Kết luận |
|---|---|
| X1 | Phía sf xong: bước kiểm có đủ, 9/9 đạt khi kiểm tay. Cloud còn thiếu 3 repo vì App chưa cài (sf4, NEED-04) → SF-17 |
| X8 | Không có việc phía sf: bộ cài Mac thuộc harness-ops; chờ tag (ha35) |
| X10 | Đồng ý đề xuất: giữ `bin/infra.mjs` của sf làm bản dùng chung, không sửa tới khi google-vault cần |
| X11 | Không có việc phía sf: tài liệu sf chỉ trỏ plan SKILL-FACTORY.md bản 2 |
| X12 | Làm: `sf_catalog` báo repo nào giữ bản bộ kiểm khác bản dept-it (bỏ qua khác biệt xuống dòng). Đo 14/12: 0 bản lệch; Common-Skills chỉ khác CRLF. Chép tự động không làm: ruleset `sf-push-paths` chặn `tools/**` theo thiết kế, nên khi lượt báo lệch thì chép qua PR |

## SF-10: gốc lỗi Gemini (đo 14/12)
- Lượt 11/12 (`H55XoesaSy-wnifXCYXTkA`) và lượt đêm theo lịch 14/12 01:00 (`Mhf33G44Rhe9Cur62JqRXw`) cùng dừng ở `HTTP 402: Your prepayment credits are
  depleted` (bước viết nháp và bước evals). Log đọc qua API Harness.
- Tài liệu chính chủ (aistudio.google.com/docs/billing, đọc 14/12): số dư Prepay về 0 thì mọi khoá API của billing account trả 402 tới khi mua thêm
  credit; hạn mức tháng (spend cap) là thứ khác, còn chỗ dưới hạn mức vẫn bị 402.
- AI Studio, tài khoản it@delements.co, project HarnessIO: trang Spend ghi ₫141.701 / ₫250.000 (đây là "còn khoảng 100k hạn mức"); trang Projects
  ghi Billing Tier "No credits"; trang Billing báo "A credit balance above $0 is required to resume service".
- Kết luận: không sửa được bằng code hay cấu hình; lượt nhỏ nào gọi Gemini cũng trả 402 (0 đồng) cho tới khi mua credit Prepay. Hạn mức tháng
  không cần nâng. Đề xuất: mua credit tối thiểu (trang Billing, nút "Buy credits"), giữ spend cap 250.000 làm trần.
- Lỗi khác trong cùng lượt, ngoài phạm vi mốc: bước evals báo `blob HTTP 404` cho `sales-to-finance-reconciliation`, `garment-spec-size-chart-check`.

## Việc của user (khối bước)
Ai làm: Chủ dự án. AI không tự làm vì cần quyền admin org GitHub và quyền chia sẻ Drive của người sở hữu folder.

**sf1: App đọc thêm 3 repo Marketing cũ.** Mở https://github.com/organizations/DElements-Lab/settings/installations/191127107 (App
`delements-sf-reader`) → Repository access → Only select repositories → thêm `MKT-Content-Skills`, `MKT-Shopee-Skills`, `MKT-Tiktok-Skills` → Save.
(IT-skills, Manager-Skills, Common-Skills đã đọc được ở lượt 13/12.)

**sf4: hai App lên 3 repo SCM, FAD, Fashion.** Lặp cho hai trang:
https://github.com/organizations/DElements-Lab/settings/installations/191127107 (`delements-sf-reader`) và
https://github.com/organizations/DElements-Lab/settings/installations/191126509 (`delements-sf-publisher`) → Repository access → thêm
`dept-scm-logistic`, `dept-fad-acc`, `dept-fashion-production` → Save. Sau đó AI chạy `node bin/infra.mjs --only targets` để bật luật thứ 5 và bỏ ba
phòng khỏi `waiting` trong `config/factory.json`.

**sf16: chia sẻ folder Drive cho tài khoản dịch vụ.** Với từng folder ở bảng "Folder cần quyền xem" của `docs/sources.md` (bốn folder đầu đủ 323/372
file), mở `https://drive.google.com/drive/folders/<id>` → Share → thêm `sf-cloud-drive@neat-nimbus-514204-p2.iam.gserviceaccount.com`, quyền
Viewer, bỏ chọn "Notify people" → Share.

Kiểm sau khi làm (AI tự chạy, không cần user): lượt `sf_catalog` kế tiếp, `git show origin/state:catalog/catalog-report.json`: mục `missing` không còn
repo nào ở sf1, sf4; lượt `sf_nightly` dry kế tiếp không còn dòng `drive-files: ... not read`.

## Chờ user
sf2 (NEED-01, mua credit Prepay) · sf1 (NEED-02, còn 3 repo Marketing) · sf4 (NEED-04) · sf16. sf17: user giữ nguyên (14/12). sf15: user đồng ý
trong pane 14/12, cả nhánh `feat/*` sau này.

## Tự quyết
- NEED-03 ghi Phòng IT (pm10 chốt, đổi được).
- Gộp 3 commit tài liệu của `feat/w100d` (timeline, sơ đồ, plan 11/12) vào nhánh này, nên chỉ còn một nhánh cần push.
- SF-16 đóng theo phần nhà máy đọc được; phần 3 repo chờ quyền tách thành SF-17.
