# Bàn giao mốc M4, lần 2 (11/12/2026)

Thay bản 0b42c8f (đọc lại bằng `git show 0b42c8f:docs/handoff-m4.md`: YÊU CẦU, RÀNG BUỘC CỨNG, BÀI KIỂM XONG giữ nguyên ở đó, §1). Viết lúc context 85%,
phiên này đã dùng khoảng 5,9/8 USD. Scratchpad: `S = C:/Users/leman/AppData/Local/Temp/claude/s/750042381588/scratchpad`.

## ĐÃ XONG (code, chưa merge gì)
- **Repo phòng ban**: 9 worktree ở `S/wt/<repo>`, nhánh `feat/skills-in-units`, **mọi thay đổi đang CHƯA COMMIT**. Validator mới (gốc `dept-it/tools/`, chép
  đủ 8 repo kia và skill-factory): nhận `teams/<nhóm>/skills/`, báo lỗi khi repo đã chia mà còn skill ở `skills/` gốc, bỏ qua `common-skills/`,
  repo chờ skill đầu tiên thì đạt. `skills-sync.sh` cũng nhận thư mục team (chưa deploy lên Mac).
- Chuyển chỗ bằng `git mv`: 5 skill Shopee → `shopee/skills/`; `elevenlabs` → `teams/music/skills/`; `contrast-first-brand-palette` → `teams/graphic/skills/`;
  `article-to-short-video-script`, `motion-video-style-brief`, `reference-video-shot-breakdown` → `teams/video-production-house/skills/`.
- Bỏ example: `common-hello` (dept-it, Common-Skills), `manager-hello`, `example-hello`, `auto-hello`. Không đụng `dept-brain/harness/test/fixtures`.
- 3 repo scm, fad, fashion có khung theo `dept-hr-admin`. `dept-it` giữ `skills/`, lý do trong README.
- Kiểm: validator đạt trên dept-mkt-ecom, dept-production (bản chép file git theo dõi) và 7 repo còn lại. ElevenLabs sau khi chuyển: `test_post.py` 6/6,
  `run_evals.py selfcheck` 26/26; `test_sdk_mock.py` SKIP vì máy chưa cài SDK đã ghim.
- **Nhà máy** (nhánh này): `places`, `waiting` (scm, fad, fashion), adapter `drive-files`, `bin/drive-filter.mjs`, `revert-skill` theo thư mục đơn vị, 207 test đạt.

## ĐANG DỞ
- **Commit các repo phòng ban bị auto mode chặn** (lệnh gộp chạy qua `S/commit.sh`). Chưa thử lại bằng cách khác. Chờ user cho phép; chưa có PR nào.
- **Lọc Drive, chạy hết**: danh sách 27.827 file → tầng A giữ 600, `S/df/meta.json`. Tầng B+C đang chạy ở nền của phiên này, cache từng câu trả lời ở
  `S/df/model.jsonl`, ngắt thì chạy lại là tiếp. Chạy lại một lượt sau khi xong vì luật số điện thoại đã sửa giữa chừng (bản đang chạy dùng luật cũ).
- `config/drive-files.json` chưa có: không có nó thì nguồn `drive-files` báo lỗi một dòng, các nguồn khác vẫn đọc.
- Mẫu 50 xem bằng mắt: lần 1 tầng B chặn nhầm 6 file vì hộp thư vai trò `shopee@`, và cả hai tầng cho qua 8 file vận hành agent; đã sửa luật. Lần 2: B+C giữ 45,
  sai 4 (khoảng 91% đúng), riêng B khoảng 84%. Đã thêm luật cho 4 file sai đó, **chưa đo lại**. Kết quả mẫu: `S/df/sample.json`.

## BƯỚC KẾ
1. Commit, push, PR, merge khi CI xanh: `dept-it` trước (validator gốc), rồi 8 repo kia, rồi nhánh này. Message gợi ý ở `S/commit.sh`.
2. `cd "C:/Tuong/Claude-temp/skill-factory/.claude/worktrees/m4"` rồi
   `node bin/drive-filter.mjs meta --list "C:/Users/leman/AppData/Local/Temp/claude/s/917480562703/scratchpad/drive/all.json" --work S/df`, tải file mới trong `wanted.txt`
   (`S/df/fetch.sh`, gws chỉ đọc), `node bin/drive-filter.mjs judge --work S/df --out config/drive-files.json`. Xem bằng mắt 10 giữ, 10 loại, rồi commit.
3. Phòng 0 skill (hr, content, scm, fad, fashion): viết bằng Claude từ file đã qua lọc, qua `bin/import-manual.mjs`, trùng, validator, một agent khác soát, rồi PR.
   Đây cũng là lượt chạy thử "sinh ≥ 1 skill từ Drive" khi Gemini còn 402. `PROVENANCE.md` ghi đúng cách làm.
4. Docs còn nhắc chỗ cũ: `docs/system-map.md` (dòng 44–46, 64, 77, 81), `docs/workflow.md` (154, 345, 442, 483), `docs/agent-models.md` (80), sơ đồ ở `docs/diagrams/`.

## CÒN LẠI
Bài kiểm (a), (b), (c), (d) đều chưa đạt. Câu chờ user: `sf2` (credit Gemini), `sf3` (quyền xem folder cho `sf-cloud-drive`, danh sách folder có sau bước 2), `sf4` (cài 2 App lên
3 repo). **Tự quyết:** `shared/skills` cho skill social nhiều platform; 3 repo mới nằm ở `waiting`, chưa vào `dedupRepos`, `catalog.json`, `rulesets.json`; loại tài liệu GenFarmer, shadowban vì
dạy lách luật sàn; loại thư mục `main`, `system_coder`, `admin_coordination` của bản xuất agent TikTok.
