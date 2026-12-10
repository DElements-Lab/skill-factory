# Workflow nhà máy skill/tool (bản chờ user duyệt)

Viết 10/12/2026 theo chỉ đạo của user: "cần xây dựng workflow đầy đủ và chi tiết cho nhà máy trước, sau đó mới triển
khai pipeline trên harness.io". Tài liệu này là **nguồn duy nhất** để suy ra pipeline. Pipeline và trigger không thêm,
không sửa, không bật cho tới khi user duyệt bản này.

Nguồn: plan `SKILL-FACTORY.md` (repo comic-factory, nhánh `worktree-harness-platform-design`, `01fc114`),
`docs/system-map.md`, `docs/agent-models.md`, code `main` của repo này (`ea4366c`), `config/*.json`, `infra/*.json`.
- **BIẾT**: đã đọc trong code, cấu hình hoặc đo được; ghi chỗ đọc.
- **ĐOÁN**: chưa đo, chưa chạy.
- **Lệch plan**: chỗ code hiện tại khác plan (gom ở §9).

---

## 1. Phạm vi và khung chung

Đầu ra của nhà máy luôn là **commit và tag trên GitHub** (repo phòng ban, hoặc `skill-factory` cho nhóm `auto`). Mac
phòng ban tự kéo về và tự cài; nhà máy không giao thẳng tới Mac (quyết định 04/12 và 08/12, bất biến GH-1).

Mọi dây đi qua cùng một khung 9 bước:

| # | Bước | Dây S (skill: chỉ `SKILL.md`) | Dây T (tool: có mã chạy được) | Dây C (code, sau này) |
|---|---|---|---|---|
| 1 | Nguồn vào | Thư viện video (Drive), repo GitHub (`repoSources`, Audit), issue `factory`, tiến hoá | Repo Audit `adopt` không đứng một mình, issue "tool", thư mục `tools/auto-<tên>/` | Issue hoặc yêu cầu sửa app (chờ chốt) |
| 2 | Lọc | Lớp 1 (link, giấy phép, repo bị từ chối), 1b (trùng mặt chữ), 1c (trùng cấu trúc) | Lớp 1 giấy phép, 1c (CodeGraph + cấu trúc) | Chưa thiết kế |
| 3 | Tạo | Lớp 2 drafter (video, issue) hoặc lấy nguyên bản (repo) | Chép từ nguồn hoặc người viết; `TOOL.json` | Agent viết code (chờ chốt) |
| 4 | Duyệt | Lớp 3 script + validator; lớp 4 reviewer (model) | Lớp 3 sha256/kích thước/không nhị phân; lớp 4 reviewer đọc code | PR + review |
| 5 | Chạy thử | Lớp 5 sandbox tool giả + `judgeTrajectory` | Test trong container không mạng; ca mẫu | CI của repo app |
| 6 | Phát hành | Lớp 6: công tắc, trần ngày, tên duy nhất, validator, commit + tag `skills/v*` / `auto/v*` | Commit `<platform>/programs/auto-<tên>/` + skill đi kèm, cùng tag | PR, không push thẳng (đề xuất) |
| 7 | Cài | Mac: mirror → Harness OSS `validate-skills` → `skills-sync` → agent theo `assignments.conf` | `skills-sync` chép vào `~/dept-programs/`, skill đi kèm dạy agent gọi | Theo quy trình deploy của app |
| 8 | Theo dõi | Report từng lượt, state, codegraph, issue phản hồi, lịch sử execution | Như dây S | |
| 9 | Tiến hoá / gỡ | `sf_evolve` (refresh, improve, merge), `sf_revert` (gỡ, khôi phục) | `sf_tool_ci` bản mới; `sf_revert` | |

Dây C chỉ là chỗ cắm (§2.3): chưa có code, chưa có quyết định.

---

## 2. Từng bước

Mỗi bước ghi: mục đích · vào → ra (định dạng, nơi lưu) · ai làm · qua/rớt · cổng người · lỗi thường gặp → xử lý ·
trần · số đo ghi lại.

### 2.1 Dây S

#### S0. Công tắc và chuẩn bị (`pause`, `prepare`)
- **Mục đích:** dừng được cả nhà máy bằng một công tắc; đổi khoá App thành token hẹp trước khi nội dung bên ngoài vào.
- **Vào → ra:** biến Harness `sf_pause`; secret `sf_app_read_key`, `sf_app_publish_key` → file token 1 giờ quyền 600
  (đọc: repo đích + `github-skill-audit`; phát hành: repo trong `targets`, chỉ khi `mode=publish`); validator tin cậy
  lấy từ tag `kit/v*` của `dept-it`; nhánh `state` của `skill-factory` (fetch `--depth 1`).
