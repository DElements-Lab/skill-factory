# Bàn giao mốc w100, phiên 3 (11/12/2026, 20:10)

YÊU CẦU: hoàn thiện 100% skill-factory trước tối 13/12 (sổ việc t6bdaba, t2bfef7, t8df71b); bảng 9 bước và bài kiểm ở `docs/plan-100.md`.
Trần 17 USD cho phần còn lại; phiên 3 dùng khoảng 13 USD (5 của phiên, 7,8 của `claude -p`), đã sát mốc dừng 85% (14,45).

ĐÃ XONG
- Danh mục 117/117, skill tới Gemini, code SF-11 và SF-12 (phiên 1, 2).
- Gỡ `payslip-complaint-review` (dept-hr-admin PR #5, `52b3794`).
- Đo skill có ích không, tìm ra nguyên nhân và sửa nhà máy (`company_rules`, `eval-skills --source`); số ở `docs/plan-100.md`.
- Soạn lại và phát hành 7 skill: dept-mkt-ecom #4, dept-fad-acc #3, dept-scm-logistic #3, dept-mkt-social #4. Đề và điểm ở `evals/house-*.jsonl` của nhánh `state`.

ĐANG DỞ
- Thư viện Gemini trên Drive vẫn là bản cũ của 7 skill, và thư viện HR vẫn còn skill đã gỡ. Danh mục ở nhánh `state` cũng chưa đọc bản mới.

BƯỚC KẾ
1. `sf_catalog` write (API, `harnessClient` của `bin/infra.mjs`), rồi `bin/gemini-sync.mjs` dựng thư viện và ghi file Drive bằng `gws` (tuong.le@delements.co), đọc lại so MD5.
   Thư viện HR giờ chỉ còn skill chung hoặc rỗng: `gemini-sync` từ chối ghi file rỗng và báo đỏ. Cần quyết: ghi file "chưa có skill" hay bỏ HR khỏi `config/gemini.json`.
2. Hỏi câu Shopee trong Gemini web (skill `shopee-skills`), đọc dòng cuối `Skill: <tên> (<bản>)`. Đề sẵn: ca 1 của `draft-shopee-task-packet` trong `house-cases.jsonl`, đáp án lane 08.
3. Sơ đồ archify (bỏ hộp Mac, thêm Gemini và bài thử), `timeline.py` đẩy Sheet, gói code lên 03_CODE, ảnh lên 05_QA, DEBRIEF, Google task có sẵn.
4. sf2 xong: `sf_tool_ci` trên `tool/auto-word-count` (target=it, platform=none, mode=dry); `sf_nightly` dry trước 18:00 UTC 13/12 nếu có sf3.
5. sf1, sf4 xong: `sf_catalog` write đủ 9/9 repo, đóng SF-16 và CP-1.

CÒN LẠI: bước 3, 6, 7 (phần review/release), 8 (bằng Gemini), 9 của bảng. sf6, sf10 chưa đọc lại.
Tự quyết: gỡ skill HR; chỉ phát hành bản mới khi hơn bản cũ và qua ngưỡng; nới luật 11 của reviewer cho hạn và ngưỡng nội bộ, vẫn cấm giá, tên khách, điều khoản với khách hay nhà cung cấp.
Cần trưởng shop Shopee quyết: khách từ chối hàng thay thế cho đơn hết hàng thì làm gì. SOP vừa dặn hướng khách tự huỷ, vừa coi việc đó là vi phạm bị phạt.
