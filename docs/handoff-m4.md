# Bàn giao mốc M4: skill đúng thư mục platform/nhóm, nguồn Drive có lọc

Viết 2026-12-11 bởi phiên `sf-m4` khi context 69%. Trạng thái: **xong thăm dò, chưa sửa repo nào**. Nhánh
`feat/m4-platform-drive` (worktree `.claude/worktrees/m4`, tách từ `origin/main` `9406d66`) mới chỉ có file này.
BIẾT = đã đo hay đọc. ĐOÁN = chưa verify.

## 1. YÊU CẦU (user qua Jarvis, 11/12, giữ đủ ý)

1. Repo phòng ban đã chia platform (vd. `dept-mkt-ecom`: `shopee/`, `tiktok/`, mỗi thư mục có `skills/`) thì skill của platform nằm
   trong thư mục platform, không ở `skills/` gốc. Đang sai: 5 skill Shopee ở `dept-mkt-ecom/skills/shopee-auto/`.
   **Bổ sung của Jarvis cùng ngày:** `dept-production` chia nhóm ở `teams/` (graphic, music, video-production-house) thì áp cùng luật:
   `teams/<nhóm>/skills/<slug>`. ElevenLabs → `teams/music/skills/elevenlabs`; 4 skill `production-auto` xếp theo nội dung vào
   video-production-house hay graphic. Rà mọi repo `dept-*` có `teams/` hay platform. Cập nhật mục "Cấu trúc" trong README từng repo,
   validator, đích đẩy của nhà máy, đường dẫn trong `docs/elevenlabs` và evals; chạy lại test ElevenLabs sau `git mv`. Báo cáo có bảng repo ×
   thư mục nhóm/platform × skill trước/sau.
2. Bỏ skill example khỏi mọi repo `dept-*`, common-skills và template của nhà máy. Không đụng `dept-brain/harness/test/fixtures` (dữ liệu
   kiểm thử; ghi rõ trong báo cáo).
3. Vì sao 5 phòng còn 0 skill (hr-admin, mkt-social, scm-logistic, fad-acc, fashion-production); sửa để mỗi phòng có skill thật.
4. Nguồn của nhà máy: mọi file .md trên Drive công ty (tài khoản tuong.le@delements.co: các Shared Drive và My Drive). Lọc bắt buộc trước khi
   vào: dữ liệu khách hàng, secret/token, PII, bản nháp, 99_ARCHIVE, trùng (băm nội dung), rỗng/quá ngắn, sinh tự động, corpus thô (vd. văn
   bản luật trong LEGAL: tự đề xuất có dùng không), lời chat thô. Gắn nhãn phòng ban và nhãn dữ liệu từng file; log lý do loại từng file.

**RÀNG BUỘC CỨNG:** repo org `DElements-Lab`; tài khoản Google tuong.le@delements.co; không gửi Chat, email, comment; không đổi quyền Drive hay
GitHub; không xoá vĩnh viễn (xoá qua PR thì được); merge PR khi CI xanh, không `--admin`, không xoá nhánh. Drive chỉ đọc, không chép nội dung
khách hay secret vào repo, prompt, log.

**CÁCH LÀM:** thăm dò rẻ trước: đếm .md, lọc thử mẫu 50 file, xem đúng/sai bằng mắt, rồi mới chạy hết. So ít nhất 2 cách lọc khác bản chất
(quy tắc tất định và model cục bộ/Haiku). Chuyển skill bằng `git mv`.

**BÀI KIỂM XONG:** (a) `gh api` tree mọi repo `dept-*`: không `SKILL.md` ở `skills/` gốc của repo có platform folder, không còn example;
(b) bảng phòng × số skill trên main trước/sau, phòng còn 0 thì có lý do và việc cần user; (c) báo cáo lọc Drive: tổng, giữ/loại theo lý do,
10 mẫu loại và 10 mẫu giữ đã xem bằng mắt; nguồn mới đã nối vào nhà máy và một lượt chạy thử sinh ≥ 1 skill từ Drive lên đúng thư mục;
(d) PR đã merge, SHA.