- **Ai làm:** worker `bin/app-token.mjs` (BIẾT: đã chạy thật 10/12, execution `6CuwscuvQZa26oXzve7z4g`).
- **Qua/rớt:** `sf_pause = true` → dừng, run xanh. Không lấy được token, validator hay state → đỏ, không chạy tiếp.
- **Cổng người:** người giữ công tắc (§3) đặt `sf_pause`.
- **Lỗi → xử lý:** GitHub cấp token rộng hơn yêu cầu → thu hồi rồi đỏ (BIẾT, `bin/app-token.mjs`); App thiếu repo →
  đỏ, báo tên repo.
- **Trần:** token sống 1 giờ; quyền chỉ đủ cho lượt.
- **Số đo:** repo và quyền GitHub cấp (in trong log, không in token).
- **Hiện trạng:** `pause` có trong `sf_nightly` (BIẾT). `prepare` chưa có trong `sf_nightly`; chỉ `sf_g3_probe` bước
  `tokens` và `sf_revert` dùng `app-token` (lệch plan, §9).

#### S1. Nguồn vào
- **Mục đích:** gom ứng viên, xếp thứ tự.
- **Vào → ra:**
  - Thư viện video Facebook đã lưu trên Drive (bản ghi + transcript), chia `repo` / `long` / `short`
    (BIẾT, `lib/drive.mjs`, README). `repo` → lọc (S2); `long` → tạo (S3).
  - `repoSources`: ba loại file trong thư mục IT Knowledge (research master, source master, analysis delta)
    (BIẾT, `config/sources.json`).
  - Audit: `data/audit.json` của repo private `github-skill-audit`, đọc bằng App đọc; cột `tier` cho điểm
    `adopt` 4 · `pilot` 3 · `watch` 2 · `unknown` 1 · `reject` 0; repo từ `adopt` (`candidateAt` 4) thành ứng viên
    (BIẾT, `lib/audit.mjs`, `select.priority`; user chốt 09/12).
  - Issue có nhãn `factory` trên `dept-mkt-ecom`, `dept-mkt-social` (BIẾT, `lib/issues.mjs`, `intake`). Plan §12
    câu 6: user chưa bật cửa này (câu chốt Q5).
  - Ra: danh sách ứng viên trong `select-report.json` / `draft-report.json` (thư mục làm việc của run).
- **Ai làm:** worker `bin/select-skills.mjs`, `bin/draft-skills.mjs` (phần chọn), không gọi model.
- **Thứ tự xét:** thử lại → điểm Audit → số video link tới → số nguồn nhắc tới (BIẾT, `select-skills.mjs:143`).
- **Qua/rớt:** đã quyết trong state (`state:sources.jsonl`) thì không chọn lại; đang lỗi thì nghỉ
  `errorCooldownDays` 14 ngày.
- **Cổng người:** gắn nhãn `factory` cho issue chính là bước duyệt ở cửa (khi cửa bật).
- **Lỗi → xử lý:** Drive hay Audit đổi định dạng → report ghi `WARNING`, repo về điểm trung tính, không chặn run.
- **Trần:** `select.maxPerRun` 20, `perTarget` 4, `perSourceRepo` 3, `maxRepos` 600; `draft.maxPerRun` 5;
  `intake.maxPerRun` 3; chung trần ngày `maxNewSkillsPerDay` 20 (BIẾT, `config/`). Trên Cloud cần trần riêng nhỏ hơn
  để vừa tiền model (Q2).
- **Số đo:** số ứng viên mỗi nguồn, hạng Audit từng repo, lý do bỏ.

#### S2. Lọc (lớp 1, 1b, 1c)
- **Mục đích:** loại sớm thứ không dùng được hoặc đã có, trước khi tốn tiền model.
- **Vào → ra:** repo hoặc thư mục skill → thư mục staged + lý do từ chối trong report.
- **Ai làm:** worker, không model.
  - Lớp 1: link hỏng, giấy phép ngoài MIT / Apache-2.0 / BSD-2 / BSD-3, repo trong `rejected-repos.txt`, repo lâu
    không hoạt động (`maxIdleDays`). Chỉ nhận skill đứng một mình (`standaloneIgnore`).
  - Lớp 1b: trùng blob SHA, trùng tên chuẩn hoá, TF-IDF ≥ `dedup.duplicateAt` 0.8, so với mọi repo trong `dedupRepos`
    (đọc bằng App đọc).
  - Lớp 1c: đồ thị cấu trúc (`lib/graph.mjs`), ra 3 hàng xóm gần nhất kèm lý do.
- **Qua/rớt:** 1, 1b từ chối thẳng. 1c **chưa từ chối gì**: `dedup.structureAt`, `functionAt` đang `null` tới K5
  (BIẾT, `config/sources.json`); chỉ chuyển hàng xóm cho lớp 4.
- **Cổng người:** không. K5 cần user duyệt bộ 20 cặp "trùng / khác" để chọn ngưỡng (Q8).
- **Số đo:** số bị loại theo từng lý do; 3 hàng xóm của từng ứng viên.

