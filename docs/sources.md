# Nguồn vào của nhà máy: danh sách `sources`

`config/sources.json` có mục `sources`: mỗi nguồn một mục. `bin/draft-skills.mjs` (bước chạy trong `sf_nightly` trên
Harness) đọc mọi nguồn tới lịch, in một dòng số ứng viên cho mỗi nguồn, rồi chọn ứng viên để viết skill. Một nguồn hỏng
chỉ thành dòng `WARNING`, các nguồn khác vẫn chạy; cảnh báo vào `runs.jsonl` của nhánh `state`.

## Thêm một nguồn

Nguồn cùng kiểu với một kiểu dưới đây: thêm một mục vào `sources`, không sửa code. Ví dụ thư mục Drive thứ hai:

```json
{ "id": "it-dev-skill", "type": "drive-knowledge", "folderId": "<id thư mục>", "schedule": ["sun"],
  "files": "\\.md$", "headBytes": 1000000, "maxChars": 12000, "minChars": 400,
  "departments": [{ "match": ".", "to": ["it"] }] }
```

Thư mục Drive phải được chia sẻ quyền xem cho service account `sf-cloud-drive`. Kiểu nguồn hoàn toàn mới (RSS, một web
khác): viết một module `lib/adapters/<kiểu>.mjs` có `KIND`, `KEYS`, `check(entry)`, `read(entry, ctx)`, thêm một dòng
vào `ADAPTERS` của `lib/adapters/index.mjs`; phần còn lại dùng chung.

## Khoá chung

| Khoá | Nghĩa |
|---|---|
| `id` | tên nguồn trong log và báo cáo, không trùng. Không đổi `id` của nguồn Drive: nó nằm trong khoá nhớ ứng viên |
| `type` | `vercel-audit`, `drive-knowledge`, `github-docs` |
| `schedule` | `"every-run"`, `"off"`, hoặc các thứ trong tuần theo giờ UTC, vd. `["sun", "thu"]`. `sf_nightly` chạy chủ nhật, thứ ba, thứ năm lúc 18:00 UTC |
| `departments` | danh sách `{ match, to }`, luật khớp đầu tiên thắng, không phân biệt hoa thường. Không luật nào khớp thì bỏ qua, có đếm. Tài liệu: `to` đúng một phòng, skill vào phòng đó. Dự án: `to` là các phòng có thể dùng, hoặc `"any"` |

Với dự án, phòng cuối cùng vẫn do drafter chọn theo việc phòng đó làm (R2, user chốt 10/12). `to` chỉ lọc dự án khi một lượt
chạy giới hạn vài phòng (`nightly.projectDepartments`).

## Các kiểu

| Kiểu | Đọc gì | `match` so với | Khoá riêng |
|---|---|---|---|
| `vercel-audit` | Trang báo cáo Audit trên Vercel. Trang không có file dữ liệu riêng; adapter lấy khối JSON `audit-data` nhúng trong HTML | hạng mục của repo (`category`) | `url`, `tiers` (tốt trước), `maxAgeDays` (cũ hơn thì cảnh báo), `maxBytes` |
| `drive-knowledge` | File `.md` trong một thư mục Drive công ty, bằng service account chỉ đọc | tên file | `folderId`, `files` (regex tên file), `headBytes`, `maxChars`, `minChars`, `prefer` (trang khớp tiêu đề hay địa chỉ được xét trước) |
| `github-docs` | SOW, SOP, ghi chú trong repo phòng ban; chỉ nhận phòng phát hành đúng vào repo đó | `repo:đường dẫn` | `owner`, `repos`, `ref`, `maxChars`, `minChars` |

`drive-knowledge` chỉ đọc `headBytes` đầu của mỗi file, vì có file tới 8 GB. Nó không đọc `.zst`, Google Doc và thư mục
con. File được cắt theo trang (`lib/knowledge.mjs`: bản crawl web, bản lời thoại YouTube, hoặc cả file là một trang); khoá nhớ
theo địa chỉ trang, nên crawl lại không viết trùng. Khi mọi trang trong phần đầu đã xét hết thì tăng `headBytes`.

Số lượt model mỗi đêm không phụ thuộc số nguồn: trần ở `draft.maxTries` (`project`, `doc`), `draft.maxPerRun` và
`nightly` trong `config/factory.json`.

## Nguồn `drive-files` và bộ lọc Drive

File `.md` rải khắp Drive công ty vào nhà máy qua `bin/drive-filter.mjs` (chạy trên PC, gws chỉ đọc): (A) luật thư mục, tên, cỡ và md5
trên danh sách file; (B) luật nội dung: secret, dữ liệu cá nhân, lời chat, quá ngắn, gần trùng; (C) model chạy trên máy này gắn loại, phòng,
nhãn dữ liệu. Luật ở `config/drive-filter.json`. Kết quả `config/drive-files.json` chỉ có id, md5, phòng, nhãn. Log lý do từng file nằm ở
`--work`, ngoài repo, vì tên file có thể chứa tên khách. Adapter bỏ file có md5 khác lúc lọc: file sửa rồi thì lọc lại mới được đọc.

Phòng trong `waiting` (`config/factory.json`) là phòng có repo mà GitHub App chưa được cài: nguồn của phòng đó không tốn lượt model, skill đã
qua mọi lớp thì phát hành bằng PR. App cài xong thì bỏ phòng khỏi `waiting`, thêm repo vào `dedupRepos`, `config/catalog.json` và `infra/rulesets.json`.

## Vì sao module adapter, không phải mỗi nguồn một stage Harness

| | Module adapter trong một step (chọn) | Mỗi nguồn một stage (matrix) | Connector có sẵn (Airbyte) |
|---|---|---|---|
| Thời gian thêm mỗi nguồn | 0 giây khởi động | 32–59 giây khởi động stage (đo 3 lượt `sf_nightly` ngày 10/12: thời gian stage trừ step `run`) | một hệ thống phải chạy thường trực |
| Chuyển dữ liệu | trong bộ nhớ | phải lưu và tải artefact giữa các stage | cần kho đích riêng |
| Một nguồn hỏng | `WARNING`, nguồn khác chạy tiếp | cô lập tốt nhất | cô lập tốt |
| Thêm nguồn | một mục config | một mục config và danh sách matrix trong YAML | một connector và một kết nối |

Mẫu giao diện `check` / `read` lấy từ [giao thức Airbyte](https://docs.airbyte.com/platform/understanding-airbyte/airbyte-protocol);
cách chạy stage theo matrix: [tài liệu Harness](https://developer.harness.io/docs/platform/pipelines/looping-strategies/best-practices-for-looping-strategies/).
Cách hỏng của phương án chọn: một nguồn rất chậm làm chậm cả step (mỗi request có trần thời gian). Khi một nguồn cần hơn vài
phút thì tách nguồn đó thành pipeline riêng ghi kết quả vào nhánh `state`.

## `repoSources`

Danh sách cũ của `select-skills` (repo GitHub có SKILL.md để chép nguyên). Nay để trống: ba loại file nó tìm không còn trong thư
mục IT Knowledge, và lượt đêm đã tắt đường này (`candidatesPerRun: 0`, R5). Code vẫn giữ.