**HẠN MỨC:** 10 USD Claude (phiên này đã dùng 3,14). Gemini theo trần hiện có; credit trả trước đang chờ nạp (mã `sf2`): hết credit thì dừng
phần chạy model, làm phần còn lại, ghi tồn đọng. Câu cần user gom một lần gửi Jarvis. Context 70% thì bàn giao. Báo cáo cuối: SendMessage
"Jarvis".

## 2. ĐÃ XONG: số đo hiện trạng (11/12, `main`)

### 2.1 Skill trên `main` (trước)

| Repo | `skills/` gốc | Thư mục platform/nhóm | Example phải bỏ |
|---|---|---|---|
| dept-it | 48 (it-auto 15, it-backend 7, it-appsec 5, it-ecommerce 4, it-shopify 4, it-ai-backend 3, it-webflow 3, it-data 2, it-security 2, it-engineering 1, common 1, manager 1) | `teams/it/` chỉ có TEAM.md | `skills/common/common-hello`, `skills/manager/manager-hello` |
| dept-mkt-ecom | 5 (`shopee-auto`) **sai chỗ** | `shopee/skills` 1 (example), `tiktok/skills` 0 | `shopee/skills/example-hello` |
| dept-production | 5 (`music/elevenlabs`, `production-auto` 4) **sai chỗ** | `teams/{graphic,music,video-production-house}` chỉ có TEAM.md | không |
| dept-mkt-social | 0 | `meta/`, `tiktok/`, `youtube/`: `skills/` trống | không |
| dept-hr-admin | 0 | không chia | không |
| dept-scm-logistic, dept-fad-acc, dept-fashion-production | 0; chưa có `skills/`, validator, `assignments.conf` | không chia | không |
| Common-Skills | 8 | không chia | `skills/common-hello` (và dòng `common-hello system_coder` trong `assignments.conf`) |
| skill-factory | 1 | | `skills/common-auto/auto-hello` (hạt giống; `bin/codegraph-probe.mjs:16` đang trỏ tới) |

Không tính `.agents/skills/<repo>-setup` (mỗi repo một file), `dept-it/harness.io/worker-skills`, `dept-it/programs/harness-ops/macmini/skills`,
`dept-mkt-social/programs/codegraph/skill`: không phải skill phòng ban. Con số 24 của Jarvis cho dept-it là đếm thiếu.

### 2.2 Vì sao còn phòng 0 skill

- **scm-logistic, fad-acc, fashion-production** (BIẾT): không có trong `targets`, `departments`, `groups`, `dedupRepos` của `config/factory.json`,
  không có trong `config/sources.json`, `config/catalog.json`, `infra/rulesets.json`. Repo chưa có khung. Nhà máy chưa từng nhắm tới chúng.
- **hr, content** (BIẾT): có target và có dòng gán (`hr-auto main`, `social-auto main`) nhưng `published.jsonl` không có dòng nào của
  hai repo này. Nguồn của hai phòng: trang Drive `misa|base|linkedin…` (hr), `canva|youtube|figma…` (content), tài liệu trong repo. Lý do từng
  ứng viên rớt: đọc `git show origin/state:sources.jsonl`, lọc `target` hr/content (chưa đọc).
- Từ 10/12 18:00 UTC mọi lượt model dừng vì Gemini 402.

### 2.3 File .md trên Drive: 27.827 file, 25.009 nội dung khác nhau (md5)

| Shared Drive | File | Phần lớn là | Đề xuất |
|---|---|---|---|
| DE Confidential Chat Brain | 14.203 | chat thô `02_Chat_Markdown` | loại cả drive: mật, lời chat |
| Artificial Intelligence | 12.129 (29,6 GB) | 11.894 ở `…/Mac-Migration-Backup-20260529` (skill của Codex/Claude cài sẵn, `node_modules`, repo người khác, gcloud SDK) | loại bản sao lưu; giữ xét `AI FLOW`, `DE PRODUCTION HOUSE`, `VIDEO PRODUCTION AI FLOW` |
| TEAM 3: ECOM | 1.368 | 1.013 ở `04_SHARED/03_BLUEPRINT/4. BLUEPRINT ECOM` (SOP, SOW, skill của agent TikTok/Shopee/Ads: **nguồn tốt nhất**); 219 báo cáo phiên live; 39 báo cáo ngày; 60 sitemap | loại báo cáo, sitemap, `sku_entities`, `SOP cũ`, `_ARCHIVE*` |
| DE IT | 43 | app xếp lịch live, GenFarmer, helpdesk; `n8n_full_docs` 306 MB | giữ từng phần |
| TEAM 4: CUSTOMER SERVICE | 41 | các NODE, SCM DIRECTOR, CS | nguồn cho scm, fad, fashion; phải soi PII |
| MARKETING CLIENT x DE | 27 | brand guideline, task list khách | loại: dữ liệu khách hàng |
| TEAM 2: DTC SOCIAL | 15 | phân tích dạng nội dung | giữ: content |
| My Drive | 1 | | |

