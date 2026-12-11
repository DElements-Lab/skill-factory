# Bàn giao mốc w100, phiên 2 (11/12/2026)

YÊU CẦU: hoàn thiện 100% skill-factory trước tối 13/12 (sổ việc t6bdaba, t2bfef7, t8df71b); bảng 9 bước và bài kiểm ở `docs/plan-100.md`.
Trần 30 USD cho mốc; phiên 2 dùng khoảng 13 USD (gồm 7,7 USD chấm bài thử qua `claude -p`).

ĐÃ XONG
- Danh mục 117/117, skill tới Gemini (PR #69, `0d3bb21`).
- `trg_sf_catalog` đã áp giờ mới (17:00, 21:00 UTC chủ nhật, thứ ba, thứ năm); `bin/infra.mjs --dry-run --only harness` báo 0 thay đổi.
- SF-11, SF-12 phần code (PR #70): `lib/evals.mjs`, `bin/eval-skills.mjs`, cổng 5b trong `bin/factory.mjs`, bước `evals` trong `bin/cloud-nightly.sh`.
- Điểm 31 skill ở `evals/` của nhánh `state`: 30 đạt; số đo và điều chưa biết ở `docs/plan-100.md`.

ĐANG DỞ
- `payslip-complaint-review` (dept-hr-admin) 0,63, dưới ngưỡng 0,7, vẫn đang phát hành. Lượt thử trước, đề khác, được 0,87. Chờ Gemini chấm rồi mới sửa hay gỡ.
- Có skill 0,94, không skill 0,92: chưa chứng minh skill có ích. Cần đề dựa trên luật riêng của công ty.
- Cổng 5b và bước `evals` chưa chạy trên Harness Cloud: chưa có tiền Gemini. Giá ước 0,1 đến 0,2 USD mỗi skill, trần 1 USD mỗi lượt (ĐOÁN).

ĐO LẠI VIỆC CHỜ USER (11/12 18:05): sf1, sf4 chưa (`sf_catalog` dry `vXeWRwbdS8Chkxb7xm-D5g`: 6 repo chưa đọc được, check 6 pass, 3 not read) · sf2 chưa
(`sf_tool_ci` `8AJuoJcWRbGa0BnCSbi4Sw`: check xanh, review HTTP 402) · sf3 chưa (0/8 folder đầu) · sf9 chưa (`10_GEMINI` không có sf-cloud-drive).

BƯỚC KẾ
1. Hỏi lại câu Shopee trong Gemini web (skill `shopee-skills`), đọc dòng cuối `Skill: <tên> (<bản>)`.
2. sf2 xong: chạy lại `sf_tool_ci` trên nhánh `tool/auto-word-count` (tool=auto-word-count, target=it, platform=none, mode=dry).
3. sf1, sf4 xong: `sf_catalog` write, 9/9 repo, đóng SF-16 và CP-1, bỏ scm, fad, fashion khỏi `waiting`, thêm `dedupRepos` và `infra/rulesets.json`.
4. sf2, sf3 xong: `sf_nightly` mode=dry trước 18:00 UTC 13/12, ghi số file / 372; lượt này cũng chấm 8 skill bằng Gemini.
5. Cuối mốc: `timeline.py` đẩy Sheet, vẽ lại sơ đồ (bỏ hộp Mac, thêm Gemini và bài thử), gói code lên 03_CODE, ảnh lên 05_QA, DEBRIEF, Google task có sẵn.

CÒN LẠI: bước 3, 6, 7 (phần review/release), 8 (bằng Gemini), 9 của bảng.
Tự quyết: bài thử chấm trong `sf_nightly`, không thêm pipeline; skill dưới ngưỡng chỉ cảnh báo, không tự gỡ; đổi model trả lời thì chấm lại từ đầu;
chấm trước bằng Claude vì Gemini hết tiền.
Cách chạy Harness bằng API: `harnessClient`, `readKey` của `bin/infra.mjs`. PR #68 (phiên ha-cp3) còn mở, sửa `infra/harness.json` và `bin/infra.mjs`.