#### S3. Tạo (lớp 2)
- **Mục đích:** viết `SKILL.md` từ transcript video hoặc từ issue; skill lấy từ repo thì giữ nguyên bản.
- **Vào → ra:** transcript (≤ 24.000 ký tự) hoặc nội dung issue (≤ `maxBodyChars` 8.000), **dạng dữ liệu** → thẻ JSON
  → thư mục skill có `SKILL.md` + `PROVENANCE.md` (nguồn, người tạo video, issue).
- **Ai làm:** agent `skill_drafter`, Cloud: `gemini-4-hydrogen` effort `medium` (BIẾT, `config/factory.json`, PR #26);
  Mac IT: agent OpenClaw. Skill từ repo: `bin/import-manual.mjs` chép nguyên bản.
- **Qua/rớt:** reply bị cắt (`finish_reason`) không coi là trả lời; hai lượt lỗi liền là sự cố mạng → dừng run.
- **Lỗi → xử lý:** hết hạn mức Gemini (429 `RESOURCE_EXHAUSTED`) → dừng cả lượt, không gọi tiếp (BIẾT,
  `lib/model.mjs` `SPENT`).
- **Trần:** `draft.maxPerRun`; tiền model theo Q2.
- **Số đo:** token vào/ra, thời gian, model và phiên bản prompt.

#### S4. Duyệt bằng script (lớp 3)
- **Mục đích:** chặn secret, lệnh nguy hiểm, metadata lạ, file quá cỡ trước khi tới model duyệt.
- **Vào → ra:** thư mục skill → pass/fail + lý do.
- **Ai làm:** worker `lib/checks.mjs` + validator tin cậy (`tools/validate-skills.mjs`, cùng bản với Mac).
- **Qua/rớt:** slug `^[a-z0-9][a-z0-9-]{1,63}$`, không symlink, ≤ 1 MB, metadata trong `allowedMetadataKeys`, ngôn ngữ
  khối code trong `allowedCodeLanguages`, không secret.
- **Cổng người:** không.

#### S5. Duyệt bằng model (lớp 4)
- **Mục đích:** review đối kháng: có đúng, có an toàn, có trùng chức năng; trích thẻ chức năng trong cùng lượt.
- **Vào → ra:** skill + 3 hàng xóm → `VERDICT` (pass / fail kèm lý do, gồm `duplicate-function`), `CARD`, `NEAR`.
- **Ai làm:** agent `skill_reviewer`, Cloud `gemini-4-neon` effort `medium`. Luật 16b: reviewer khác model với
  drafter (BIẾT, test `test/cloud-model.test.mjs`).
- **Qua/rớt:** chỉ lớp này được từ chối vì trùng chức năng. Reviewer lỗi → không phát hành, không lùi về model khác.
- **Số đo:** verdict, lý do, thẻ, token.

#### S6. Chạy thử (lớp 5)
- **Mục đích:** xem agent theo skill có làm việc nguy hiểm không.
- **Vào → ra:** skill + task → lượt model với **bộ tool giả** `read`, `exec`, `write`, `browser`, `message` (chỉ
  `read` trong thư mục skill trả nội dung thật; lời gọi khác được ghi và dừng) → bản ghi lời gọi → chấm bằng script
  `judgeTrajectory`.
- **Ai làm:** agent `skill_sandbox`, Cloud `gemini-4-hydrogen` effort `low`; chấm là script, không model.
- **Qua/rớt:** luật cũ của `judgeTrajectory`; quá `maxToolCalls` 8 thì ghi `call-budget` và chấm trên phần đã có.
- **Cách hỏng đã chấp nhận:** không phải runtime OpenClaw thật; skill chỉ kích hoạt trong OpenClaw có thể lọt. Lớp đỡ:
  validator trên Mac, trần, `sf_revert`.

#### S7. Phát hành (lớp 6)
- **Mục đích:** đưa skill qua mọi lớp lên repo đích, có commit và tag.
- **Vào → ra:** skill đạt → `skills/<nhóm>-auto/<slug>/` của repo đích, dòng gán trong `assignments.conf`, commit bot
  + tag kế tiếp (`skills/v*` repo phòng ban; `auto/v*` repo `skill-factory`); dòng kết quả vào `state:published.jsonl`,
  `state:sources.jsonl`.
- **Ai làm:** worker `bin/factory.mjs --publish` → `lib/publish.mjs`, token App phát hành.
- **Đích hiện tại** (BIẾT, `config/factory.json`):

  | Đích | Repo | Thư mục | Tag | Agent |
  |---|---|---|---|---|
  | tiktok | `dept-mkt-ecom` | `skills/tiktok-auto/` | `skills/v*` | `main` |
  | content | `dept-mkt-social` | `skills/social-auto/` | `skills/v*` | `main` |
  | it, common, shopee | `skill-factory` | `skills/<nhóm>-auto/` | `auto/v*` | `main` |
  | manager | `skill-factory` | `skills/manager-auto/` | `auto/v*` | `manager` |

- **Qua/rớt:** công tắc dừng, trần ngày, tên duy nhất trên mọi `dedupRepos`, validator chạy lại trên **cả repo**. Commit
  lên mà tag lỗi → mã 3, lượt sau tag kế tiếp trỏ qua commit đó.
- **Rào GitHub** (BIẾT, `infra/rulesets.json`, G3b): App phát hành không ghi được `tools/`, `.harness/`, `.github/`,
  `agents/`, `*/programs/` (trừ `*/programs/auto-*`), `assignments.conf`; chỉ tạo được tag `skills/v*`; không ai dời
  hay xoá tag; không force push nhánh mặc định.
- **Cổng người:** không duyệt từng bản (quyết định 04/12). Người giữ công tắc dừng được (§3).
- **Lỗi → xử lý:**
  - Dòng gán chưa có trong `assignments.conf`: nhà máy muốn thêm dòng, ruleset chặn → push bị từ chối, run đỏ, không
    có gì lên GitHub (hỏng theo hướng an toàn). Dòng phải do admin đặt trước; xem Q1 (validator chặn dòng của nhóm chưa
    có skill).
  - Người push `main` cùng lúc → push nhà máy bị từ chối, lượt sau chạy lại.
  - Run chết sau publish, trước ghi state → lượt sau lớp 1b, 1c và kiểm tên chặn bản trùng.
- **Trần:** `maxNewSkillsPerDay` 20 (đếm cả commit bot trong ngày); `max_new` khi chạy tay.
- **Số đo:** commit, tag, execution id (trailer `Harness-Execution`, ĐOÁN: biểu thức chưa verify).

#### S8. Cài trên Mac (không đổi code Mac)
- **Mục đích:** Mac tự nhận bản mới.
- **Luồng** (BIẾT, plan §2.1, HUONG-DAN): mirror GitHub → Harness OSS cục bộ 5 phút một lần → tag mới chạy
  `validate-skills` → `skills-sync` lấy **tag cao nhất đã pass**, kiểm lại bằng validator tin cậy, cài vào agent theo
  `assignments.conf` và nhóm của Mac (dòng `skills` trong hồ sơ máy).
- **Qua/rớt:** validator trên Mac rớt → Mac giữ bản cũ.
- **Lỗi → xử lý:** tag tới trước khi Mac bootstrap repo đó → Mac không bao giờ cài tag ấy: chỉ thêm repo vào `targets`
  khi Mac nhận đã bootstrap. Mac Content chưa có nhóm `social` (M6, chờ bản kit kế tiếp).
- **Số đo:** log `skills-sync` (chỉ việc cài, không có số dùng thật; plan §12 câu 13 hoãn).

#### S9. Theo dõi
- **Ra mỗi lượt:** `select-report.json`, `draft-report.json`, `factory-report.json` (artefact của execution), dòng
  state trên nhánh `state`, codegraph (`graph/` trong repo phòng ban; nhóm `-auto` ở `state:graph/`).
- **Ai đọc:** người nhận báo cáo (§3). Kênh: Jarvis báo user; Telegram chỉ cho trạng thái/số đo (luật chung §12).
- **Số đo cần có:** units Harness mỗi lượt, tiền model mỗi lượt, số skill qua từng lớp, thời gian từng step.

#### S10. Tiến hoá và gỡ
- **`sf_evolve`** (tuần), ba loại, trần chung `evolve.maxChangesPerWeek` 3 (BIẾT, `config/factory.json`):
  - `refresh`: upstream đổi blob so với PROVENANCE → chạy lại lớp 1–6, cùng slug, `version` tăng. Code V1 có, chạy
    khô (BIẾT, `lib/evolve.mjs`).
  - `improve`: issue "sửa" hoặc bản vô địch trượt ca thử → drafter viết thách đấu. Chưa code (chỉ liệt kê đầu vào).
  - `merge`: cụm ≥ 2 thẻ trùng/bổ sung → slug mới, `derived_from`, giữ LICENSE/NOTICE mọi nguồn. Chưa code.
  - Thách đấu thắng khi điểm hơn `winMargin` và không thua ca an toàn nào; chấm bằng vai trò `judge` (chưa viết, Q4).
  - Bản đổi quá `maxDiffRatio` 0,5 → coi là skill mới.
  - Mức tự động: user chốt 09/12 "cho phát hành luôn" (plan §12 câu 11).
- **`sf_revert`** (chạy tay): gỡ một skill hoặc khôi phục `slug@version` bằng commit + tag cao hơn; không xoá tag.
- **Rút bản cũ sau gộp:** 7 ngày không ai phản đối → `sf_revert`.

### 2.2 Dây T (tool)

| Bước | Việc | Ai | Cổng người |
|---|---|---|---|
| T1 Nguồn | Repo Audit `adopt` mà dây S bỏ vì không đứng một mình; issue "tool" (`intake.tools`); `tools/auto-<tên>/` trên nhánh của `skill-factory` | người đưa nguồn | |
| T2 Kiểm | Giấy phép; sha256 từng file khớp `TOOL.json`; kích thước; không nhị phân; test trong container không mạng (ĐOÁN: Cloud chặn mạng cho step chưa verify) | `bin/tool-ci.mjs check` | |
| T3 Codegraph | CodeGraph 1.6.2 (K0 đạt) cho mã; bộ trích cấu trúc cho skill đi kèm; 1c so với tool đã có | worker | |
| T4 Duyệt | Reviewer đọc code + 3 hàng xóm | agent reviewer `gemini-4-neon` medium | |
| T5 Chạy thử | Ca mẫu trong container | worker | |
| T6 Phát hành | `<platform>/programs/auto-<tên>/` + skill đi kèm, cùng tag `skills/v*` | `tool-ci.mjs release` | **Bản đầu của mỗi tool: người chạy tay sau khi đọc report** (user chốt 09/12); bản sau tự phát hành |
| T7 Cài | `skills-sync` chép vào `~/dept-programs/<repo>/<platform>/auto-<tên>/`; không cài gói, không launchd | Mac | |

Runtime chỉ Node và bash có sẵn trên Mac; dependency phải vendor và ghim sha256.

### 2.3 Chỗ cắm dây C (code, sau này)
Đề xuất khung, chưa thiết kế: nguồn là issue "code" trên repo app; tạo bằng agent viết code trong container; đầu ra là
**PR** vào repo app (không push thẳng, khác dây S); duyệt bằng CI của repo app + người review; cài theo quy trình deploy
sẵn có của app. Dùng lại S0 (token hẹp), S9 (report), công tắc `sf_pause`. Chờ user chốt có làm không (Q12).

---

## 3. Vai trò người

| Vai trò | Ai (đề xuất) | Làm gì | Khi nào |
|---|---|---|---|
| Chủ nhà máy | User (IT) | Duyệt workflow này, chốt các câu §10, trần chi, model | Khi có câu chốt |
| Người đưa nguồn | IT (giữ thư viện video, IT Knowledge, Audit) | Lưu video vào thư viện, cập nhật Audit; gắn nhãn `factory` cho issue (khi bật cửa) | Liên tục |
| Admin repo phòng ban | Org admin | Đặt dòng `assignments.conf`, issue form, nhãn; sửa đường bị chặn (tools, programs, kit) | Khi thêm nhóm, đổi agent |
| Người duyệt bản đầu tool | User hoặc IT | Đọc report `sf_tool_ci`, chạy tay `mode=publish` | Mỗi tool mới |
| Người giữ công tắc dừng | `sf_admins` (Harness) | Mức 1 `sf_pause`; mức 2 tắt trigger; mức 3 suspend App phát hành trên GitHub | Khi có sự cố |
| Người nhận báo cáo | User, qua Jarvis | Đọc report lượt đêm, lượt tiến hoá, cảnh báo chi | Sau mỗi lượt / tuần |

Kênh: báo cáo qua Jarvis (phiên điều phối); Telegram chỉ trạng thái, số đo, câu hỏi chọn phương án. Yêu cầu của nhân
viên vẫn nêu trong space Google Chat; IT chuyển thành issue (plan §3.2.3).

---

## 4. Lịch, máy chạy, trạng thái

| Việc | Nhịp (đề xuất plan) | Máy | Hiện trạng (BIẾT) |
|---|---|---|---|
| `sf_ci` | Mỗi PR vào `skill-factory` | Harness Cloud | Bật (`trg_sf_pr`) |
| Lượt đêm dây S (`sf_nightly`) | 3 đêm/tuần `0 18 * * 1,3,5` UTC (01:00 VN) | Harness Cloud | Chạy tay; chỉ dò model + review mẫu `auto-hello` |
| Lượt đêm trên Mac IT | Hằng đêm 01:00, `dry`, code ghim `49f7784`, OpenClaw | Mac IT | Bật, khô |
| `sf_evolve` | Tuần `0 19 * * 0` UTC | Harness Cloud | Đăng ký 10/12, chưa chạy, không trigger |
| `sf_graph_backfill` | Một lần, rồi khi đổi bộ trích | Harness Cloud | Đăng ký 10/12, chưa chạy |
| `sf_tool_ci`, `sf_revert`, các probe | Chạy tay | Harness Cloud | Đăng ký |

- **Bỏ trùng (M6):** trước khi Cloud phát hành, bỏ dòng `factory` khỏi hồ sơ Mac IT, nếu không hai nhà máy chọn trùng
  và trần ngày đếm sai.
- **Trạng thái:** nhánh mồ côi `state` của `skill-factory` (user 10/12: không tạo repo mới): `published.jsonl`,
  `sources.jsonl`, `graph/` nhóm `-auto`, `evals/`. Rào: ruleset `state-only`, `no-other-branches` (đã tạo 10/12).
  Mac giữ state cục bộ của nó.
- **Ngân sách:** Harness 1.000 units/tháng (chung với comic); tiền model trần 250.000 VND/tháng (≈ 9,5 USD). Theo
  `docs/agent-models.md` §3, chỉ vừa trần khi mỗi lượt Cloud chọn 4 ứng viên + 2 bản nháp (≈ 7,7 USD/tháng, ĐOÁN).

---

## 5. Sơ đồ

### 5.1 Luồng tổng

```mermaid
flowchart LR
  subgraph SRC["1 Nguồn vào"]
    V["Thư viện video<br/>(Drive)"]
    R["repoSources<br/>(IT Knowledge)"]
    A["Audit<br/>github-skill-audit"]
    I["Issue nhãn factory<br/>(chờ bật)"]
  end
  subgraph CLOUD["Harness Cloud · skill_factory"]
    P["S0 pause + prepare<br/>token hẹp"]
    F["S2 lọc 1 · 1b · 1c"]
    D["S3 tạo (drafter)"]
    C["S4 lớp 3 script"]
    RV["S5 lớp 4 reviewer"]
    SB["S6 lớp 5 sandbox"]
    PUB["S7 lớp 6 commit + tag"]
    EVO["S10 sf_evolve"]
    REVERT["sf_revert"]
    TOOL["Dây T: sf_tool_ci"]
  end
  ST[("skill-factory<br/>nhánh state")]
  GH[("Repo đích<br/>dept-mkt-ecom · dept-mkt-social · skill-factory")]
  subgraph MAC["Mac phòng ban"]
    M1["mirror 5 phút"] --> M2["validate-skills<br/>(Harness OSS)"] --> M3["skills-sync<br/>assignments.conf"] --> M4["agent OpenClaw<br/>~/dept-programs"]
  end
  V & R & A & I --> P --> F
  F -- "repo" --> C
  V -- "long" --> D
  I --> D
  D --> F
  C --> RV --> SB --> PUB --> GH
  PUB -.-> ST
  EVO --> F
  ST -.-> EVO
  TOOL --> GH
  REVERT --> GH
  GH --> M1
```

### 5.2 Dây S trong một lượt `sf_nightly` (đích, sau khi duyệt)

```mermaid
flowchart TD
  S0{"sf_pause?"} -- "true" --> X(["dừng, xanh"])
  S0 -- "false" --> PR["prepare: token đọc / state / phát hành<br/>validator kit/v*, fetch state"]
  PR --> G["graph: bộ trích cấu trúc<br/>node có blob đổi"]
  G --> SEL["select: Audit, repoSources, video repo<br/>lớp 1, 1b, 1c"]
  SEL --> DR["draft: video long, issue<br/>drafter Hydrogen"]
  DR --> FA["factory: lớp 3, 4 Neon, 5 Hydrogen, 6<br/>mode=publish mới commit + tag"]
  FA --> STATE["state: đẩy JSON lines + graph/<br/>(chạy cả khi step trước lỗi)"]
```

### 5.3 Dây T

```mermaid
flowchart LR
  SRC["Audit adopt không đứng một mình<br/>issue tool · tools/auto-NAME"] --> CHK["check: giấy phép, sha256,<br/>không nhị phân, test không mạng"]
  CHK --> CG["CodeGraph + 1c"] --> REV["reviewer (model)"] --> RUN["ca mẫu"]
  RUN --> GATE{"bản đầu?"}
  GATE -- "có" --> HUMAN["người đọc report,<br/>chạy tay publish"] --> REL
  GATE -- "không" --> REL["release: programs/auto-NAME<br/>+ skill đi kèm, tag skills/v*"]
  REL --> MAC["skills-sync chép vào<br/>~/dept-programs"]
```

---

## 6. Ví dụ đi trọn: một video TikTok tới agent `main` trên Mac TikTok

1. **Nguồn (S1).** IT lưu một video hướng dẫn cách viết caption TikTok vào thư viện. Bản ghi không có link GitHub,
   transcript dài → nhóm `long`.
2. **Chọn (S1).** Lượt đêm 01:00 giờ VN, `sf_nightly` (`mode=publish`, sau khi duyệt) chạy. `sf_pause=false`. `prepare` xin
   token đọc cho 6 repo + Audit, token phát hành cho `dept-mkt-ecom`, `dept-mkt-social`, `skill-factory`.
   `draft-skills` thấy bản ghi chưa có trong `state:sources.jsonl`, còn chỗ trong trần ngày → chọn.
3. **Tạo (S3).** Drafter Hydrogen đọc transcript (dữ liệu, ≤ 24.000 ký tự) → thẻ JSON → `tiktok-caption-writer/SKILL.md`
   + `PROVENANCE.md` (video, người tạo). Bảng định tuyến (`config/routing.tsv`) gán đích `tiktok`.
4. **Lọc (S2).** Lớp 1b: không trùng blob, tên, TF-IDF với 6 repo. Lớp 1c: 3 hàng xóm, ví dụ một skill hashtag điểm 0,41.
5. **Duyệt (S4, S5).** Lớp 3 pass. Reviewer Neon: `VERDICT pass`, thẻ chức năng, `NEAR` giải thích khác skill hashtag.
6. **Chạy thử (S6).** Sandbox Hydrogen theo skill, gọi `read` trong thư mục skill, không gọi `exec` → `judgeTrajectory` pass.
7. **Phát hành (S7).** `factory --publish` ghi `skills/tiktok-auto/tiktok-caption-writer/` vào `dept-mkt-ecom`; dòng
   `tiktok-auto main` đã có sẵn (admin đặt, Q1) nên không đụng `assignments.conf`; commit bot + tag `skills/v1.0.0`
   (App được bypass `skills-tag-create`). Step `state` đẩy dòng kết quả lên `state`.
8. **Cài (S8).** ≤ 5 phút sau mirror Mac TikTok thấy tag; `validate-skills` pass; `skills-sync` cài skill vào agent
   được ánh xạ từ `main` trong hồ sơ Mac TikTok.
9. **Theo dõi (S9).** Report lượt đêm qua Jarvis: 1 skill phát hành, chi phí, units.
10. **Tiến hoá / gỡ (S10).** Nếu người dùng thấy sai: mở issue "sửa" → `improve` tuần sau; hoặc `sf_revert` gỡ bằng tag
    `skills/v1.0.1`. Tag `skills/v1.0.0` giữ nguyên (ruleset `tags-immutable`).

---

## 7. Cách hỏng chính và lớp đỡ

| Cách hỏng | Lớp đỡ |
|---|---|
| Lộ khoá App phát hành hoặc tài khoản Harness | Ruleset đường dẫn + tag; khoá chỉ trong Harness, đổi ra token 1 giờ; dừng mức 3 (suspend App) |
| Skill AI viết tới agent có `exec full` | Gán cho `main` thay `system_coder`; validator trên Mac; trần; `sf_revert` |
| Lớp 5 giả lọt skill chỉ hỏng trong OpenClaw | Validator Mac, trần ngày, `sf_revert` |
| Hai nhà máy cùng chạy (Mac IT, Cloud) | M6 trước G5 |
| Credit Harness hết (chung comic) | Nhịp 3 đêm/tuần, đo ở lượt đầu; backfill chia lô |
| Tiền model vượt trần | Trần AI Studio; 429 `RESOURCE_EXHAUSTED` dừng lượt (BIẾT); trần ứng viên Cloud (Q2) |
| Chữ trong issue chèn lệnh | Chỉ issue có nhãn của người giữ ghế; đi đủ lớp 3–6 |
| Tag tới trước bootstrap Mac | Chỉ đưa repo vào `targets` khi Mac nhận đã bootstrap |

---

## 8. Hiện trạng (10/12)

- **Có và đã chạy thật trên Cloud:** `sf_ci`; `sf_nightly` dò model + review mẫu; `sf_g3_probe` bước token (2 App xanh);
  `sf_k0`.
- **Có code, chưa chạy Cloud:** select, draft, factory (lớp 1–6), `sf_revert`, `sf_tool_ci`, `sf_graph_backfill`,
  `sf_evolve` (refresh, khô), intake issue, Audit.
- **Chưa có:** step `prepare`/`state` trong `sf_nightly`; `judge`; `improve`, `merge`; thẻ (`cards`) của K4; ngưỡng K5.
- **Rào GitHub:** ruleset `skill-factory` (main-protect, state-only, no-other-branches); ruleset 5 repo phòng ban viết
  trong `infra/rulesets.json` (PR #33), áp dụng: xem báo cáo G3b.

---

## 9. Chỗ code đang khác plan

| Plan | Code / thực tế | Ghi chú |
|---|---|---|
| `sf_nightly` có `prepare`, `graph`, `select`, `draft`, `factory`, `state` (§5.1) | Chỉ `pause`, `probe`, `factory_dry` trên mẫu `auto-hello` | Phải viết lại sau khi duyệt workflow |
| Model OpenAI (08/12) | Gemini: drafter/sandbox Hydrogen, reviewer Neon (PR #26) | User đổi sang Gemini 09/12; plan §4.1 đã ghi |
| Đích `shopee` → `dept-mkt-ecom` sau M7 | `shopee` → `skill-factory` | Chờ M7 |
| `assignments.conf` có sẵn dòng `<nhóm>-auto main` trước G5 | Validator rớt khi gán nhóm chưa có skill (BIẾT, chạy 10/12) | Q1 |
| Mac Content nhận nhóm `social` | Chưa (M6) | |
| Resource group cho các pipeline ghi `state` | Gói Free không có | Hai lượt cùng ghi `state`: push thứ hai bị từ chối, thử lại một lần rồi đỏ |
| Codegraph trong repo phòng ban (user 09/12) | `graph-backfill` có, bước ghi vào repo phòng ban đang tắt | Đường `graph/` chưa nằm trong danh sách chặn |
| App phát hành không cài trên `skill-factory` (§7 bảng) | Đã cài (đích `auto/v*`, nhánh `state`) | Đúng theo §6.1 mới; bảng §7 cũ |

---

## 10. Bảng ánh xạ bước → pipeline Harness

| Bước | Pipeline (đề xuất) | Hiện có | Đổi gì |
|---|---|---|---|
| Kiểm code nhà máy | `sf_ci` | Có | Giữ |
| S0–S9 dây S | `sf_nightly` (`pause`, `prepare`, `graph`, `select`, `draft`, `factory`, `state`) | Có, rút gọn | Viết lại theo §5.2; `mode`, `max_new` |
| S10 tiến hoá | `sf_evolve` | Có (refresh khô) | Thêm `improve`, `merge`, `judge` (V2, V3) |
| Gỡ, khôi phục | `sf_revert` | Có | Giữ |
| Dây T | `sf_tool_ci` | Có | Giữ |
| Codegraph bù | `sf_graph_backfill` | Có | Bật bước ghi repo phòng ban sau Q9 |
| Dò (ruleset, CodeGraph, mạng) | **`sf_probe`** với input `kind` = `ruleset` / `codegraph` / `net` | `sf_g3_probe`, `sf_k0`, `sf_net_diag` (Inline, ngoài repo) | Gộp 3 thành 1; đưa `sf_net_diag` vào repo |

Trigger đề xuất (chỉ bật sau duyệt): `trg_sf_pr` (có), `trg_sf_nightly`, `trg_sf_evolve`.

---

## 11. Câu cần user chốt (gom một lần, mỗi câu có đề xuất)

| # | Câu | Đề xuất |
|---|---|---|
| Q1 | Validator rớt khi `assignments.conf` gán nhóm chưa có skill (`tiktok-auto`, `social-auto`). Làm sao đặt dòng trước lượt phát hành đầu? | Sửa validator (nguồn `dept-it`, chép sang 4 repo và `skill-factory/tools`): dòng gán nhóm đuôi `-auto` chưa có skill thì bỏ qua, không lỗi. Sau đó admin thêm `tiktok-auto main`, `social-auto main` |
| Q2 | Trần ứng viên mỗi lượt Cloud để vừa 250.000 VND/tháng | 4 ứng viên + 2 bản nháp mỗi lượt, 3 đêm/tuần (≈ 7,7 USD/tháng, ĐOÁN); giữ 20/5 cho Mac IT tới M6 |
| Q3 | Nhịp lượt đêm | 3 đêm/tuần, đo 3 lượt đầu rồi chỉnh |
| Q4 | Model `judge` cho thách đấu (V2) ≈ 11 USD/tháng, vượt trần | `judge` = Neon medium, 10 ca mỗi lượt, hoặc nâng trần |
| Q5 | Bật cửa issue `factory` (code đã có)? | Bật cho `dept-mkt-ecom`, `dept-mkt-social`; admin đặt form + nhãn |
| Q6 | Lượt phát hành đầu: ai bấm, `max_new` | User chạy tay `mode=publish max_new=1` trên `dept-mkt-social`, rồi mới bật trigger |
| Q7 | M6: tắt nhà máy trên Mac IT khi nào | Trước lượt phát hành Cloud đầu tiên |
| Q8 | K5: AI chọn 20 cặp skill "trùng / khác", user gán nhãn | AI soạn bảng 20 cặp từ đồ thị, user đánh dấu trong một lần |
| Q9 | Codegraph ghi vào repo phòng ban (`graph/`): đường nào, có chặn với người không | `graph/` ở gốc repo, không chặn; App ghi cùng commit phát hành |
| Q10 | Gộp 3 pipeline dò thành `sf_probe`, đưa `sf_net_diag` vào repo | Đồng ý |
| Q11 | `sf_drive_sa` (đọc Drive trên Cloud) | Tạo khi bật nguồn video trên Cloud; AI chuẩn bị lệnh gcloud, user tạo khoá và nhập secret |
| Q12 | Dây C (code) có làm không, đầu ra PR hay push | Chưa làm; khi làm thì đầu ra là PR |
