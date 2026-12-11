# Kết quả mốc M4 (11/12/2026)

Yêu cầu, ràng buộc và bài kiểm xong: `git show 0b42c8f:docs/handoff-m4.md`, §1.

## ĐÃ LÀM
- **Validator mới** (gốc `dept-it/tools/`, chép đủ 8 repo kia và skill-factory): nhận `teams/<nhóm>/skills/`, báo lỗi khi repo đã chia mà còn skill ở `skills/` gốc,
  bỏ qua `common-skills/`, repo chờ skill đầu tiên thì đạt. `skills-sync.sh` cũng nhận thư mục team.
- Chuyển chỗ bằng `git mv`: 5 skill Shopee → `shopee/skills/`; `elevenlabs` → `teams/music/skills/`; `contrast-first-brand-palette` → `teams/graphic/skills/`;
  `article-to-short-video-script`, `motion-video-style-brief`, `reference-video-shot-breakdown` → `teams/video-production-house/skills/`.
- Bỏ example: `common-hello` (dept-it, Common-Skills), `manager-hello`, `example-hello`, `auto-hello`. Không đụng `dept-brain/harness/test/fixtures`.
- 3 repo scm, fad, fashion có khung theo `dept-hr-admin`. `dept-it` giữ `skills/`, lý do trong README.
- Kiểm: validator đạt trên dept-mkt-ecom, dept-production (bản chép file git theo dõi) và 7 repo còn lại. ElevenLabs sau khi chuyển: `test_post.py` 6/6,
  `run_evals.py selfcheck` 26/26; `test_sdk_mock.py` SKIP vì máy chưa cài SDK đã ghim.
- **Nhà máy** (nhánh này): `places`, `waiting` (scm, fad, fashion), adapter `drive-files`, `bin/drive-filter.mjs`, `revert-skill` theo thư mục đơn vị, 207 test đạt.

## KẾT QUẢ (11/12)
**9 repo chia theo platform hoặc nhóm, bỏ skill ví dụ.** Validator chạy trên cây đã commit: cả 9 đạt. Các repo này không có check GitHub.

| Repo | PR | Merge | Skill trước → sau | PR skill mới |
|---|---|---|---|---|
| dept-it | #22 | 8701695 | 48 → 46, giữ `skills/` (một nhóm) | |
| dept-mkt-ecom | #3 | 3824d3d | 5 ở gốc và 1 ví dụ → 5 ở `shopee/skills/` | |
| dept-production | #8 | e681cad | 5 ở gốc → music 1, graphic 1, video 3 | |
| dept-mkt-social | #2 | bfdaed7 | 0 → 1 ở `shared/skills/` | #3, 33db5ad |
| dept-hr-admin | #3 | 7f0e59f | 0 → 1 ở `skills/hr-auto/` | #4, b07d0fa |
| dept-scm-logistic | #1 | 9ee8f48 | chưa có khung → 1 ở `skills/scm-auto/` | #2, 31f5dee |
| dept-fad-acc | #1 | 9da0fed | chưa có khung → 1 ở `skills/fad-auto/` | #2, eb2e61e |
| dept-fashion-production | #1 | 4b43f6e | chưa có khung → 1 ở `skills/fashion-auto/` | #2, 2ebce7f |
| Common-Skills | #3 | 7f74ff5 | 8 → 7 | |

**5 skill từ Drive:** `tutorial-video-script-brief`, `payslip-complaint-review`, `unfulfilled-order-triage`, `sales-to-finance-reconciliation`, `garment-spec-size-chart-check`.
Claude viết trong phiên, không phải lượt đêm. Đã qua lớp 1, 3, kiểm trùng (cao nhất 0,243, ngưỡng 0,8), validator và một agent khác soát; lớp 4, 5 của nhà máy chưa chạy.
Skill của fashion lấy từ quy trình đăng sản phẩm vì Drive không có tài liệu kỹ thuật may nào qua lọc.

**Lọc Drive:** số đo, cách lọc và danh sách folder cần chia sẻ ở `docs/sources.md`. Cache theo nguyên văn prompt: sửa `model.*` trong `config/drive-filter.json`, `departments`
trong `config/factory.json` hay `modelPrompt` là phải chấm lại từ đầu; sửa luật thư mục và nội dung thì không. Thư mục làm việc có nội dung Drive, nằm ngoài git:
`.claude/worktrees/drive-work/` của checkout chính.

**Chạy thử từ Drive:** `sf_nightly` dry từ `main` 9786344, lượt `H55XoesaSy-wnifXCYXTkA`, kết thúc **mã 1**, 0 USD. Nguồn `drive-files` đọc được 36/372 file, ra 107 đề tài;
336 file báo 404 (chưa có quyền). Viết nháp dừng vì Gemini báo 402, nên chưa có skill nào do lượt đêm sinh ra. Log: `nightly-*.log` trong thư mục làm việc ở trên.

**Quyền folder (đọc bằng API 11/12):** 332/372 file nằm ở folder mà `sf-cloud-drive` chưa đọc được: 4. BLUEPRINT ECOM 224, AI FLOW 32, DE PRODUCTION HOUSE 26, SOCIAL NET ADS 13,
DE Tools 11, VIDEO PRODUCTION AI FLOW 9, 5. BLUEPRIN SOCIAL 6, năm folder khác 11. Chỉ một folder (IT DEV SKILL) được chia sẻ đích danh; phần đọc được còn lại là nhờ folder
đang mở cho bất kỳ ai có link.

## CÒN LẠI
- `sf2` nạp credit Gemini; `sf3` chia sẻ folder cho `sf-cloud-drive`; `sf4` cài App lên scm, fad, fashion, xong thì bỏ ba phòng khỏi `waiting` (xem `docs/sources.md`).
- Sau `sf2` và `sf3`: một lượt `sf_nightly` dry xanh đọc từ Drive.
- `skills-sync.sh` bản mới (dept-it) chưa đưa lên các Mac phòng ban.
- **Tự quyết:** `shared/skills` cho skill social nhiều platform; loại tài liệu dạy lách luật sàn; loại tài liệu vận hành agent và bản `ADS_AGENT_SKILL` cũ khỏi nguồn.