- `AI FLOW/DATABASE/KNOWLEDGE FILE` (93 file, 29 GB) là nguồn `drive-knowledge` đang chạy, giữ nguyên.
- Service account `sf-cloud-drive` đọc được KNOWLEDGE FILE và file thư viện nhờ quyền thừa kế từ folder cha (ĐOÁN: `AI FLOW/DATABASE`). Nó **không** có tên ở
  gốc 6 Shared Drive đã kiểm. Quyền ở các folder khác: chưa kiểm hết.
- Metadata đã tải (không có nội dung): `C:/Users/leman/AppData/Local/Temp/claude/s/917480562703/scratchpad/drive/all.json` (id, name, path, size, md5, modifiedTime).
  Mất thì chạy lại `drive files list`, `corpora=allDrives`, `q="mimeType='text/markdown' and trashed=false"` hợp với `name contains '.md'`.
  Có phiên `drive-clean` đang dọn Drive: liệt kê lại trước khi chạy thật.

## 3. Thiết kế đề xuất (chưa code)

**Đường dẫn.** Thêm `places` vào `config/factory.json`: phòng → các đơn vị `{ path, match }`, đơn vị mặc định. `releaseUnit` trả thêm `path`, `group` = tên
thư mục đơn vị. Không có `places` thì giữ `skills/<group>-auto`.

| Phòng | Đích |
|---|---|
| tiktok, shopee | `dept-mkt-ecom/tiktok/skills`, `dept-mkt-ecom/shopee/skills` |
| content | `dept-mkt-social/{meta,tiktok,youtube}/skills` khi khớp đúng một platform, còn lại `shared/skills` |
| production | `dept-production/teams/{graphic,music,video-production-house}/skills`, mặc định video-production-house |
| it, hr, scm, fad, fashion | `skills/<phòng>-auto` (repo không chia; `dept-it` chỉ một team nên không tính là chia) |

Chọn đơn vị bằng bảng regex trên tên, mô tả, tiêu đề (tất định, như `lib/route.mjs`), không thêm lượt model.

**Validator** (bản gốc ở `dept-it/tools/`, Cloud tải từ đó; 6 bản chép phải cùng sha, Common-Skills đang lệch):
- nhận `teams/<nhóm>/skills/<slug>` (nhóm = tên team);
- repo có thư mục platform hay `teams/*/skills` mà còn skill ở `skills/` gốc thì FAIL;
- bỏ qua `common-skills/` (submodule, khi checkout có `skills/` bên trong nên bị tưởng là platform);
- dòng gán cho platform/team chưa có skill thì hợp lệ (như nhóm `-auto`), vì ruleset cấm App sửa `assignments.conf`.

**Sửa trong nhà máy:** `lib/publish.mjs` (`slugsIn`, `releaseUnit`, `publishIn`), `bin/factory.mjs:231`, `bin/revert-skill.mjs` (`findSkill`: nhận skill nhà máy trong
thư mục đơn vị bằng `PROVENANCE.md`, để không gỡ skill người viết), `lib/tool.mjs`, `lib/catalog.mjs` (`departmentOf`), `lib/docs.mjs`, `bin/codegraph-probe.mjs`, test
`one-repo`, `revert`, `tool`, `catalog`, `stage2`; README, `docs/workflow.md` §S7, `docs/system-map.md`, `docs/sources.md`.

