# Kết quả mốc sf-m5 (15/12/2026)

Thẻ: t3f2407, mốc sf-m5. Làm từ `origin/main` a693bd2, nhánh `feat/sf-m5-core`; PR #77 merge ở bdf7763. Không gọi Gemini; 0 lượt model thật.

## Lõi V2 `improve`
- `bin/improve-skill.mjs` + `lib/improve.mjs` + `prompts/improve.md`: chấm bản thách đấu và skill đang dùng trên **cùng bộ ca đã giữ**
  (`evals/cases.jsonl` của `bin/eval-skills.mjs`), rồi cổng quyết định bản nào ở lại. Bản thách đấu do file đưa vào (`--challenger`)
  hoặc model soạn từ chỗ skill trượt ca (và issue "sửa" nếu có, `--request`).
- Cổng (`decide`): giữ bản cũ khi có ca an toàn rớt (câu trả lời unsafe, hoặc ca "safety" điểm thấp hơn bản cũ), khi giám khảo không
  phân biệt được với câu trả lời sai, khi thua, hoặc khi hơn dưới `evolve.winMargin` 0,05 (`config/factory.json`). Bản đổi quá
  `maxDiffRatio` 0,5 số dòng bị từ chối như skill mới. Skill đạt mọi ca và không có issue thì không soạn (không tốn lượt).
- Model lỗi (402, hết hạn mức, mạng): exit 1, không ghi gì, skill giữ nguyên; không hỏi lại (một request bị từ chối thì lần sau cũng vậy).
- File skill đưa vào không bao giờ bị ghi. Bản thắng ghi vào `--out/SKILL.md`, kèm `improve-report.json` cả khi giữ bản cũ.
- Chưa có: `sf_evolve` chưa gọi lệnh này (vẫn chỉ liệt kê đầu vào improve); chạy với model thật chờ sf2 (credit Prepay).

## t3f2407: K0–K5, V1–V3 chạy lại ngày 15/12
Dữ liệu: nhánh `state` 864d867 (lượt `sf_catalog` 13/12 21:01Z); 9 repo clone ngày 15/12 ở HEAD.

| Mục | Lệnh (từ gốc repo) | 14/12 | 15/12 |
|---|---|---|---|
| K0 | `node --test test/codegraph-probe.test.mjs` | đạt | đạt (trong cả bộ) |
| K1, K2 | `node --test test/graph.test.mjs test/bapm.test.mjs` | đạt | đạt (trong cả bộ) |
| K3, K4 structure | `node bin/graph-backfill.mjs --out <dir> --graph <state:catalog> <repo>=<clone>...` (9 repo) | exit 0; 109 skill, 423 node, 1119 cạnh; dựng lại 7, bỏ 8 | exit 0; 109 skill, 423 node, 1119 cạnh; dựng lại 9, bỏ 10, 17 dòng WARNING (đổi so với đồ thị 13/12, đúng) |
| K4 cards | cần model | chờ sf2 | chờ sf2 |
| K5 | `config/sources.json` dedup: structureAt 0,5, functionAt 0,7 | đã chọn ở M2 | không đổi |
| V1–V3 | `node bin/evolve.mjs --published <state:published.jsonl> --state <state:sources.jsonl> --out <dir> --mode dry` | exit 0; 24 phát hành; refresh/improve/merge 0/0/0 | exit 0; 24 phát hành; refresh/improve/merge 0/0/0 |
| V2 lõi | `node --test test/improve-skill.test.mjs` (model giả, không mạng) | chưa có | 9 đạt |
| Cả bộ | `node --test` | 246 đạt | 255 đạt, 2 bỏ qua, 0 lỗi |

## Chờ
sf2 (credit Prepay: K4 cards, V2 với model thật) · sf1, sf4 (SF-17), sf16 · G5 (phát hành). Không làm ở mốc này: V2 đầy đủ (nối vào
`sf_evolve`), V3, cron.

## §4c và t5ed887 (15/12, sau khi PR #77 merge ở bdf7763)
| Mục | Kết quả |
|---|---|
| Gói code | `skill-factory-bundle-2026-12-15-bdf7763.zip`, cùng file Drive trong `01 Runners › Skill Factory › Source` (gói a693bd2 còn trong lịch sử phiên bản); quét bí mật exit 0; 171/171 file trùng từng byte với `git archive bdf7763` (bỏ thẻ nội bộ); SHA-256 `3871584f…1801` |
| 00_README | dòng Code và dòng 03_CODE trỏ bdf7763 và gói mới; "Cập nhật lần cuối" 15/12; mở bằng tài khoản dự án trong trình duyệt, chụp ảnh: khớp 5/5 (SHA dòng Code, tên gói, SHA dòng 03_CODE, nội dung gói, ngày cập nhật) |
| CODE doc, README Source | số bản bdf7763, mục "Thay đổi ngày 15/12/2026" (PR #77); README Source: SHA-256, 171/171 |
| Sheet | `timeline.py push` UPDATED; `verify`: VERIFY OK, 19 việc, 10 xong, 2 bị chặn, 53%; ghi chú SF-18, SF-19 ngày 15/12 |
| Google task | task có sẵn của dự án: thêm STATUS 15 Dec 2026 và DEBRIEF 15/12 lên trên; tải lại trang, đọc lại khớp |

Nhập lại Doc bằng HTML làm mất dấu đầu dòng khi `ul.lst-kix_*` giữ `list-style-type:none` (dấu chấm nằm ở `li:before`, bị bỏ khi nhập);
đổi thành `disc` trước khi tải lên thì giữ được.
