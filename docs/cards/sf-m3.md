# Thẻ mốc sf-m3 (14/12/2026)

Giao bởi pm10, sổ việc t956d05 · t3f2407 · t5ed887 · t1fb148 · t6bdaba · t2bfef7. Làm từ `origin/main` 496b62a, nhánh `feat/sf-m3-cp1`.

```
YÊU CẦU: (1) đóng CP-1 "Quy trình được duyệt, nền tảng sẵn sàng" (3/4, trễ từ 10/12) (2) t5ed887: thêm bundle.allow (các mục đã duyệt) vào
  docs/project-timeline.yaml; 00_README mục 03_CODE trỏ gói code (3) t3f2407 phần còn: K0, K2–K5 codegraph và V1–V3 sf_evolve chạy dry;
  publish vẫn chờ G5, không bật cron (4) phía skill-factory của X1, X8, X10, X11, X12 (harness-ops docs/reports/ha-sf-relation-1112.md)
  (5) cuối mốc: timeline + Sheet + Drive 00–99 + gói 03_CODE + Google Task có sẵn (pm §4c)
  = các task công ty của skill-factory đi tiếp được tới chỗ chỉ còn chờ quyết định của user · lời gốc: sổ việc t956d05 (#2), t3f2407
ĐÍCH: Chủ dự án mở Sheet Project Timeline ở gốc folder dự án thấy CP-1 đạt (hoặc phần còn chặn ghi rõ mã câu), t5ed887 xong, K/V có lệnh
  chạy lại được, X-mục phía sf có kết luận; pm10 nhận báo cáo có SHA trên origin/main
RÀNG BUỘC CỨNG: không repo mới, state trên nhánh `state` · giai đoạn này chỉ skill, người dùng cuối chỉ Gemini · cấu hình Harness/GitHub
  bằng `bin/infra.mjs` · trần Gemini 250.000 VND/tháng · code công ty lên Drive qua bundle.py đã quét bí mật, ở SHA đã merge, vào 03_CODE
  · không publish (chờ G5), không cron · GitHub DElements-Lab (ithelpdesk-delements), Google tuong.le@delements.co · không merge/rebase/
  reset/checkout/stash · trần 10 USD, chốt ở 8,5 · không làm thay sf1, sf2, sf16, sf17, NEED-01..03
MỞ RỘNG: ngoài 6 sổ việc pm kể, đã thêm: sf4/NEED-04 (cài App lên scm, fad, fashion) vì nó chặn X1 và SF-16 của CP-1; sf15 (push nhánh vượt
  ruleset `no-other-branches`) vì chính nhánh của mốc này cũng phải qua ruleset đó mới lên origin; 3 commit tài liệu của nhánh `feat/w100d`
  chưa lên origin (timeline, sơ đồ 11/12) vì timeline trên origin cũ hơn chúng · cách rà: đối chiếu từng task/need/checkpoint trong YAML
  với git log origin/main, `jarvis tasks show`, ruleset sống (`gh api .../rulesets`), báo cáo ha-sf
BÀI KIỂM XONG:
  CP-1: `node -e` đọc YAML: SF-01, 02, 03, 16 đều `Xong`, hoặc SF-16 ghi phần chặn bởi sf4 kèm số repo kiểm trên Cloud
  t5ed887: `git show origin/main:docs/project-timeline.yaml | grep -A12 "^bundle"` có `allow`; 00_README 03_CODE trỏ link gói ở SHA đã merge
  t3f2407: `node --test test/codegraph-probe.test.mjs test/graph.test.mjs test/graph-backfill.test.mjs test/bapm.test.mjs test/evolve.test.mjs`
    exit 0; `node bin/graph-backfill.mjs` (K3, K4 structure) và `node bin/evolve.mjs --mode dry` (V1 refresh, V2 improve, V3 merge đầu vào)
    exit 0 trên dữ liệu thật; K5 ngưỡng có trong `config/sources.json` kèm `docs/dedup-thresholds.md`
  X: mỗi X1, X8, X10, X11, X12 một dòng kết luận phía sf trong `docs/handoff-sf-m3.md`; X12 có kiểm lệch bộ kiểm trong `sf_catalog`
  §4c: Sheet `timeline.py verify` → VERIFY OK; ảnh Sheet, folder, task mở bằng Chrome profile Claude AI
TỰ SUY: ★ push nhánh mới lên skill-factory cần bypass ruleset `no-other-branches` (đo 14/12: rule `creation`, ithelpdesk-delements
  bypass "always"); phiên trước coi đây là việc phải hỏi (sf13 trong sf15) → làm hết ở máy, hỏi trong pane trước khi push
  · "10 mục đã duyệt" của bundle.allow: gói `bundle-main` chỉ có 6 dòng → đếm lại bằng `bundle.py` quét SHA mới, chỉ thêm dòng đã đọc và
    chắc là dương tính giả · V2/V3 "chạy dry" = liệt kê đầu vào, không soạn (BA t3f2407: V3 bỏ, V2 chỉ lõi; cần Gemini để soạn, chờ sf2)
LO NGẠI: Gemini 402 (sf2) → mọi bước gọi model chạy giả hoặc bỏ, không đổi key · folder Drive dự án mở cho tài khoản ngoài → chỉ đưa gói
  đã quét bí mật (quyết định 11/12)
NHÃN:
  việc: vừa, sản xuất skill (code + tài liệu), công ty → quy trình: thẻ này, PR, verify bằng lệnh, §4c
  công cụ: script tất định (node, bundle.py, timeline.py) → vì: việc là code và cấu hình, không có dữ liệu cần model đọc
  nền tảng: PC điều phối (test, dry), Harness Cloud (sf_catalog) → chạy ở: worktree `.claude/worktrees/sf-m3`
  tài khoản: công ty (theo: hồ sơ sf, nhãn pm) → GitHub: DElements-Lab · Drive, email: tuong.le@delements.co
  dữ liệu: internal → được gửi tới: GitHub org, Drive dự án (gói đã quét) · không gửi tới: Telegram, `brain/`, prompt phiên khác
  chi phí: ĐOÁN 4–6 USD phiên, 0 Gemini → trần: 10 USD, ai quyết: pm10
  đảo được: có (PR, nhánh); push vượt ruleset và quyền Drive/App: hỏi → tự quyết phần còn lại
  người dùng cuối: Chủ dự án, phòng IT · máy họ: "người dùng cuối chỉ dùng Gemini" → mở kết quả ở: Sheet timeline, folder Drive, Google Task
  vòng đời: đang chạy → đầu tư tới: hết CP-1 và t3f2407 dry; không làm V2 đầy đủ (chưa có issue "sửa")
CÁCH LÀM: X12: (a) `sf_catalog` báo repo nào có bản bộ kiểm lệch bản gốc dept-it (sha256), (b) job tự mở PR chép bộ kiểm vào từng repo
  (cần App ghi `tools/**`, bị `sf-push-paths` chặn), (c) táo bạo: bỏ bản chép, Mac đọc bộ kiểm từ dept-it → chọn (a): đã có sẵn sha
  trong log, không cần quyền mới; (b) đụng ruleset, (c) là việc phía harness (X8). NGUỒN: bin/cloud-catalog.sh, infra/rulesets.json, đọc 14/12
CÔNG CỤ: script tất định: node --test, bin/*.mjs, bundle.py, timeline.py. AI local (Kho llm.chat) không dùng: không có lô dữ liệu cần
  phân loại hay tóm tắt trong mốc này · lùi về: không cần
SƠ ĐỒ: không vẽ mới: thêm một bước kiểm lệch vào `sf_catalog` đã có trong `docs/diagrams/sf-system.html`; cập nhật sơ đồ nếu đổi
HỎI USER: sf2 (NEED-01) · sf1 (NEED-02) · NEED-03 · sf16 · sf17 · sf4 (NEED-04) · sf15 (sf13 + nhánh mốc này) → tin HỎI gửi pm10
```

## Hiện trạng đo 14/12 (origin/main 496b62a)
- CP-1: SF-01, 02, 03 Xong; SF-16 Đang làm (9/9 repo đạt, 5 trên Cloud, 4 kiểm tay; 3 repo scm, fad, fashion chờ sf4).
- K0 chạy hai lần (`sf_k0`); K1 có (`lib/graph.mjs`); K2 có (reviewer nhận thẻ + 3 hàng xóm); K3 phần đối chiếu blob có, ghi thật chờ G5;
  K4 phần structure có (`sf_graph_backfill`), phần `cards` chưa (cần model); K5 ngưỡng đã chọn ở M2 (0,5 / 0,7).
- V1 `refresh` dry có; V2 `improve`, V3 `merge`: chỉ liệt kê đầu vào; `bin/improve-skill.mjs` chưa từng commit.
- `feat/w100d`: 3 commit tài liệu ở máy, chưa lên origin (chờ sf13).