**Lọc Drive:** chạy trên PC bằng gws (chỉ đọc), ba tầng: (A) luật đường dẫn + md5 trên metadata, (B) luật nội dung (secret, PII, dạng chat, sinh tự
động, độ dài, gần trùng), (C) model cục bộ `local-llm` (Kho: `llm.chat`, phân loại 0,94 so với Haiku 0,97, 0 USD, dữ liệu không rời máy) gắn loại, phòng, nhãn dữ liệu.
So B với C trên mẫu 50, chốt theo số đo. Kết quả: danh sách giữ (id, md5, phòng, nhãn; không nội dung) trong `config/`, kiểu nguồn mới `drive-files` đọc
theo id và **bỏ file có md5 khác lúc lọc**. Log loại từng file để ở máy, không vào repo (tên file có thể chứa tên khách, nhân viên).
Corpus luật trong LEGAL: đề xuất không dùng làm nguồn skill.

**Khi Gemini còn 402:** phòng 0 skill được viết bằng Claude từ file Drive đã qua lọc, qua `bin/import-manual.mjs` (lớp 1, 3), trùng (1b, 1c), validator, một agent khác
soát theo `prompts/reviewer.md`, rồi PR thường. `PROVENANCE.md` ghi đúng cách làm, không ghi là nhà máy đã duyệt.

## 4. BƯỚC KẾ (theo thứ tự)

1. `cd "C:/Tuong/Claude-temp/skill-factory/.claude/worktrees/m4"`, `git fetch`, xem `hub.py sessions`. Clone sạch các repo phòng ban đang ở scratchpad trên (`repos/`).
   `dept-production` có phiên khác mở (`el-prod`, `el-bapm`): nhắn trước khi `git mv`.
2. Validator ở `dept-it` + test → PR → merge. Cùng PR: bỏ `common-hello`, `manager-hello`, hai dòng `common`, `manager` trong `assignments.conf`, sửa `skills/README.md`.
3. `dept-mkt-ecom`: `git mv` 5 skill sang `shopee/skills/`, bỏ `example-hello`, dòng gán `shopee main`, `tiktok main`, README, validator. PR.
4. `dept-production`: `git mv`; sửa `docs/elevenlabs/README.md`, `setup/department.yaml:24`, `.agents/skills/dept-production-setup/SKILL.md:10`, `skills/README.md`, README; tìm thêm
   đường dẫn trong evals và script; chạy test ElevenLabs (không gọi API tốn credit). `dept-it/README.md:64` cũng trỏ đường cũ.
5. `dept-mkt-social`, `dept-hr-admin`, `Common-Skills`: validator, dòng gán, example, README. Ba repo mới: chép khung từ `dept-hr-admin`.
6. Nhà máy: `places`, 3 phòng mới, bỏ `auto-hello`, test xanh, PR. Chỉ đưa 3 repo mới vào `dedupRepos` sau khi App được cài (`sf4`): `bin/cloud-nightly.sh` xin
   token cho mọi repo trong danh sách, thiếu một repo thì ĐOÁN là cả lượt đỏ ngay ở `prepare`.
7. Lọc Drive: mẫu 50 → chốt → chạy hết → nối nguồn → chạy thử.

## 5. CÒN LẠI

Cả bốn bài kiểm (a)–(d) chưa đạt. **Câu cần user** (không chặn bước 1–5):
- `sf2` (đã có): nạp credit Gemini trả trước ở AI Studio.
- `sf3`: chia sẻ quyền xem cho `sf-cloud-drive` trên các folder có file được giữ (danh sách folder có sau bước 7). Không làm thì lượt đêm không đọc được nguồn mới.
- `sf4`: cài hai App `delements-sf-reader`, `delements-sf-publisher` (đang đặt "selected repositories") lên `dept-scm-logistic`, `dept-fad-acc`,
  `dept-fashion-production`. Chưa verify App đã có ba repo này hay chưa; đọc trang Installations của org là biết.

**Tự quyết:** `shared/skills` cho skill social dùng nhiều platform; `dept-it` giữ `skills/<nhóm>` vì chỉ có một team; loại cả Confidential Chat Brain, bản sao lưu Mac và drive khách hàng.
