# Bàn giao mốc w100 (11/12/2026)

YÊU CẦU: hoàn thiện 100% skill-factory (sổ việc t6bdaba, t2bfef7, t8df71b); bảng 9 bước và bài kiểm ở `docs/plan-100.md`. Trần 30 USD, dừng ở 85%.

ĐÃ XONG
- Danh mục 117/117 skill có thẻ (nhánh state 3b0d58e); `sf_catalog` dry `YV192nZtSYGIx89mPGkbUA` giữ đủ 117.
- Skill tới Gemini: 8 file ở Drive `10_GEMINI`, 8 skill thư viện trong Gemini, số đo ở đầu `docs/gemini-web-skills.md`.
- `sf_revert` dry `uwqSuASRTByv4_z-AEu7mw`, `sf_evolve` `V2N1pcJEQCWh3FWtP_4XpQ` (đọc được nhánh state), `sf_tool_ci` check `WPENF8r4Sgy8-044h0iHaw` (nhánh tool/auto-word-count): Success.

ĐANG DỞ
- Câu thử Shopee trong Gemini chưa đọc được dòng cuối; hỏi lại một lần.
- Trigger `trg_sf_catalog` mới đổi trong repo (17:00 và 21:00 UTC); chưa áp lên Harness bằng `bin/infra.mjs`.
- `sf_catalog` write sẽ đỏ ở bước gemini tới khi sf-cloud-drive là Editor của `10_GEMINI` (danh mục vẫn được ghi trước đó).

BƯỚC KẾ
1. Áp trigger, rồi bài thử skill (SF-11, `bin/eval-skills.mjs`, có mốc câu trả lời bừa).
2. sf1, sf4 xong: `sf_catalog` write, 9/9 repo, đóng SF-16 và CP-1, bỏ scm, fad, fashion khỏi `waiting`, thêm `dedupRepos` và `infra/rulesets.json`.
3. sf2, sf3 xong: `sf_nightly` mode=dry trước 18:00 UTC 13/12, ghi số file / 372.
4. Cuối mốc: `timeline.py` đẩy Sheet, vẽ lại sơ đồ (bỏ hộp Mac, thêm Gemini), gói code lên 03_CODE, ảnh lên 05_QA, DEBRIEF, Google task có sẵn.

CÒN LẠI: bài kiểm 1 và 3 chờ user. Tự quyết: bước gemini gắn vào `sf_catalog`, không thêm pipeline; chỉ đưa skill dùng được trong chat.
