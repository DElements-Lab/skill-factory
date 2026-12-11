# Đường Mac/OpenClaw đã bỏ

User 11/12: "toàn bộ workflow phải chạy pipeline ở harness.io" · "Mac ko dùng openclaw hay codex mà chỉ dùng gemini web".
Luồng xuất bản skill dùng chung chạy bằng pipeline `sf_*` trên Harness Cloud, model gọi qua `lib/model.mjs`. `draft-skills` và
`factory` không còn cờ `--backend`. Không xoá file nào: phần cũ chuyển vào `legacy/` bằng `git mv`, không gì gọi tới nó.

| File trong `legacy/` | Trước là | Thay bằng |
|---|---|---|
| `openclaw.mjs` | `lib/openclaw.mjs`: gọi CLI OpenClaw trên Mac | `lib/agent.mjs` (phần kiểm dùng chung) + `lib/model.mjs` |
| `factory-mac-dry-run.md` | skill `.claude/skills/factory-mac-dry-run` | chạy `sf_nightly` với `mode=dry` |

Job đêm `local.skill-factory` trên Mac IT: không còn (đọc trên Mac 11/12, `launchctl list` chỉ có `local.skills-sync`).
`skills-sync` thuộc kit `harness.io`, ngoài repo này, chưa đụng tới.

## File còn chữ "openclaw" và lý do giữ

`git grep -il openclaw -- . ':!legacy'` chỉ được ra đúng các file này (test `test/legacy.test.mjs` canh):

| File | Lý do giữ |
|---|---|
| `README.md`, `distribution/personal-skill-factory/SKILL.md` | Cách cài và chạy Factory cá nhân trong workspace của thành viên. Luồng này dùng CLI local để xuất Preview |
| `docs/legacy.md`, `test/legacy.test.mjs` | Chính danh sách này và test canh nó |
| `config/graph-vocab.json` | Từ điển nhận nền tảng được nhắc trong **nội dung skill** (skill cũ trong Kho có nhắc); là dữ liệu, không gọi gì. Bỏ từ này phải tăng `version` và dựng lại toàn bộ graph |
| `test/review-cards.test.mjs` | Kiểm prompt reviewer liệt kê đúng từ điển trên |
| `config/review-criteria.json` | Số đo đã ghi ngày 11/12 của câu rq3 |
| `tools/validate-skills.mjs` | Bản chép validator tin cậy của `dept-it`, phải giống bản gốc; luật ở đó chặn skill sửa cấu hình OpenClaw |
